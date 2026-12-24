"use strict";

// Runs real processes: every tunnel started here is a fake cloudflared
// (test/support/fake-cloudflared.js) with the timing and exit behaviour of the
// real one, so races between processes show up like they do in production.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { describe, test } = require("node:test");
const { CloudflaredManager, buildConfigFile } = require("../src/cloudflared-manager");
const { inspectProcess } = require("../src/process-utils");
const { createReleaseServer } = require("./support/release-server");

const FAKE = path.join(__dirname, "support", "fake-cloudflared.js");
const [A, B, C] = ["a", "b", "c"].map((letter) => `${letter.repeat(8)}-0000-4000-8000-${letter.repeat(12)}`);

const TIMING = {
  connectMs: 5000,
  handoverMs: 5000,
  pollMs: 25,
  readyCacheMs: 0,
  termMs: 2000,
  secondTermMs: 300,
  killMs: 3000,
  restartDelaysMs: [50]
};

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function until(check, what, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    assert.ok(Date.now() < deadline, `timed out waiting for ${what}`);
    await sleep(25);
  }
}

function fakeBinary(env = {}) {
  const assignments = Object.entries(env).map(([name, value]) => `export ${name}='${value}'\n`).join("");
  return `#!/bin/sh\n${assignments}exec "${process.execPath}" "${FAKE}" "$@"\n`;
}

function writeBinary(file, env) {
  fs.writeFileSync(`${file}.new`, fakeBinary(env), { mode: 0o755 });
  fs.renameSync(`${file}.new`, file);
}

let nextPort = 23000;

/** A panel with its own directory. Calling `again()` is what a panel restart looks like. */
function createPanel(t, { env, timing, ...options } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xui-manager-"));
  const binaryPath = path.join(dir, "cloudflared");
  writeBinary(binaryPath, env);
  const firstMetricsPort = nextPort;
  nextPort += 20; // tests run side by side
  const managers = [];
  const again = () => {
    const manager = new CloudflaredManager(
      { readConfig: async () => ({ cloudflared: { binaryPath } }) },
      { runtimeRoot: path.join(dir, "run"), firstMetricsPort, timing: { ...TIMING, ...timing }, ...options }
    );
    managers.push(manager);
    return manager;
  };
  t.after(async () => {
    await Promise.all(managers.map((manager) => manager.shutdown()));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, binaryPath, again, manager: again() };
}

const startOptions = (tunnelId, extra = {}) => ({
  tunnelId,
  tunnelName: `tunnel-${tunnelId[0]}`,
  runToken: `token-${tunnelId}`,
  mappings: [{ hostname: `${tunnelId[0]}.example.com`, service: "http://localhost:8080" }],
  ...extra
});

const isGone = async (pid) => !(await inspectProcess(pid));
const runDir = (panel, tunnelId) => path.join(panel.dir, "run", tunnelId);

describe("cloudflared manager", { concurrency: true }, () => {
  test("tunnels started at the same moment each get their own metrics port", async (t) => {
    // cloudflared binds the port well after it starts; all three used to pick the same one.
    const { manager } = createPanel(t, { env: { FAKE_CFD_BIND_DELAY_MS: 600 } });
    const results = await Promise.all([A, B, C].map((id) => manager.start(startOptions(id))));
    assert.deepEqual(results.map((item) => item.state), ["connected", "connected", "connected"]);
    assert.equal(new Set(results.map((item) => item.metricsPort)).size, 3);
    assert.equal((await manager.getStatus()).processes.filter((item) => item.source === "managed").length, 3);
  });

  test("a metrics port lost to another program at the last moment is replaced", async (t) => {
    const { manager } = createPanel(t, { env: { FAKE_CFD_BIND_DELAY_MS: 500 } });
    const starting = manager.start(startOptions(A));
    const port = await until(() => manager.getEntry(A).process?.port, "the first process");
    const squatter = net.createServer().listen(port, "127.0.0.1");
    t.after(() => squatter.close());
    await once(squatter, "listening");

    const status = await starting;
    assert.equal(status.state, "connected");
    assert.notEqual(status.metricsPort, port);
  });

  test("a stale pid file never gets another process signalled", async (t) => {
    const panel = createPanel(t);
    const bystander = spawn("sleep", ["60"], { stdio: "ignore" });
    t.after(() => bystander.kill("SIGKILL"));
    for (const id of [A, B]) {
      fs.mkdirSync(runDir(panel, id), { recursive: true });
      fs.writeFileSync(path.join(runDir(panel, id), "cloudflared.pid"), `${bystander.pid}\n`);
    }

    assert.equal((await panel.manager.getManagedTunnelStatus(A)).running, false);
    assert.equal((await panel.manager.start(startOptions(A))).state, "connected");
    await panel.manager.stop(A);
    await panel.manager.stop(B);
    assert.ok(await inspectProcess(bystander.pid), "the bystander is still running");
  });

  test("zombies and threads do not count as running processes", async (t) => {
    // `sleep 0` exits while its parent has been replaced by a program that never reaps it.
    const parent = spawn("sh", ["-c", "sleep 0 & echo $!; exec sleep 60"], { stdio: ["ignore", "pipe", "ignore"] });
    t.after(() => parent.kill("SIGKILL"));
    const [output] = await once(parent.stdout, "data");
    const zombie = Number(String(output).trim());
    await until(() => isGone(zombie), "the zombie to be recognised");
    assert.doesNotThrow(() => process.kill(zombie, 0), "it still answers kill(pid, 0)");

    if (process.platform === "linux") {
      const thread = fs.readdirSync("/proc/self/task").map(Number).find((tid) => tid !== process.pid);
      assert.doesNotThrow(() => process.kill(thread, 0));
      assert.equal(await inspectProcess(thread), null);
    }
  });

  test("starting twice at once leaves one process", async (t) => {
    const { manager } = createPanel(t);
    const [first, second] = await Promise.all([manager.start(startOptions(A)), manager.start(startOptions(A))]);
    assert.equal(first.pid, second.pid);
    assert.equal(second.alreadyRunning, true);
  });

  test("stopping cancels a start that is still in progress", async (t) => {
    const panel = createPanel(t, { env: { FAKE_CFD_CONNECT_DELAY_MS: 60000 } });
    const starting = panel.manager.start(startOptions(A));
    const pid = await until(() => panel.manager.getEntry(A).process?.pid, "the process");
    const [, status] = await Promise.all([
      assert.rejects(starting, { code: "cancelled" }),
      panel.manager.stop(A)
    ]);
    assert.equal(status.state, "stopped");
    assert.ok(await isGone(pid));
    assert.equal(fs.existsSync(runDir(panel, A)), false);
  });

  test("a process that ignores SIGTERM is killed, and stop() waits for that", async (t) => {
    const { manager } = createPanel(t, { env: { FAKE_CFD_IGNORE_TERM: 1 }, timing: { termMs: 150, secondTermMs: 150 } });
    const { pid } = await manager.start(startOptions(A));
    assert.equal((await manager.stop(A)).running, false);
    assert.ok(await isGone(pid));
  });

  test("a connector that dies is started again until it is stopped", async (t) => {
    const { manager } = createPanel(t);
    const { pid } = await manager.start(startOptions(A));
    process.kill(pid, "SIGKILL");
    const status = await until(async () => {
      const current = await manager.getManagedTunnelStatus(A);
      return current.state === "connected" && current.pid !== pid && current;
    }, "the restarted connector");
    assert.equal(status.problem, null);
    await manager.stop(A);
    assert.ok(await isGone(status.pid));
  });

  test("stopping also works while a restart is pending", async (t) => {
    const { manager } = createPanel(t, { timing: { restartDelaysMs: [400] } });
    const { pid } = await manager.start(startOptions(A));
    process.kill(pid, "SIGKILL");
    const waiting = await until(async () => {
      const current = await manager.getManagedTunnelStatus(A);
      return current.state === "restarting" && current;
    }, "the pending restart");
    assert.match(waiting.problem.message, /SIGKILL/);
    assert.equal(waiting.restart.attempts, 1);

    assert.equal((await manager.stop(A)).state, "stopped");
    await sleep(600);
    assert.equal((await manager.getManagedTunnelStatus(A)).state, "stopped");
  });

  test("connectors come back after the panel was shut down, without asking Cloudflare", async (t) => {
    const panel = createPanel(t);
    const before = await Promise.all([A, B].map((id) => panel.manager.start(startOptions(id))));
    await panel.manager.start(startOptions(C));
    await panel.manager.stop(C);
    await panel.manager.shutdown();
    assert.ok((await Promise.all(before.map((item) => isGone(item.pid)))).every(Boolean));

    const next = panel.again(); // no loadStartOptions: asking would fail
    await next.restoreAll();
    const after = await Promise.all([A, B, C].map((id) => next.getManagedTunnelStatus(id)));
    assert.deepEqual(after.map((item) => item.state), ["connected", "connected", "stopped"]);
    assert.equal(after[0].tunnelName, "tunnel-a");
  });

  test("autoStart: false leaves stopped connectors alone", async (t) => {
    const panel = createPanel(t);
    await panel.manager.start(startOptions(A));
    await panel.manager.shutdown();
    const next = panel.again();
    await next.restoreAll({ autoStart: false });
    assert.equal((await next.getManagedTunnelStatus(A)).running, false);
  });

  test("what version 1.1 left behind is enough to bring its tunnels back", async (t) => {
    const panel = createPanel(t);
    for (const id of [A, B]) {
      const dir = runDir(panel, id);
      fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
      const { tunnelName, mappings } = startOptions(id);
      // Every tunnel had the same port, and PIDs start over in a new container.
      const meta = { tunnelId: id, tunnelName, metricsPort: 49312, mappings, catchAllService: "http_status:404" };
      fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify(meta));
      fs.writeFileSync(path.join(dir, "cloudflared.pid"), `${process.pid}\n`);
      fs.writeFileSync(path.join(dir, "cloudflared.token"), `token-${id}\n`, { mode: 0o644 });
      fs.writeFileSync(path.join(dir, "cloudflared-config.yml"), buildConfigFile(mappings));
    }

    await panel.manager.restoreAll();
    const after = await Promise.all([A, B].map((id) => panel.manager.getManagedTunnelStatus(id)));
    assert.deepEqual(after.map(({ tunnelName, state }) => [tunnelName, state]), [["tunnel-a", "connected"], ["tunnel-b", "connected"]]);
    assert.notEqual(after[0].metricsPort, after[1].metricsPort);
    assert.equal(fs.statSync(runDir(panel, A)).mode & 0o777, 0o700, "run tokens are nobody else's business");
  });

  test("connectors that survived a panel crash are taken over, not doubled", async (t) => {
    const panel = createPanel(t);
    const { pid } = await panel.manager.start(startOptions(A));
    panel.manager.shuttingDown = true; // the old panel no longer reacts to anything
    fs.rmSync(path.join(runDir(panel, A), "cloudflared.pid")); // and lost track of the process

    const next = panel.again();
    await next.restoreAll();
    const status = await next.getManagedTunnelStatus(A);
    assert.equal(status.pid, pid);
    assert.equal(status.state, "connected");
    assert.equal((await next.start(startOptions(A))).pid, pid);

    // Not a child process, so only the periodic check notices that it is gone.
    process.kill(pid, "SIGKILL");
    await until(() => isGone(pid), "the process to exit");
    await next.reconcile();
    await until(async () => (await next.getManagedTunnelStatus(A)).state === "connected", "the replacement");
  });

  test("a start that fails says why and does not repeat by itself", async (t) => {
    const panel = createPanel(t, { env: { FAKE_CFD_FAIL: "Provided Tunnel token is not valid." } });
    await assert.rejects(panel.manager.start(startOptions(A)), (error) => {
      assert.equal(error.code, "invalid-token");
      assert.match(error.message, /凭证/);
      assert.match(error.logs.join("\n"), /token is not valid/);
      return true;
    });
    const status = await panel.manager.getManagedTunnelStatus(A);
    assert.equal(status.state, "failed");
    assert.match(status.problem.message, /凭证/);
    assert.equal(fs.existsSync(path.join(runDir(panel, A), "cloudflared.token")), false);

    const next = panel.again();
    await next.restoreAll();
    assert.equal((await next.getManagedTunnelStatus(A)).state, "failed");
  });

  test("a route copy cloudflared cannot parse does not keep the tunnel down", async (t) => {
    const panel = createPanel(t, { env: { FAKE_CFD_REJECT_CONFIG: "a.example.com" } });
    assert.equal((await panel.manager.start(startOptions(A))).state, "connected");
    const { recentLogs } = await panel.manager.getLogs(A);
    assert.ok(recentLogs.some((line) => line.includes("[panel]")));
  });

  test("restarting hands over without a moment offline", async (t) => {
    const { manager } = createPanel(t);
    const before = await manager.start(startOptions(A));
    const states = new Set();
    let restarting = true;
    const sampling = (async () => {
      while (restarting) {
        states.add((await manager.getManagedTunnelStatus(A)).state);
        await sleep(15);
      }
    })();
    const after = await manager.restart(A);
    restarting = false;
    await sampling;
    assert.deepEqual([...states], ["connected"]);
    assert.notEqual(after.pid, before.pid);
    assert.ok(await isGone(before.pid));
    const { recentLogs } = await manager.getLogs(A);
    assert.match(recentLogs.at(-1), new RegExp(`\\[panel\\] .*${after.pid}.*${before.pid}`));
  });

  test("a restart that cannot connect keeps the running connector", async (t) => {
    const { manager, binaryPath } = createPanel(t);
    const before = await manager.start(startOptions(A));
    writeBinary(binaryPath, { FAKE_CFD_FAIL: "Unauthorized: Invalid tunnel secret" });
    await assert.rejects(manager.restart(A), { code: "invalid-token" });
    const after = await manager.getManagedTunnelStatus(A);
    assert.equal(after.pid, before.pid);
    assert.equal(after.state, "connected");
  });

  test("tunnel IDs cannot reach outside the runtime directory", async (t) => {
    const panel = createPanel(t);
    for (const id of ["..", "../..", "", undefined, `${A}/..`]) {
      await assert.rejects(panel.manager.stop(id), { status: 400 });
    }
    await assert.rejects(panel.manager.stop("external:1"), { code: "external" });
    assert.ok(fs.existsSync(panel.binaryPath));
  });

  test("tunnels started outside the panel are listed without their token", async (t) => {
    const { dir, manager } = createPanel(t);
    const script = path.join(dir, "cloudflared.js");
    fs.copyFileSync(FAKE, script);
    const tokenFile = path.join(dir, "token");
    fs.writeFileSync(tokenFile, `token-${A}`);
    const port = nextPort;
    nextPort += 20;
    const args = ["tunnel", "--metrics", `127.0.0.1:${port}`, "run", "--token-file", tokenFile, "--token", "s3cret"];
    const child = spawn(process.execPath, [script, ...args], { stdio: "ignore" });
    t.after(() => child.kill("SIGKILL"));

    const status = await until(async () => {
      manager.external.at = 0;
      const { processes } = await manager.getStatus();
      return processes.find((item) => item.pid === child.pid && item.state === "connected");
    }, "the external process");
    assert.equal(status.tunnelId, `external:${child.pid}`);
    assert.equal(status.manageable, false);
    assert.doesNotMatch(JSON.stringify(status), /s3cret/);
    assert.match(await manager.getMetrics(status.tunnelId), /ha_connections 4/);
  });
});

describe("cloudflared upgrade", { concurrency: true }, () => {
  async function upgrade(manager) {
    manager.startUpgrade();
    assert.throws(() => manager.startUpgrade(), { status: 409 });
    return until(() => !manager.upgradeJob.active && manager.describeUpgrade(), "the upgrade", 20000);
  }

  async function createReleases(t, env, options = {}) {
    const releases = await createReleaseServer({
      version: "2026.12.2",
      binary: fakeBinary({ FAKE_CFD_VERSION: "2026.12.2", ...env }),
      ...options
    });
    t.after(releases.close);
    return releases;
  }

  test("installs the new version and moves running connectors to it", async (t) => {
    const { sources } = await createReleases(t);
    const { manager, binaryPath } = createPanel(t, { binary: { sources } });
    const before = await Promise.all([A, B].map((id) => manager.start(startOptions(id))));
    assert.deepEqual(before.map((item) => item.version), ["2026.3.0", "2026.3.0"]);

    const job = await upgrade(manager);
    assert.equal(job.step, "done", job.message);
    assert.deepEqual([job.fromVersion, job.toVersion], ["2026.3.0", "2026.12.2"]);
    assert.deepEqual(job.connectors, { total: 2, done: 2 });
    const after = await Promise.all([A, B].map((id) => manager.getManagedTunnelStatus(id)));
    assert.deepEqual(after.map((item) => [item.version, item.state]), Array(2).fill(["2026.12.2", "connected"]));
    assert.ok(fs.existsSync(`${binaryPath}.previous`));
    assert.equal(manager.binary.describe().updateAvailable, false);

    assert.match((await upgrade(manager)).message, /已经是最新版本/);
  });

  test("a start without cloudflared says so and fetches it", async (t) => {
    const { sources } = await createReleases(t);
    const { manager, binaryPath } = createPanel(t, { binary: { sources } });
    fs.rmSync(binaryPath);
    await assert.rejects(manager.start(startOptions(A)), { code: "binary-unavailable", status: 503, message: /正在下载/ });
    await until(() => manager.binary.state === "ready", "the download");
    assert.equal((await manager.start(startOptions(A))).version, "2026.12.2");
  });

  test("goes back to the old version when connectors do not come up with the new one", async (t) => {
    const { sources } = await createReleases(t, { FAKE_CFD_FAIL: "something broke" });
    const { manager } = createPanel(t, { binary: { sources } });
    const before = await manager.start(startOptions(A));
    const job = await upgrade(manager);
    assert.equal(job.step, "failed");
    assert.match(job.message, /已退回 2026\.3\.0/);
    assert.equal(manager.binary.version, "2026.3.0");
    const after = await manager.getManagedTunnelStatus(A);
    assert.deepEqual([after.pid, after.state], [before.pid, "connected"]);
  });

  test("a tunnel that was down before does not stand in the way of an upgrade", async (t) => {
    const { sources } = await createReleases(t, { FAKE_CFD_FAIL: "Unauthorized: Tunnel not found", FAKE_CFD_FAIL_ONLY: A });
    const { manager, binaryPath } = createPanel(t, {
      env: { FAKE_CFD_CONNECT_DELAY_MS: 60000 },
      timing: { connectMs: 600 },
      binary: { sources }
    });
    assert.equal((await manager.start(startOptions(A))).state, "connecting");
    writeBinary(binaryPath);
    await manager.start(startOptions(B));
    await until(async () => (await manager.getManagedTunnelStatus(B)).state === "connected", "the healthy tunnel");

    const job = await upgrade(manager);
    assert.equal(job.step, "done", job.message);
    assert.deepEqual(job.failures.map((item) => item.tunnelId), [A]);
    const after = await manager.getManagedTunnelStatus(B);
    assert.deepEqual([after.version, after.state], ["2026.12.2", "connected"]);
  });

  test("a slow look at the old file does not overwrite what is known about the new one", async (t) => {
    const { manager: { binary }, binaryPath } = createPanel(t);
    const looks = []; // answered by hand, the second one first if it does not wait for its turn
    binary.probe = () => new Promise((resolve) => {
      looks.push((version) => resolve({ usable: true, version }));
    });

    const first = binary.refresh();
    await until(() => looks.length === 1, "the first look");
    writeBinary(binaryPath, { FAKE_CFD_VERSION: "2026.12.2" });
    const second = binary.refresh();
    await sleep(200);
    looks[1]?.("2026.12.2");
    looks[0]("2026.3.0");
    await until(() => looks.length === 2, "the second look");
    looks[1]("2026.12.2");
    await Promise.all([first, second]);
    assert.equal(binary.version, "2026.12.2");
  });

  test("never installs a file that does not match its checksum", async (t) => {
    const { sources } = await createReleases(t, {}, { corrupt: true });
    const { manager, binaryPath } = createPanel(t, { binary: { sources } });
    const job = await upgrade(manager);
    assert.equal(job.step, "failed");
    assert.match(job.message, /校验不一致/);
    assert.equal(manager.binary.version, "2026.3.0");
    assert.equal(fs.existsSync(`${binaryPath}.download`), false);
  });

  test("a missing executable is downloaded", async (t) => {
    const { sources } = await createReleases(t);
    const { manager, binaryPath } = createPanel(t, { binary: { sources } });
    fs.rmSync(binaryPath);
    assert.equal((await manager.getStatus()).binary.state, "missing");
    await manager.binary.ensureReady();
    assert.equal((await manager.getStatus()).binary.version, "2026.12.2");
    assert.equal((await manager.start(startOptions(A))).state, "connected");
  });
});

test("the local route file is valid for cloudflared's YAML parser", () => {
  const yaml = buildConfigFile(
    [
      {
        hostname: "a.example.com",
        path: "/api/.*",
        service: "https://10.0.0.2:8443",
        originRequest: { connectTimeout: 10, noTLSVerify: true, keepAliveConnections: 5, access: { required: true }, caPool: "" }
      },
      { path: "^/only-path$", service: "http://localhost:81" },
      { service: "http://localhost:82" } // would swallow every rule after it
    ],
    "http_status:503"
  );
  assert.equal(
    yaml,
    `ingress:
  - hostname: "a.example.com"
    path: "/api/.*"
    service: "https://10.0.0.2:8443"
    originRequest:
      connectTimeout: "10s"
      noTLSVerify: true
      keepAliveConnections: 5
      access: {"required":true}
  - path: "^/only-path$"
    service: "http://localhost:81"
  - service: "http_status:503"
`
  );
});
