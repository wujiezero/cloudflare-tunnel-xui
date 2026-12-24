"use strict";

// Boots the real server in a throwaway directory, against the in-memory mock of
// the Cloudflare API and with whatever cloudflared executable a test needs.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { createMockCloudflare } = require("./mock-cloudflare");

const root = path.resolve(__dirname, "../..");
const FAKE = path.join(__dirname, "fake-cloudflared.js");

/** Script that runs the fake cloudflared with the given FAKE_CFD_* settings. */
function fakeCloudflared(env = {}) {
  const assignments = Object.entries(env).map(([name, value]) => `export ${name}='${value}'\n`).join("");
  return `#!/bin/sh\n${assignments}exec "${process.execPath}" "${FAKE}" "$@"\n`;
}

async function freePort() {
  const server = net.createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  await once(server, "close");
  return port;
}

/**
 * @param {object} options
 * @param {string} options.binary content of the cloudflared executable
 * @param {object} [options.cloudflared] overrides for that section of config.json
 * @param {object} [options.env] extra environment variables for the server
 * @param {number} [options.port] default: any free one
 */
async function startPanel({ binary, cloudflared = {}, env = {}, port: wantedPort }) {
  const mock = createMockCloudflare();
  mock.server.listen(0, "127.0.0.1");
  await once(mock.server, "listening");
  const mockUrl = `http://127.0.0.1:${mock.server.address().port}`;

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xui-panel-"));
  const binaryPath = path.join(dir, "cloudflared");
  fs.writeFileSync(binaryPath, binary, { mode: 0o755 });
  const configPath = path.join(dir, "config.json");
  const config = JSON.parse(fs.readFileSync(path.join(root, "config.example.json"), "utf8"));
  Object.assign(config.cloudflare, { encryptedAccountId: "acc123", encryptedApiToken: "tok-abc" });
  Object.assign(config.cloudflared, { autoStart: false, binaryPath }, cloudflared);
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2));

  const port = wantedPort || (await freePort());
  const baseUrl = `http://127.0.0.1:${port}`;
  const panel = { baseUrl, dir, mock, process: null, output: "" };

  panel.boot = async () => {
    const child = spawn(process.execPath, [path.join(root, "src/server.js")], {
      cwd: dir,
      env: {
        ...process.env,
        HOST: "127.0.0.1",
        PORT: String(port),
        CONFIG_PATH: configPath,
        CLOUDFLARE_API_BASE_URL: mockUrl,
        FAKE_CFD_API: mockUrl,
        // Nothing here may reach the internet; tests that need releases bring their own server.
        CLOUDFLARED_PACKAGES_URL: "http://127.0.0.1:9",
        CLOUDFLARED_GITHUB_URL: "http://127.0.0.1:9",
        ...env
      },
      stdio: ["ignore", "pipe", "pipe"]
    });
    panel.process = child;
    for (const stream of [child.stdout, child.stderr]) {
      stream.on("data", (chunk) => { panel.output += chunk; });
    }
    const deadline = Date.now() + 15000;
    while (!(await fetch(`${baseUrl}/api/health`).then((res) => res.ok, () => false))) {
      assert.ok(Date.now() < deadline && child.exitCode === null, `server did not start:\n${panel.output}`);
      await new Promise((resolve) => { setTimeout(resolve, 50); });
    }
  };

  /** What `docker stop` does. */
  panel.shutDown = async () => {
    if (panel.process.exitCode === null && panel.process.signalCode === null) {
      panel.process.kill("SIGTERM");
      await once(panel.process, "exit");
    }
  };

  panel.close = async () => {
    await panel.shutDown();
    mock.server.closeAllConnections();
    mock.server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  };

  panel.Client = class Client {
    constructor() {
      this.cookie = "";
      this.csrf = "";
    }

    async request(method, urlPath, body, headers = {}) {
      const response = await fetch(`${baseUrl}${urlPath}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          Origin: baseUrl,
          ...(this.cookie ? { Cookie: this.cookie } : {}),
          ...(method !== "GET" && this.csrf ? { "X-CSRF-Token": this.csrf } : {}),
          ...headers
        },
        body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body)
      });
      const setCookie = response.headers.get("set-cookie");
      if (setCookie) this.cookie = setCookie.split(";")[0];
      const csrf = response.headers.get("x-csrf-token");
      if (csrf) this.csrf = csrf;
      const type = response.headers.get("content-type") || "";
      const data = type.includes("json") ? await response.json() : await response.text();
      return { status: response.status, data, headers: response.headers };
    }

    async login() {
      await this.request("GET", "/api/auth/me");
      const res = await this.request("POST", "/api/auth/login", { username: "admin", password: "ChangeMe123!" });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      return this;
    }
  };

  try {
    await panel.boot();
  } catch (error) {
    await panel.close(); // Otherwise the mock keeps the test process alive for good.
    throw error;
  }
  return panel;
}

module.exports = { fakeCloudflared, startPanel };
