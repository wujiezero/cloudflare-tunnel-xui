"use strict";

const assert = require("node:assert/strict");
const { describe, test } = require("node:test");

const { compareVersions, downloadLatestBinary, findLatestRelease, parseVersion } = require("../src/cloudflared-release");
const { explainLogs } = require("../src/cloudflared-diagnostics");
const { createReleaseServer } = require("./support/release-server");

const LINUX = { platform: "linux", arch: "x64" };
const MACOS = { platform: "darwin", arch: "arm64" };
const BINARY = "#!/bin/sh\necho cloudflared version 2026.12.2\n";

async function startReleases(t, options = {}) {
  const server = await createReleaseServer({ version: "2026.12.2", binary: BINARY, ...options });
  t.after(() => server.close());
  return server;
}

test("versions are compared by number, not as text", () => {
  assert.equal(parseVersion("cloudflared version 2026.3.0 (built 2026-03-01T10:00:00Z)"), "2026.3.0");
  assert.ok(compareVersions("2026.12.2", "2026.3.0") > 0);
  assert.ok(compareVersions("2026.3.0", "2026.12.2") < 0);
  assert.ok(compareVersions("2027.1.0", "2026.12.9") > 0);
  assert.ok(compareVersions("2026.12.10", "2026.12.9") > 0);
  assert.equal(compareVersions("2026.12.2", "2026.12.2"), 0);
  assert.ok(compareVersions("2024.1.0", "DEV") > 0); // self-built: everything official is newer
});

describe("download sources", { concurrency: true }, () => {
  test("Linux uses Cloudflare's package repository and leaves GitHub alone", async (t) => {
    const { sources, requests } = await startReleases(t);
    const { release, binary } = await downloadLatestBinary({ ...LINUX, ...sources });
    assert.equal(release.version, "2026.12.2"); // the index lists an older one first
    assert.equal(binary.toString(), BINARY);
    assert.ok(requests.every((url) => url.startsWith("/packages/")));
  });

  for (const [reason, options] of [
    ["cannot be reached", { packagesDown: true }],
    ["serves a damaged file", { corrupt: "packages" }]
  ]) {
    test(`GitHub takes over when the package repository ${reason}`, async (t) => {
      const { sources, requests } = await startReleases(t, options);
      const { binary } = await downloadLatestBinary({ ...LINUX, ...sources });
      assert.equal(binary.toString(), BINARY);
      assert.ok(requests.includes("/github/files/linux-amd64"));
    });
  }

  test("macOS gets GitHub's archive", async (t) => {
    const { sources, requests } = await startReleases(t);
    const { binary } = await downloadLatestBinary({ ...MACOS, ...sources });
    assert.equal(binary.toString(), BINARY);
    assert.deepEqual(requests, ["/github/releases/latest", "/github/files/darwin-arm64.tgz"]);
  });

  test("a damaged file from every source is refused, naming each source", async (t) => {
    const { sources } = await startReleases(t, { corrupt: true });
    await assert.rejects(downloadLatestBinary({ ...LINUX, ...sources }), (error) => {
      assert.equal(error.message.match(/SHA-256 校验不一致/g).length, 2);
      return true;
    });
  });

  test("a download that stops halfway is given up", async (t) => {
    const { sources } = await startReleases(t, { stalled: true });
    await assert.rejects(downloadLatestBinary({ ...MACOS, ...sources, stallTimeoutMs: 150 }), /没有收到数据/);
  });

  test("other systems are told so", async () => {
    await assert.rejects(findLatestRelease({ platform: "win32", arch: "x64" }), /暂不支持自动下载 cloudflared：win32-x64/);
  });
});

describe("reasons found in cloudflared's log", () => {
  const at = "2026-12-24T08:00:00Z";
  const CONNECTED = `${at} INF Registered tunnel connection connIndex=0 connection=1 event=0 ip=198.41.192.7 location=nrt07 protocol=quic`;

  for (const [code, line] of [
    ["port-conflict", "ERR Error opening metrics server listener error=\"listen tcp 127.0.0.1:49312: bind: address already in use\""],
    ["unsupported-version", "flag provided but not defined: -token-file"],
    ["invalid-token", "Provided Tunnel token is not valid."],
    ["invalid-token", "ERR Register tunnel error from server side error=\"Unauthorized: Tunnel not found\" connIndex=0"],
    ["invalid-config", "error parsing YAML in config file at /data/cloudflared-config.yml: yaml: line 3: mapping values are not allowed"],
    ["dns", "ERR update check failed error=\"lookup region1.v2.argotunnel.com on 127.0.0.11:53: no such host\""],
    ["edge-unreachable", "ERR Unable to establish connection with Cloudflare edge error=\"TLS handshake with edge error: EOF\" connIndex=0"],
    ["edge-unreachable", "ERR failed to dial to edge with quic: timeout: no recent network activity connIndex=0 ip=198.41.200.13"]
  ]) {
    test(`${code}: ${line.slice(0, 60)}`, () => {
      assert.equal(explainLogs([`${at} INF Starting tunnel`, line.startsWith("ERR") ? `${at} ${line}` : line]).code, code);
    });
  }

  test("what happened before the last successful connection is history", () => {
    const failure = `${at} ERR failed to dial to edge with quic: timeout`;
    assert.equal(explainLogs([failure, CONNECTED]), null);
    assert.equal(explainLogs([CONNECTED, failure]).code, "edge-unreachable");
  });

  test("an unknown error is quoted, warnings and the panel's own notes are not problems", () => {
    assert.deepEqual(explainLogs([`${at} ERR something new happened`]), { code: "unknown", message: "something new happened" });
    assert.equal(explainLogs([`${at} WRN The user running cloudflared process has a GID that is not within ping_group_range`]), null);
    assert.equal(explainLogs([`${at} WRN [panel] metrics 端口 49312 刚被其他进程占用: address already in use`]), null);
    assert.equal(explainLogs([]), null);
  });
});
