"use strict";

// Runs one detached cloudflared process per tunnel (a "connector").
//
// On disk, .cloudflared/<tunnelId>/ holds all it takes to start it again without
// asking Cloudflare: run token, ingress config, log, pid and meta.json.
// `desiredState` in meta.json is what brings a connector back after a crash, a
// panel restart or a host reboot; stop() removes the directory.
//
// In memory, an entry per tunnel tracks the process and what is being done to
// it. Operations on one tunnel run strictly one after another (see enqueue),
// while different tunnels never wait for each other.

const fs = require("node:fs");
const fsp = require("node:fs/promises");
const net = require("node:net");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { CloudflaredBinary } = require("./cloudflared-binary");
const { explainLogs, stripTimestamp } = require("./cloudflared-diagnostics");
const { writeFileAtomic } = require("./file-utils");
const { findOpenLogFile, findProcesses, inspectProcess } = require("./process-utils");

const TUNNEL_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const FIRST_METRICS_PORT = 49312;
const METRICS_PORT_COUNT = 300;
const PORT_ATTEMPTS = 3;
const MAX_LOG_BYTES = 20 * 1024 * 1024;
const EXTERNAL_TTL_MS = 10 * 1000;

const DEFAULT_TIMING = {
  connectMs: 10 * 1000, // how long a start waits for the first edge connection
  handoverMs: 20 * 1000, // the same for a process replacing a connected one
  pollMs: 250,
  readyRequestMs: 1000,
  readyCacheMs: 2000,
  termMs: 5000, // the first SIGTERM lets requests in flight finish
  secondTermMs: 2000, // another one asks cloudflared to stop waiting for them
  killMs: 2000,
  reconcileMs: 10 * 1000,
  stableMs: 60 * 1000, // up for this long: the next exit starts from the shortest delay again
  restartDelaysMs: [2, 5, 10, 30, 60, 120, 300].map((seconds) => seconds * 1000)
};

// Durations are plain seconds in Cloudflare's API, but the YAML file only takes
// "10s": a bare number makes cloudflared exit with a parse error.
const DURATION_SETTINGS = new Set(["connectTimeout", "tlsTimeout", "tcpKeepAlive", "keepAliveTimeout"]);

class ConnectorError extends Error {
  constructor(message, { code = "connector-error", status = 500, logs = [] } = {}) {
    super(message);
    this.name = "ConnectorError";
    this.code = code;
    this.status = status;
    this.logs = logs;
  }
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** Settles with the promise, or with undefined after `ms`. */
async function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function canListen(port, host) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", (error) => {
      if (error.code === "EADDRINUSE" || error.code === "EACCES") {
        resolve(false);
      } else {
        reject(new ConnectorError(`metricsHost 配置无效，无法监听 ${host}（${error.code}）。`, { code: "invalid-config" }));
      }
    });
    server.listen(port, host, () => server.close(() => resolve(true)));
  });
}

async function fileSize(filePath) {
  const stats = await fsp.stat(filePath).catch(() => null);
  return stats?.size || 0;
}

function toTimestamp(date = new Date()) {
  return date.toISOString().replace(/\.\d+Z$/, "Z");
}

function describeExit(exit) {
  if (exit?.signal) {
    return `被信号 ${exit.signal} 终止`;
  }
  return exit ? `退出码 ${exit.code}` : "进程已不存在";
}

/** Base URL for a listener as seen from this machine, wildcard and IPv6 addresses included. */
function toLocalUrl(host, port) {
  const local = ["", "0.0.0.0", "::"].includes(host) ? "127.0.0.1" : host;
  return `http://${local.includes(":") ? `[${local}]` : local}:${port}`;
}

function readOption(commandLine, name) {
  const match = new RegExp(`(?:^|\\s)${name}(?:=|\\s+)(\\S+)`).exec(commandLine);
  return match ? match[1].replace(/^["']|["']$/g, "") : "";
}

function readMetricsAddress(commandLine) {
  const match = /^(.*):(\d+)$/.exec(readOption(commandLine, "--metrics"));
  return match ? { host: match[1].replace(/^\[|\]$/g, ""), port: Number(match[2]) } : { host: "", port: null };
}

function isTunnelCommand(commandLine) {
  const words = commandLine.split(/\s+/);
  // The second word covers an interpreter in front, e.g. a wrapper script.
  return words.slice(0, 2).some((word) => /^cloudflared/.test(path.basename(word))) && words.includes("tunnel");
}

async function readHostnames(configPath) {
  const raw = configPath ? await fsp.readFile(configPath, "utf8").catch(() => "") : "";
  return [...raw.matchAll(/^\s*(?:-\s*)?hostname:\s*["']?([^"'\s#]+)/gm)].map((match) => match[1]);
}

// JSON is valid YAML, nested objects and lists (`access`, `ipRules`) included.
function toYamlValue(name, value) {
  const isSeconds = DURATION_SETTINGS.has(name) && typeof value === "number";
  return JSON.stringify(isSeconds ? `${value}s` : value);
}

function buildConfigFile(mappings = [], catchAllService = "http_status:404") {
  const lines = ["ingress:"];
  for (const { hostname, path: pathPattern, service, originRequest } of mappings) {
    if (service && (hostname || pathPattern)) {
      const rule = Object.entries({ hostname, path: pathPattern, service })
        .filter(([, value]) => value)
        .map(([name, value]) => `${name}: ${JSON.stringify(value)}`);
      const settings = Object.entries(originRequest || {}).filter(
        ([, value]) => value !== undefined && value !== null && value !== ""
      );
      if (settings.length) {
        rule.push("originRequest:", ...settings.map(([name, value]) => `  ${name}: ${toYamlValue(name, value)}`));
      }
      lines.push(...rule.map((line, index) => `${index ? "    " : "  - "}${line}`));
    }
  }
  lines.push(`  - service: ${JSON.stringify(catchAllService)}`);
  return `${lines.join("\n")}\n`;
}

class CloudflaredManager {
  /**
   * @param {{ readConfig: () => Promise<object> }} configStore
   * @param {object} [options]
   * @param {string} [options.runtimeRoot]
   * @param {number} [options.firstMetricsPort]
   * @param {(tunnelId: string) => Promise<object>} [options.loadStartOptions]
   *   asks Cloudflare for the start() options of a tunnel whose local files are incomplete
   * @param {object} [options.timing] overrides for DEFAULT_TIMING
   * @param {object} [options.binary] options for CloudflaredBinary
   */
  constructor(configStore, options = {}) {
    this.configStore = configStore;
    this.runtimeRoot = options.runtimeRoot || path.resolve(process.cwd(), ".cloudflared");
    this.firstMetricsPort = options.firstMetricsPort || FIRST_METRICS_PORT;
    this.loadStartOptions = options.loadStartOptions || null;
    this.timing = { ...DEFAULT_TIMING, ...options.timing };
    this.binary = new CloudflaredBinary(async () => (await this.getRuntimeConfig()).binaryPath, options.binary);
    this.entries = new Map();
    this.reservedPorts = new Set();
    this.ownConnectorIds = new Set();
    this.external = { at: 0, records: [] };
    this.upgradeJob = null;
    this.reconcileTimer = null;
    this.shuttingDown = false;
  }

  async getRuntimeConfig() {
    const { cloudflared = {} } = await this.configStore.readConfig();
    return {
      binaryPath: path.resolve(process.cwd(), cloudflared.binaryPath || "./bin/cloudflared"),
      metricsHost: cloudflared.metricsHost || "127.0.0.1",
      logLevel: cloudflared.logLevel || "info",
      protocol: cloudflared.protocol || "http2",
      extraArgs: Array.isArray(cloudflared.extraArgs) ? cloudflared.extraArgs : []
    };
  }

  // ---------------------------------------------------------------- entries

  getEntry(tunnelId) {
    const id = String(tunnelId || "").toLowerCase();
    if (id.startsWith("external:")) {
      throw new ConnectorError("这是在面板之外启动的 cloudflared 进程，只能查看，不能在这里操作。", {
        code: "external",
        status: 400
      });
    }
    // The ID becomes a directory name, so nothing but a UUID gets through.
    if (!TUNNEL_ID.test(id)) {
      throw new ConnectorError("Tunnel ID 格式不正确。", { code: "invalid-id", status: 400 });
    }

    let entry = this.entries.get(id);
    if (!entry) {
      const dir = path.join(this.runtimeRoot, id);
      entry = {
        tunnelId: id,
        paths: {
          dir,
          pid: path.join(dir, "cloudflared.pid"),
          log: path.join(dir, "cloudflared.log"),
          token: path.join(dir, "cloudflared.token"),
          config: path.join(dir, "cloudflared-config.yml"),
          meta: path.join(dir, "meta.json")
        },
        // idle       nothing running or planned
        // starting   a process is being started
        // running    up; an exit nobody asked for leads to "waiting"
        // replacing  a second process is taking over from the running one
        // waiting    exited unexpectedly, restart scheduled
        // stopping   being shut down
        phase: "idle",
        process: null,
        queue: Promise.resolve(),
        pending: 0,
        ticket: 0, // raised by stop(): work that began under an older ticket gives up
        attempts: 0,
        restartTimer: null,
        nextRestartAt: 0,
        lastError: null
      };
      this.entries.set(id, entry);
    }
    return entry;
  }

  /** Runs `task` once everything already queued for this tunnel is done. */
  enqueue(entry, task) {
    entry.pending += 1;
    const result = entry.queue.then(task).finally(() => {
      entry.pending -= 1;
    });
    entry.queue = result.catch(() => null);
    return result;
  }

  assertCurrent(entry, ticket) {
    if (this.shuttingDown) {
      throw new ConnectorError("面板正在退出。", { code: "cancelled", status: 503 });
    }
    if (entry.ticket !== ticket) {
      throw new ConnectorError("操作已被停止请求取消。", { code: "cancelled", status: 409 });
    }
  }

  async listTunnelIds() {
    const names = await fsp.readdir(this.runtimeRoot).catch(() => []);
    const active = [...this.entries.values()].filter((entry) => entry.phase !== "idle").map((entry) => entry.tunnelId);
    return [...new Set([...names.filter((name) => TUNNEL_ID.test(name)), ...active])];
  }

  // ---------------------------------------------------------- runtime files

  async readMeta(entry) {
    try {
      return JSON.parse(await fsp.readFile(entry.paths.meta, "utf8"));
    } catch (_error) {
      return null;
    }
  }

  async saveMeta(entry, changes) {
    const meta = { ...(await this.readMeta(entry)), ...changes };
    await writeFileAtomic(entry.paths.meta, `${JSON.stringify(meta, null, 2)}\n`);
  }

  async writeRunFiles(entry, { runToken, tunnelName, mappings = [], catchAllService = "http_status:404" }) {
    const { paths, tunnelId } = entry;
    await fsp.mkdir(paths.dir, { recursive: true });
    await fsp.chmod(paths.dir, 0o700).catch(() => null);
    await writeFileAtomic(paths.token, `${runToken}\n`);
    await writeFileAtomic(paths.config, buildConfigFile(mappings, catchAllService));
    await this.saveMeta(entry, {
      tunnelId,
      tunnelName: tunnelName || tunnelId,
      mappings,
      catchAllService,
      desiredState: "running",
      lastError: null
    });
  }

  async ensureRunFiles(entry) {
    await fsp.chmod(entry.paths.dir, 0o700).catch(() => null); // older versions left it open to everyone
    const files = [entry.paths.token, entry.paths.config].map((file) => fsp.access(file));
    if (await Promise.all(files).then(() => true, () => false)) {
      return;
    }
    if (!this.loadStartOptions) {
      throw new ConnectorError("本地缺少这条 Tunnel 的运行凭证，请手动启动一次。", { code: "missing-files" });
    }
    await this.writeRunFiles(entry, await this.loadStartOptions(entry.tunnelId));
  }

  /**
   * Keeps the local copy of a tunnel's name and routes in step with Cloudflare.
   * A connected tunnel gets its routes from there; the copy is what the panel
   * lists and what a start without remote configuration falls back to.
   */
  async updateDetails(tunnelId, changes) {
    const entry = this.getEntry(tunnelId);
    await this.enqueue(entry, async () => {
      if (await this.readMeta(entry)) {
        await this.saveMeta(entry, changes);
        if (changes.mappings) {
          await writeFileAtomic(entry.paths.config, buildConfigFile(changes.mappings, changes.catchAllService));
        }
      }
    });
  }

  // ------------------------------------------------------------------- logs

  async readLogTail(logPath, { maxLines = 1000, maxBytes = 512 * 1024, from = 0 } = {}) {
    let handle = null;
    try {
      handle = await fsp.open(logPath, "r");
      const { size } = await handle.stat();
      const start = Math.max(from, size - maxBytes, 0);
      const buffer = Buffer.alloc(Math.max(size - start, 0));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
      const lines = buffer.toString("utf8", 0, bytesRead).split(/\r?\n/);
      if (start > from) {
        lines.shift(); // Most likely cut in the middle.
      }
      return lines.filter(Boolean).slice(-maxLines);
    } catch (_error) {
      return [];
    } finally {
      await handle?.close();
    }
  }

  /** Adds a line of the panel's own to a connector's log, in cloudflared's format. */
  async note(entry, level, message) {
    await fsp.appendFile(entry.paths.log, `${toTimestamp()} ${level} [panel] ${message}\n`).catch(() => null);
  }

  // cloudflared appends through an O_APPEND descriptor, so the file can be cut in place.
  async trimLog(entry) {
    if ((await fileSize(entry.paths.log)) > MAX_LOG_BYTES) {
      const tail = await this.readLogTail(entry.paths.log, { maxLines: 5000, maxBytes: 1024 * 1024 });
      await fsp.truncate(entry.paths.log, 0);
      await fsp.appendFile(entry.paths.log, `${tail.join("\n")}\n`);
      await this.note(entry, "INF", "日志超过 20 MB，已只保留最近一段");
    }
  }

  // -------------------------------------------------------------- processes

  /**
   * Picks a metrics port and holds it until the process using it is gone.
   * cloudflared binds the port only about a second after it starts and exits when
   * it is taken, so checking alone is not enough: two tunnels started together
   * would both find the same port free.
   */
  async reservePort(host, taken) {
    for (let port = this.firstMetricsPort; port < this.firstMetricsPort + METRICS_PORT_COUNT; port += 1) {
      if (!this.reservedPorts.has(port) && !taken.has(port)) {
        this.reservedPorts.add(port); // before the first await
        let free = false;
        try {
          free = await canListen(port, host);
        } finally {
          if (!free) {
            this.reservedPorts.delete(port);
          }
        }
        if (free) {
          return port;
        }
      }
    }
    throw new ConnectorError("找不到可用的 metrics 端口。", { code: "port-conflict" });
  }

  spawnProcess(entry, runtime, port) {
    const { paths } = entry;
    const args = [
      "tunnel",
      "--config",
      paths.config,
      "--protocol",
      runtime.protocol,
      "--metrics",
      `${runtime.metricsHost.includes(":") ? `[${runtime.metricsHost}]` : runtime.metricsHost}:${port}`,
      "--no-autoupdate",
      "--loglevel",
      runtime.logLevel,
      "run",
      "--token-file",
      paths.token,
      ...runtime.extraArgs
    ];

    const logFd = fs.openSync(paths.log, "a", 0o600);
    try {
      const child = spawn(runtime.binaryPath, args, {
        cwd: process.cwd(),
        detached: true, // own session: survives the panel's terminal
        stdio: ["ignore", logFd, logFd]
      });
      const record = {
        pid: child.pid || null,
        child,
        managed: true,
        host: runtime.metricsHost,
        port,
        version: this.binary.version,
        startedAt: Date.now(),
        exit: null,
        exited: null
      };
      record.exited = new Promise((resolve) => {
        const finish = (exit) => {
          if (!record.exit) {
            record.exit = exit;
            this.reservedPorts.delete(port);
            resolve(exit);
          }
        };
        child.on("error", (error) => {
          if (!child.pid) {
            finish({ error });
          }
        });
        child.once("exit", (code, signal) => finish({ code, signal }));
      });
      child.unref();
      return record;
    } catch (error) {
      this.reservedPorts.delete(port);
      throw new ConnectorError(`无法运行 cloudflared：${error.message}`, { code: "binary-unavailable" });
    } finally {
      fs.closeSync(logFd); // The child has its own copy.
    }
  }

  // What makes a process ours is the config file it runs with. A PID alone says
  // nothing: it may have been reused, or be a zombie or a thread.
  ownCommandText(entry) {
    return `--config ${entry.paths.config}`;
  }

  async readSavedPid(entry) {
    return Number.parseInt(await fsp.readFile(entry.paths.pid, "utf8").catch(() => ""), 10) || null;
  }

  createAdoptedRecord({ pid, commandLine }, meta) {
    const startedAt = Date.parse(meta?.startedAt || "");
    return {
      pid,
      child: null,
      managed: true,
      ...readMetricsAddress(commandLine),
      version: meta?.version || "",
      startedAt: Number.isFinite(startedAt) ? startedAt : Date.now(),
      exit: null,
      exited: null
    };
  }

  async isAlive(entry, record) {
    if (!record) {
      return false;
    }
    if (record.child) {
      return !record.exit;
    }
    const info = await inspectProcess(record.pid);
    return Boolean(info?.commandLine.includes(this.ownCommandText(entry)));
  }

  /** Every live process of this tunnel: the tracked one first, then the one in the pid file. */
  async findRunning(entry) {
    const found = await findProcesses(this.ownCommandText(entry));
    const records = (await this.isAlive(entry, entry.process)) ? [entry.process] : [];
    const others = found.filter((info) => info.pid !== entry.process?.pid);
    if (others.length) {
      const [savedPid, meta] = await Promise.all([this.readSavedPid(entry), this.readMeta(entry)]);
      others.sort((a, b) => Number(b.pid === savedPid) - Number(a.pid === savedPid));
      records.push(...others.map((info) => this.createAdoptedRecord(info, meta)));
    }
    return records;
  }

  adopt(entry, record) {
    entry.process = record;
    entry.phase = "running";
    if (record.port) {
      this.reservedPorts.add(record.port);
    }
  }

  async sendSignal(entry, record, signal) {
    if (!(await this.isAlive(entry, record))) {
      return false;
    }
    if (record.child) {
      record.child.kill(signal);
      return true;
    }
    try {
      process.kill(record.pid, signal);
      return true;
    } catch (error) {
      if (error.code === "ESRCH") {
        return false;
      }
      throw new ConnectorError(`无法结束 cloudflared 进程 ${record.pid}：${error.message}`, { code: "still-running" });
    }
  }

  async waitForExit(entry, record, ms) {
    if (record.child) {
      return Boolean(await withTimeout(record.exited, ms));
    }
    const deadline = Date.now() + ms;
    while (await this.isAlive(entry, record)) {
      if (Date.now() >= deadline) {
        return false;
      }
      await sleep(Math.min(this.timing.pollMs, 200));
    }
    return true;
  }

  /** Ends a process and only returns once it is gone. */
  async terminate(entry, record) {
    const steps = [
      ["SIGTERM", this.timing.termMs],
      ["SIGTERM", this.timing.secondTermMs],
      ["SIGKILL", this.timing.killMs]
    ];
    for (const [signal, waitMs] of steps) {
      if (!(await this.sendSignal(entry, record, signal)) || (await this.waitForExit(entry, record, waitMs))) {
        this.reservedPorts.delete(record.port);
        return;
      }
    }
    throw new ConnectorError(`cloudflared 进程 ${record.pid} 没有响应结束信号，仍在运行。`, { code: "still-running" });
  }

  // -------------------------------------------------------------- readiness

  /** cloudflared's own view of its edge connections, or null when it does not answer. */
  async requestReady(record) {
    try {
      const response = await fetch(`${toLocalUrl(record.host, record.port)}/ready`, {
        signal: AbortSignal.timeout(this.timing.readyRequestMs)
      });
      const { readyConnections, connectorId } = await response.json();
      if (record.managed && connectorId) {
        this.ownConnectorIds.add(connectorId);
      }
      return { readyConnections: Number(readyConnections) || 0, connectorId: connectorId || "" };
    } catch (_error) {
      return null;
    }
  }

  async getReadiness(record) {
    if (!record?.port) {
      return null;
    }
    if (record.readiness && Date.now() - record.readiness.at < this.timing.readyCacheMs) {
      return record.readiness.value;
    }
    record.readinessRequest ??= this.requestReady(record).then((value) => {
      record.readiness = { at: Date.now(), value };
      record.readinessRequest = null;
      return value;
    });
    return record.readinessRequest;
  }

  /** Whether a connector ID reported by Cloudflare belongs to a process this panel ran. */
  isOwnConnector(connectorId) {
    return this.ownConnectorIds.has(connectorId);
  }

  // --------------------------------------------------------------- starting

  async assertBinaryReady() {
    if (await this.binary.refresh()) {
      return;
    }
    const { error: reason, installError } = this.binary;
    if (!this.binary.download) {
      this.binary.ensureReady().catch((error) => console.error("cloudflared download failed:", error.message));
    }
    throw new ConnectorError(
      `没有可用的 cloudflared（${reason}）。` +
        (installError ? `上次下载没有成功：${installError}。正在重新下载，` : "正在下载，") +
        "进度见「Cloudflare 配置」页，完成后再启动。",
      { code: "binary-unavailable", status: 503 }
    );
  }

  /** Resolves to connected | connecting (alive, but no edge connection yet) | exited | cancelled. */
  async waitForStartup(entry, record, { ticket, timeoutMs }) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (entry.ticket !== ticket) {
        return "cancelled";
      }
      if (record.exit) {
        return "exited";
      }
      const value = await this.requestReady(record);
      if (value?.readyConnections > 0 && !record.exit) {
        record.readiness = { at: Date.now(), value };
        return "connected";
      }
      await withTimeout(record.exited, this.timing.pollMs);
    }
    return record.exit ? "exited" : "connecting";
  }

  /** Starts a process from the tunnel's runtime files and waits for the outcome. */
  async launch(entry, { ticket, timeoutMs = this.timing.connectMs, onSpawn }) {
    await this.assertBinaryReady();
    await this.ensureRunFiles(entry);
    const runtime = await this.getRuntimeConfig();
    const takenPorts = new Set();
    let configRejected = false;

    for (;;) {
      this.assertCurrent(entry, ticket);
      const port = await this.reservePort(runtime.metricsHost, takenPorts);
      const logStart = await fileSize(entry.paths.log);
      const record = this.spawnProcess(entry, runtime, port);
      onSpawn?.(record);

      const outcome = await this.waitForStartup(entry, record, { ticket, timeoutMs });
      if (outcome === "connected" || outcome === "connecting") {
        return { record, outcome };
      }
      if (outcome === "cancelled") {
        await this.terminate(entry, record);
        this.assertCurrent(entry, ticket);
      }
      if (record.exit?.error) {
        throw new ConnectorError(`无法运行 cloudflared：${record.exit.error.message}`, { code: "binary-unavailable" });
      }

      const logs = await this.readLogTail(entry.paths.log, { from: logStart });
      const reason = explainLogs(logs);
      if (reason?.code === "port-conflict" && takenPorts.size < PORT_ATTEMPTS - 1) {
        // A process outside the panel got in between our check and cloudflared's bind.
        takenPorts.add(port);
        await this.note(entry, "WRN", `metrics 端口 ${port} 刚被其他进程占用，换一个端口重试`);
      } else if (reason?.code === "invalid-config" && !configRejected) {
        // Cloudflare sends the routes to a connected tunnel anyway, so a local copy
        // it cannot parse must not keep the tunnel down.
        configRejected = true;
        await writeFileAtomic(entry.paths.config, buildConfigFile());
        await this.note(entry, "WRN", "本地路由副本没有通过校验，改为只使用 Cloudflare 下发的路由");
      } else {
        const detail = reason?.message || stripTimestamp(logs.at(-1)) || `进程随即退出（${describeExit(record.exit)}）。`;
        throw new ConnectorError(`cloudflared 启动失败：${detail}`, {
          code: reason?.code || "exited",
          logs: logs.slice(-20)
        });
      }
    }
  }

  async track(entry, record) {
    await fsp.writeFile(entry.paths.pid, `${record.pid}\n`);
    await this.saveMeta(entry, {
      metricsPort: record.port,
      startedAt: new Date(record.startedAt).toISOString(),
      version: record.version,
      desiredState: "running",
      lastError: null
    });
    Object.assign(entry, { process: record, phase: "running", lastError: null });
    record.exited.then((exit) => this.onExit(entry, record, exit));
  }

  async bringUp(entry, ticket) {
    entry.phase = "starting";
    const { record } = await this.launch(entry, {
      ticket,
      onSpawn: (spawned) => {
        entry.process = spawned;
      }
    });
    try {
      await this.track(entry, record);
    } catch (error) {
      await this.terminate(entry, record); // Never leave a process behind that nobody tracks.
      throw error;
    }
  }

  /**
   * Starts the connector of a tunnel. Does nothing when it is already running,
   * so pressing the button twice (or in two tabs) is harmless.
   */
  async start(options = {}) {
    const entry = this.getEntry(options.tunnelId);
    const { ticket } = entry;
    if (!options.runToken) {
      throw new ConnectorError("没有拿到有效的 Tunnel Run Token。", { code: "invalid-token", status: 400 });
    }

    return this.enqueue(entry, async () => {
      this.assertCurrent(entry, ticket);
      const [current] = await this.findRunning(entry);
      if (current) {
        this.cancelRestart(entry);
        this.adopt(entry, current);
        return { ...(await this.getManagedTunnelStatus(entry.tunnelId)), alreadyRunning: true };
      }

      const wasSupervised = entry.phase === "waiting";
      this.cancelRestart(entry);
      await this.writeRunFiles(entry, options);
      await fsp.rm(entry.paths.log, { force: true });
      try {
        await this.bringUp(entry, ticket);
        entry.attempts = 0;
      } catch (error) {
        entry.process = null;
        if (error.code === "cancelled") {
          entry.phase = "idle";
        } else if (wasSupervised) {
          this.scheduleRestart(entry, error.message);
        } else {
          await this.recordFailedStart(entry, error);
        }
        throw error;
      }
      return this.getManagedTunnelStatus(entry.tunnelId);
    });
  }

  // The directory stays for its log and the reason, but nothing in it will start by itself.
  async recordFailedStart(entry, error) {
    entry.phase = "idle";
    entry.lastError = { message: error.message, at: new Date().toISOString() };
    await this.saveMeta(entry, { desiredState: "stopped", lastError: entry.lastError });
    await Promise.all([entry.paths.token, entry.paths.pid].map((file) => fsp.rm(file, { force: true })));
  }

  // ------------------------------------------------- stopping and replacing

  /** Stops the connector for good; it will not come back until it is started again. */
  async stop(tunnelId) {
    const entry = this.getEntry(tunnelId);
    entry.ticket += 1;
    this.cancelRestart(entry);

    return this.enqueue(entry, async () => {
      this.cancelRestart(entry);
      const running = await this.findRunning(entry);
      entry.phase = "stopping";
      try {
        await Promise.all(running.map((record) => this.terminate(entry, record)));
      } catch (error) {
        const [survivor] = await this.findRunning(entry);
        if (survivor) {
          this.adopt(entry, survivor);
        }
        throw error;
      }
      await fsp.rm(entry.paths.dir, { recursive: true, force: true });
      Object.assign(entry, { phase: "idle", process: null, lastError: null, attempts: 0 });
      return this.getManagedTunnelStatus(entry.tunnelId);
    });
  }

  /** Replaces the running process with a fresh one, without dropping the tunnel. */
  async restart(tunnelId) {
    const entry = this.getEntry(tunnelId);
    const { ticket } = entry;
    return this.enqueue(entry, async () => {
      this.assertCurrent(entry, ticket);
      const [current] = await this.findRunning(entry);
      if (!current) {
        throw new ConnectorError("这条 Tunnel 没有在本机运行。", { code: "not-running", status: 409 });
      }
      this.adopt(entry, current);
      await this.note(entry, "INF", "收到重启请求");
      await this.replaceProcess(entry, ticket);
      return this.getManagedTunnelStatus(entry.tunnelId);
    });
  }

  async replaceProcess(entry, ticket) {
    const previous = entry.process;
    const serving = (await this.getReadiness(previous))?.readyConnections > 0;

    if (!serving) {
      // No connection worth protecting, and the process may be stuck: stop it first.
      entry.phase = "starting";
      try {
        await this.terminate(entry, previous);
        await this.bringUp(entry, ticket);
      } catch (error) {
        if (error.code === "still-running") {
          entry.phase = "running";
        } else {
          this.scheduleRestart(entry, error.message);
        }
        throw error;
      }
      return;
    }

    // Cloudflare lets several connectors serve one tunnel. The new process joins
    // first and the old one leaves only after that has worked.
    entry.phase = "replacing";
    try {
      const { record, outcome } = await this.launch(entry, { ticket, timeoutMs: this.timing.handoverMs });
      try {
        if (outcome !== "connected") {
          throw new ConnectorError("新进程没能在限定时间内连上 Cloudflare。", { code: "handover-failed" });
        }
        await this.track(entry, record);
      } catch (error) {
        await this.terminate(entry, record);
        throw error;
      }
    } catch (error) {
      entry.phase = "running";
      if (!(await this.isAlive(entry, previous))) {
        await this.onExit(entry, previous, previous.exit);
      }
      throw error;
    }
    await this.terminate(entry, previous);
    // Otherwise the log would end with the farewell of the old process.
    await this.note(entry, "INF", `切换完成，新进程 PID ${entry.process.pid} 已接替 PID ${previous.pid}`);
  }

  // ------------------------------------------------------------ supervision

  async onExit(entry, record, exit) {
    if (entry.process !== record || entry.phase !== "running" || this.shuttingDown) {
      return; // Stopped, replaced or handled by whoever started it.
    }
    if (Date.now() - record.startedAt >= this.timing.stableMs) {
      entry.attempts = 0;
    }
    this.reservedPorts.delete(record.port);
    this.scheduleRestart(entry, `cloudflared 意外退出（${describeExit(exit)}）。`);

    const problem = entry.lastError;
    const reason = explainLogs(await this.readLogTail(entry.paths.log, { maxLines: 50 }));
    if (reason) {
      problem.message += reason.message;
    }
  }

  scheduleRestart(entry, message) {
    this.cancelRestart(entry);
    if (this.shuttingDown) {
      return;
    }
    const { restartDelaysMs } = this.timing;
    const delay = restartDelaysMs[Math.min(entry.attempts, restartDelaysMs.length - 1)];
    const { ticket } = entry;
    Object.assign(entry, {
      phase: "waiting",
      process: null,
      attempts: entry.attempts + 1,
      lastError: { message, at: new Date().toISOString() },
      nextRestartAt: Date.now() + delay
    });
    entry.restartTimer = setTimeout(() => {
      this.enqueue(entry, () => this.restartAfterExit(entry, ticket)).catch(() => null);
    }, delay);
    entry.restartTimer.unref();
    this.note(entry, "WRN", `${message} ${Math.round(delay / 1000)} 秒后自动重启，第 ${entry.attempts} 次`);
  }

  async restartAfterExit(entry, ticket) {
    if (entry.phase !== "waiting" || entry.ticket !== ticket || this.shuttingDown) {
      return;
    }
    try {
      await this.bringUp(entry, ticket);
      console.log(`Connector ${entry.tunnelId} started (PID ${entry.process.pid}).`);
    } catch (error) {
      if (error.code === "cancelled") {
        Object.assign(entry, { phase: "idle", process: null });
      } else {
        this.scheduleRestart(entry, error.message);
      }
    }
  }

  cancelRestart(entry) {
    clearTimeout(entry.restartTimer);
    entry.restartTimer = null;
    entry.nextRestartAt = 0;
    if (entry.phase === "waiting") {
      entry.phase = "idle";
    }
  }

  /**
   * Brings back the connectors that were running when the panel last stopped.
   * Processes that outlived it are taken over as they are.
   */
  async restoreAll({ autoStart = true } = {}) {
    const tunnelIds = await this.listTunnelIds();
    await Promise.all(
      tunnelIds.map((tunnelId) =>
        this.restore(tunnelId, autoStart).catch((error) => {
          console.error(`Failed to restore connector ${tunnelId}:`, error.message);
        })
      )
    );
  }

  async restore(tunnelId, autoStart) {
    const entry = this.getEntry(tunnelId);
    const { ticket } = entry;
    await this.enqueue(entry, async () => {
      if (entry.phase !== "idle") {
        return; // Somebody was faster.
      }
      const [current, ...extra] = await this.findRunning(entry);
      if (current) {
        this.adopt(entry, current);
        console.log(`Connector ${tunnelId} is still running (PID ${current.pid}).`);
        await Promise.all(extra.map((record) => this.terminate(entry, record)));
        return;
      }

      const meta = await this.readMeta(entry);
      if (!autoStart || !meta || meta.desiredState === "stopped") {
        return;
      }
      entry.phase = "waiting";
      await this.restartAfterExit(entry, ticket);
    });
  }

  startSupervision() {
    this.reconcileTimer ??= setInterval(() => {
      this.reconcile().catch((error) => console.error("Connector check failed:", error.message));
    }, this.timing.reconcileMs);
    this.reconcileTimer.unref();
  }

  /** Catches what no event reports: processes that are not our children, and growing logs. */
  async reconcile() {
    const tunnelIds = await this.listTunnelIds();
    await Promise.all(
      tunnelIds.map(async (tunnelId) => {
        const entry = this.getEntry(tunnelId);
        if (entry.pending || this.shuttingDown) {
          return;
        }
        await this.enqueue(entry, async () => {
          await this.trimLog(entry);
          if (entry.phase === "running" && !(await this.isAlive(entry, entry.process))) {
            await this.onExit(entry, entry.process, entry.process.exit);
          } else if (entry.phase === "idle") {
            const [current] = await this.findRunning(entry);
            if (current) {
              this.adopt(entry, current);
            }
          }
        });
      })
    );
  }

  /** Stops every connector but keeps its files, so that restoreAll() brings it back. */
  async shutdown() {
    this.shuttingDown = true;
    clearInterval(this.reconcileTimer);
    await Promise.all(
      [...this.entries.values()].map((entry) => {
        entry.ticket += 1;
        this.cancelRestart(entry);
        return this.enqueue(entry, async () => {
          const running = await this.findRunning(entry);
          entry.phase = "stopping";
          await Promise.all(running.map((record) => this.terminate(entry, record)));
          Object.assign(entry, { phase: "idle", process: null });
          if (running.length) {
            await fsp.rm(entry.paths.pid, { force: true });
            await this.note(entry, "INF", "面板退出，连接器随之停止，面板下次启动时会自动恢复");
          }
        }).catch((error) => console.error(`Failed to stop connector ${entry.tunnelId}:`, error.message));
      })
    );
  }

  // ----------------------------------------------------------------- status

  describeState(entry, record, readiness, meta) {
    if (entry.phase === "starting" || entry.phase === "stopping") {
      return entry.phase;
    }
    if (entry.phase === "waiting" || (entry.phase === "running" && !record)) {
      return "restarting";
    }
    if (record) {
      return readiness?.readyConnections > 0 ? "connected" : "connecting";
    }
    return entry.lastError || meta.lastError ? "failed" : "stopped";
  }

  async describeProblem(entry, state, record, meta) {
    if (state === "restarting" || state === "failed") {
      return entry.lastError || meta.lastError || null;
    }
    // A healthy start takes a moment to connect; only call it a problem after that.
    if (state !== "connecting" || Date.now() - record.startedAt < 3000) {
      return null;
    }
    const reason = explainLogs(await this.readLogTail(entry.paths.log, { maxLines: 100, maxBytes: 64 * 1024 }));
    return { message: reason?.message || "进程在运行，但还没有连上 Cloudflare。", at: null };
  }

  async getManagedTunnelStatus(tunnelId, { includeLogs = false } = {}) {
    const entry = this.getEntry(tunnelId);
    const meta = (await this.readMeta(entry)) || {};
    let record = (await this.isAlive(entry, entry.process)) ? entry.process : null;
    if (!record && entry.phase === "idle") {
      // Left running by an earlier panel process and not taken over yet.
      const info = await inspectProcess(await this.readSavedPid(entry));
      if (info?.commandLine.includes(this.ownCommandText(entry))) {
        record = this.createAdoptedRecord(info, meta);
      }
    }

    const readiness = entry.phase === "stopping" ? null : await this.getReadiness(record);
    const state = this.describeState(entry, record, readiness, meta);
    const mappings = Array.isArray(meta.mappings) ? meta.mappings : [];
    return {
      tunnelId: entry.tunnelId,
      tunnelName: meta.tunnelName || entry.tunnelId,
      source: "managed",
      manageable: true,
      running: Boolean(record),
      state,
      replacing: entry.phase === "replacing",
      pid: record?.pid || null,
      version: record?.version || "",
      startedAt: record ? new Date(record.startedAt).toISOString() : null,
      readyConnections: readiness?.readyConnections || 0,
      connectorId: readiness?.connectorId || "",
      metricsPort: record?.port || null,
      problem: await this.describeProblem(entry, state, record, meta),
      restart:
        state === "restarting"
          ? {
              attempts: entry.attempts,
              nextAt: entry.nextRestartAt ? new Date(entry.nextRestartAt).toISOString() : null
            }
          : null,
      mappingCount: mappings.length,
      hostnames: mappings.map((item) => item.hostname).filter(Boolean),
      recentLogs: includeLogs ? await this.readLogTail(entry.paths.log) : []
    };
  }

  /** cloudflared tunnels on this machine that were not started by the panel. Read-only. */
  async listExternalRecords(managedIds) {
    if (Date.now() - this.external.at > EXTERNAL_TTL_MS) {
      const ownTexts = managedIds.map((tunnelId) => this.ownCommandText(this.getEntry(tunnelId)));
      const found = (await findProcesses("cloudflared")).filter(
        ({ commandLine }) => isTunnelCommand(commandLine) && !ownTexts.some((text) => commandLine.includes(text))
      );
      const records = await Promise.all(
        found.map(async ({ pid, commandLine }) => ({
          pid,
          managed: false,
          ...readMetricsAddress(commandLine),
          hostnames: await readHostnames(readOption(commandLine, "--config")),
          logPath: readOption(commandLine, "--logfile") || (await findOpenLogFile(pid))
        }))
      );
      this.external = { at: Date.now(), records };
    }
    return this.external.records;
  }

  // The command line stays out of this: it may contain a run token.
  async getExternalStatus(record, { includeLogs = false } = {}) {
    const readiness = await this.getReadiness(record);
    const connected = readiness?.readyConnections > 0 ? "connected" : "connecting";
    return {
      tunnelId: `external:${record.pid}`,
      tunnelName: record.hostnames[0] || `外部 cloudflared（PID ${record.pid}）`,
      source: "external",
      manageable: false,
      running: true,
      state: readiness ? connected : "running",
      replacing: false,
      pid: record.pid,
      version: "",
      startedAt: null,
      readyConnections: readiness?.readyConnections || 0,
      connectorId: readiness?.connectorId || "",
      metricsPort: record.port,
      problem: null,
      restart: null,
      mappingCount: record.hostnames.length,
      hostnames: record.hostnames,
      recentLogs: includeLogs && record.logPath ? await this.readLogTail(record.logPath) : []
    };
  }

  async listStatuses(options = {}) {
    const tunnelIds = await this.listTunnelIds();
    const [managed, external] = await Promise.all([
      Promise.all(tunnelIds.map((tunnelId) => this.getManagedTunnelStatus(tunnelId, options))),
      this.listExternalRecords(tunnelIds).then((records) =>
        Promise.all(records.map((record) => this.getExternalStatus(record, options)))
      )
    ]);
    const byName = (a, b) => a.tunnelName.localeCompare(b.tunnelName);
    return [...managed.sort(byName), ...external.sort(byName)];
  }

  async getTunnelStatus(tunnelId, options = {}) {
    if (!String(tunnelId).startsWith("external:")) {
      return this.getManagedTunnelStatus(tunnelId, options);
    }
    const records = await this.listExternalRecords(await this.listTunnelIds());
    const record = records.find((item) => `external:${item.pid}` === tunnelId);
    if (!record) {
      throw new ConnectorError("这个外部 cloudflared 进程已经不存在。", { code: "not-found", status: 404 });
    }
    return this.getExternalStatus(record, options);
  }

  /** From memory only, for the health check. */
  countConnectors() {
    const phases = [...this.entries.values()].map((entry) => entry.phase);
    return {
      managed: phases.filter((phase) => phase !== "idle").length,
      running: phases.filter((phase) => phase === "running" || phase === "replacing").length
    };
  }

  async getStatus(options = {}) {
    await this.binary.refresh();
    const processes = await this.listStatuses(options);
    return {
      binary: this.binary.describe(),
      upgrade: this.describeUpgrade(),
      processCount: processes.length,
      runningCount: processes.filter((item) => item.running).length,
      processes
    };
  }

  async getLogs(tunnelId) {
    const { recentLogs, running, state, source, manageable, tunnelName } = await this.getTunnelStatus(tunnelId, {
      includeLogs: true
    });
    return { tunnelId, tunnelName, running, state, source, manageable, recentLogs };
  }

  async clearLogs(tunnelId) {
    const entry = this.getEntry(tunnelId);
    if (await fileSize(entry.paths.log)) {
      await fsp.truncate(entry.paths.log, 0);
    }
    return this.getManagedTunnelStatus(tunnelId);
  }

  async getMetrics(tunnelId) {
    const { metricsPort, running } = await this.getTunnelStatus(tunnelId);
    if (!running || !metricsPort) {
      throw new ConnectorError("连接器没有在运行，或没有开放 metrics 地址。", { code: "not-running", status: 409 });
    }
    const record = String(tunnelId).startsWith("external:")
      ? this.external.records.find((item) => `external:${item.pid}` === tunnelId)
      : this.getEntry(tunnelId).process;
    const host = record?.host ?? (await this.getRuntimeConfig()).metricsHost;
    try {
      const response = await fetch(`${toLocalUrl(host, metricsPort)}/metrics`, { signal: AbortSignal.timeout(5000) });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      return await response.text();
    } catch (error) {
      throw new ConnectorError(`读取 cloudflared 指标失败：${error.cause?.code || error.message}`, {
        code: "metrics-unavailable",
        status: 502
      });
    }
  }

  // ---------------------------------------------------------------- upgrade

  describeUpgrade() {
    const job = this.upgradeJob;
    return job && { ...job, connectors: { ...job.connectors }, failures: [...job.failures] };
  }

  /** Upgrades cloudflared in the background; progress is part of getStatus(). */
  startUpgrade() {
    if (this.upgradeJob?.active) {
      throw new ConnectorError("cloudflared 正在升级。", { code: "upgrade-running", status: 409 });
    }
    const job = {
      active: true,
      step: "checking", // checking | downloading | switching | done | failed
      fromVersion: this.binary.version,
      toVersion: "",
      connectors: { total: 0, done: 0 },
      failures: [],
      message: "",
      startedAt: new Date().toISOString(),
      finishedAt: null
    };
    this.upgradeJob = job;
    this.runUpgrade(job)
      .then(
        (message) => Object.assign(job, { step: "done", message }),
        (error) => {
          console.error("cloudflared upgrade failed:", error.message);
          Object.assign(job, { step: "failed", message: error.message });
        }
      )
      .finally(() => Object.assign(job, { active: false, finishedAt: new Date().toISOString() }));
    return this.describeUpgrade();
  }

  async runUpgrade(job) {
    const usable = await this.binary.refresh();
    job.fromVersion = this.binary.version;
    job.toVersion = (await this.binary.checkLatest({ force: true })).version;
    if (usable && !this.binary.isUpdateAvailable()) {
      return `已经是最新版本 ${this.binary.version}。`;
    }

    job.step = "downloading";
    job.toVersion = (await this.binary.installLatest()).version;

    // Running connectors keep the old executable until their process is replaced.
    job.step = "switching";
    const entries = await this.listUpgradeOrder();
    job.connectors.total = entries.length;
    for (const entry of entries) {
      try {
        await this.moveToCurrentBinary(entry);
      } catch (error) {
        const { tunnelName } = await this.getManagedTunnelStatus(entry.tunnelId);
        if (usable && job.connectors.done === 0) {
          // The first one decides whether the new version works here at all.
          await this.binary.rollback();
          throw new Error(
            `「${tunnelName}」换用 ${job.toVersion} 时失败，已退回 ${job.fromVersion}。原因：${error.message}`
          );
        }
        job.failures.push({ tunnelId: entry.tunnelId, tunnelName, message: error.message });
      }
      job.connectors.done += 1;
    }
    return job.failures.length
      ? `cloudflared 已升级到 ${job.toVersion}，但有 ${job.failures.length} 个连接器没能切换过去。`
      : `cloudflared 已升级到 ${job.toVersion}。`;
  }

  /** Connected ones first: whether they come back says something about the new version. */
  async listUpgradeOrder() {
    const running = [...this.entries.values()].filter((entry) => !["idle", "waiting", "stopping"].includes(entry.phase));
    const connected = await Promise.all(
      running.map(async (entry) => (await this.getReadiness(entry.process))?.readyConnections > 0)
    );
    return [...running.filter((_, index) => connected[index]), ...running.filter((_, index) => !connected[index])];
  }

  async moveToCurrentBinary(entry) {
    const { ticket } = entry;
    await this.enqueue(entry, async () => {
      const outdated = entry.phase === "running" && entry.process.version !== this.binary.version;
      if (outdated && entry.ticket === ticket && (await this.isAlive(entry, entry.process))) {
        await this.note(entry, "INF", `cloudflared 升级到 ${this.binary.version}，正在切换进程`);
        await this.replaceProcess(entry, ticket);
      }
    });
  }
}

module.exports = {
  CloudflaredManager,
  ConnectorError,
  buildConfigFile
};
