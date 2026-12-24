"use strict";

const assert = require("node:assert/strict");
const http = require("node:http");
const net = require("node:net");
const { describe, test } = require("node:test");
const { checkOrigin } = require("../src/origin-check");

async function listen(t, server) {
  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => {
    server.closeAllConnections?.();
    server.close();
  });
  return server.address().port;
}

describe("checking a local service", { concurrency: true }, () => {
  test("any answer below 500 means the service is there", async (t) => {
    const port = await listen(t, http.createServer((req, res) => res.writeHead(Number(req.url.slice(1))).end()));
    assert.deepEqual(await checkOrigin(`http://127.0.0.1:${port}/401`), {
      ok: true,
      status: 401,
      message: "源站有响应：HTTP 401 Unauthorized"
    });
    const failing = await checkOrigin(`http://127.0.0.1:${port}/502`);
    assert.equal(failing.ok, false);
    assert.match(failing.message, /返回了错误：HTTP 502/);
  });

  test("a closed port is explained, also for localhost with its two addresses", async (t) => {
    const server = net.createServer();
    const port = await listen(t, server);
    await new Promise((resolve) => {
      server.close(resolve);
    });
    for (const service of [`http://localhost:${port}`, `https://127.0.0.1:${port}`, `tcp://localhost:${port}`]) {
      assert.deepEqual(await checkOrigin(service), { ok: false, message: "连接被拒绝，这个地址上没有服务在监听。" });
    }
  });

  test("a service that accepts and stays silent times out", async (t) => {
    const port = await listen(t, net.createServer((socket) => socket.on("error", () => null)));
    assert.match((await checkOrigin(`http://127.0.0.1:${port}`)).message, /超时/);
  });

  test("https on a plain HTTP port", async (t) => {
    const port = await listen(t, http.createServer((_req, res) => res.end()));
    assert.match((await checkOrigin(`https://127.0.0.1:${port}`)).message, /可能没有启用 HTTPS/);
  });

  test("SSH and other TCP services are tested by connecting", async (t) => {
    const port = await listen(t, net.createServer((socket) => socket.on("error", () => null)));
    for (const scheme of ["tcp", "ssh"]) {
      assert.equal((await checkOrigin(`${scheme}://127.0.0.1:${port}`)).ok, true);
    }
  });

  test("what cannot be tested is said so", async () => {
    assert.match((await checkOrigin("tcp://127.0.0.1")).message, /无法直接测试/);
    assert.match((await checkOrigin("unix:/run/app.sock")).message, /无法直接测试/);
    assert.match((await checkOrigin("localhost")).message, /格式不正确/);
  });
});
