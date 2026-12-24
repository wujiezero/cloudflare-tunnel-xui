"use strict";

// The local cloudflared executable: is it usable, which version is it, is there
// a newer one, and how to replace it without ever leaving its path empty.

const fsp = require("node:fs/promises");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { compareVersions, downloadLatestBinary, findLatestRelease, parseVersion } = require("./cloudflared-release");

const LATEST_TTL_MS = 6 * 60 * 60 * 1000;

function describeProbeError(error, output) {
  if (error?.killed) {
    return "执行 --version 超时";
  }
  if (error?.code === "ENOENT") {
    return "缺少运行它所需的解释器或系统库"; // The file itself is there, see refresh().
  }
  if (error?.code === "EACCES") {
    return "没有执行权限";
  }
  // errno 86 is macOS's "bad CPU type", which Node has no name for.
  if (error?.code === "ENOEXEC" || error?.errno === -86) {
    return "与本机的系统或 CPU 架构不匹配";
  }
  return (output || error?.message || "不是 cloudflared 可执行文件").split("\n")[0].slice(0, 200);
}

class CloudflaredBinary {
  /**
   * @param {() => Promise<string>} getPath absolute path of the executable; asked every time because it is configurable
   * @param {object} [options] `sources` is passed on to cloudflared-release (tests point it at a local server)
   */
  constructor(getPath, { sources = {}, probeTimeoutMs = 15 * 1000 } = {}) {
    this.getPath = getPath;
    this.sources = sources;
    this.probeTimeoutMs = probeTimeoutMs;
    this.state = "unknown"; // unknown | ready | missing | broken
    this.version = ""; // "2026.12.2"
    this.versionText = ""; // the whole `--version` line
    this.error = "";
    this.installError = ""; // why the last download did not end in a working executable
    this.download = null; // { version, source, receivedBytes, totalBytes } while downloading
    this.latest = null; // { version, source, checkedAt }
    this.fingerprint = "";
    this.refreshing = Promise.resolve();
    this.installing = null;
  }

  async probe(binaryPath) {
    for (let attempt = 1; ; attempt += 1) {
      const { error, output } = await new Promise((resolve) => {
        const finish = (failure, stdout = "", stderr = "") =>
          resolve({ error: failure, output: `${stdout}\n${stderr}`.trim() });
        try {
          execFile(
            binaryPath,
            ["--version"],
            { encoding: "utf8", timeout: this.probeTimeoutMs, killSignal: "SIGKILL" },
            finish
          );
        } catch (failure) {
          finish(failure); // spawn() throws right away for a foreign architecture.
        }
      });

      if (error?.code === "ETXTBSY" && attempt < 5) {
        // Another process forked while the file was being written; it closes its copy in a moment.
        await new Promise((resolve) => setTimeout(resolve, 100));
        continue;
      }
      if (error || !/cloudflared/i.test(output)) {
        return { usable: false, error: describeProbeError(error, output) };
      }
      return { usable: true, text: output.split("\n")[0], version: parseVersion(output) };
    }
  }

  /**
   * Brings the facts up to date and returns whether the executable can be used.
   * Cheap unless the file changed. Runs one call after another: a slow probe of the
   * file that was there before must not overwrite what is known about the new one.
   */
  refresh() {
    const result = this.refreshing.then(() => this.readFacts());
    this.refreshing = result.catch(() => null);
    return result;
  }

  async readFacts() {
    const binaryPath = await this.getPath();
    const stats = await fsp.stat(binaryPath).catch(() => null);
    const fingerprint = stats?.isFile() ? `${binaryPath}:${stats.size}:${stats.mtimeMs}` : "";
    if (fingerprint && fingerprint === this.fingerprint) {
      return this.state === "ready";
    }

    const result = fingerprint ? await this.probe(binaryPath) : { usable: false, error: "文件不存在" };
    this.state = result.usable ? "ready" : fingerprint ? "broken" : "missing";
    this.version = result.version || "";
    this.versionText = result.text || "";
    this.error = result.error || "";
    this.fingerprint = fingerprint;
    return result.usable;
  }

  /** Makes sure there is a working executable, downloading one when needed. */
  async ensureReady() {
    if (!(await this.refresh())) {
      console.log(`cloudflared is ${this.state} (${this.error}), downloading the latest release...`);
      await this.installLatest();
      console.log(`cloudflared ${this.version} installed.`);
    }
  }

  async checkLatest({ force = false } = {}) {
    if (force || !this.latest || Date.now() - this.latest.checkedAt > LATEST_TTL_MS) {
      const release = await findLatestRelease(this.sources);
      this.latest = { version: release.version, source: release.source, checkedAt: Date.now() };
    }
    return this.latest;
  }

  isUpdateAvailable() {
    return Boolean(this.latest && this.state === "ready" && compareVersions(this.latest.version, this.version) > 0);
  }

  /** Downloads the newest release and puts it in place. Concurrent callers share one download. */
  installLatest() {
    this.installing ??= this.install().finally(() => {
      this.installing = null;
    });
    return this.installing;
  }

  async install() {
    const binaryPath = await this.getPath();
    await this.refresh();
    this.installError = "";
    this.download = { version: "", source: "", receivedBytes: 0, totalBytes: 0 };
    try {
      const { release, binary } = await downloadLatestBinary({
        ...this.sources,
        onSource: ({ version, source, size }) => {
          this.download = { version, source, receivedBytes: 0, totalBytes: size };
        },
        onProgress: (progress) => Object.assign(this.download, progress)
      });
      await fsp.mkdir(path.dirname(binaryPath), { recursive: true });
      await this.replace(binaryPath, binary, release.version);
      this.latest = { version: release.version, source: release.source, checkedAt: Date.now() };
      return release;
    } catch (error) {
      this.installError = error.message;
      throw error;
    } finally {
      this.download = null;
    }
  }

  async replace(binaryPath, content, expectedVersion) {
    const candidate = `${binaryPath}.download`;
    try {
      await fsp.writeFile(candidate, content);
      await fsp.chmod(candidate, 0o755);
      const result = await this.probe(candidate);
      if (!result.usable) {
        throw new Error(`下载的 cloudflared 无法在本机运行：${result.error}`);
      }
      if (result.version !== expectedVersion) {
        throw new Error(`下载的 cloudflared 版本是 ${result.version || "未知"}，预期是 ${expectedVersion}`);
      }

      if (this.state === "ready") {
        const previous = `${binaryPath}.previous`;
        await fsp.rm(previous, { force: true });
        await fsp.link(binaryPath, previous).catch(() => fsp.copyFile(binaryPath, previous));
      }
      // rename() swaps the file in one step and leaves running processes on the old one.
      await fsp.rename(candidate, binaryPath);
    } finally {
      await fsp.rm(candidate, { force: true }).catch(() => null);
    }
    await this.refresh();
  }

  /** Puts back the executable that the last replace() kept. */
  async rollback() {
    const binaryPath = await this.getPath();
    await fsp.rename(`${binaryPath}.previous`, binaryPath);
    await this.refresh();
  }

  describe() {
    return {
      state: this.state,
      version: this.version,
      versionText: this.versionText,
      error: this.state === "ready" ? "" : this.installError || this.error,
      download: this.download ? { ...this.download } : null,
      latestVersion: this.latest?.version || "",
      latestCheckedAt: this.latest ? new Date(this.latest.checkedAt).toISOString() : null,
      updateAvailable: this.isUpdateAvailable()
    };
  }
}

module.exports = { CloudflaredBinary };
