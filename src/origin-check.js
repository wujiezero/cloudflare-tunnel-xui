"use strict";

// Whether the local service behind a route answers, seen from this host. That is
// where cloudflared will connect to it from.

const http = require("node:http");
const https = require("node:https");
const net = require("node:net");

const TIMEOUT_MS = 3000;
// cloudflared's other protocols are plain TCP on the local side. 0: the port must be given.
const TCP_PORTS = { "tcp:": 0, "ssh:": 22, "rdp:": 3389, "smb:": 445 };

function describeError(error) {
  // Connecting to "localhost" tries IPv6 and IPv4, and fails with an AggregateError without a message.
  const { code = "", message } = error;
  if (code === "ECONNREFUSED") {
    return "连接被拒绝，这个地址上没有服务在监听。";
  }
  if (["ENOTFOUND", "EAI_AGAIN"].includes(code)) {
    return "解析不到这个主机名。";
  }
  if (["EHOSTUNREACH", "ENETUNREACH"].includes(code)) {
    return "从本机到不了这个地址，请检查网络。";
  }
  if (code === "ETIMEDOUT") {
    return "连接超时，没有收到响应。";
  }
  if (code === "ECONNRESET") {
    return "连接被对方断开。源站如果使用 HTTPS，请把协议改成 https。";
  }
  if (code === "EPROTO") {
    return "TLS 握手失败，源站可能没有启用 HTTPS。";
  }
  if (/CERT|SIGNATURE/.test(code)) {
    // Node adds advice about its own command line after a semicolon.
    return `源站的证书没有通过校验（${message.split(";")[0]}）。确认源站可信的话，可以在高级选项里打开「跳过源站 TLS 校验」。`;
  }
  return message || code || "源站无法访问。";
}

function checkHttp(url, { noTLSVerify = false } = {}) {
  const transport = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const request = transport.get(
      url,
      { rejectUnauthorized: !noTLSVerify, signal: AbortSignal.timeout(TIMEOUT_MS) },
      ({ statusCode: status, statusMessage }) => {
        const answer = `HTTP ${status} ${statusMessage || ""}`.trim();
        const ok = status < 500; // a login page or a 404 is an answer, too
        resolve({ ok, status, message: ok ? `源站有响应：${answer}` : `源站返回了错误：${answer}` });
        request.destroy();
      }
    );
    request.once("error", reject);
  });
}

function checkTcp(host, port) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port, signal: AbortSignal.timeout(TIMEOUT_MS) }, () => {
      resolve({ ok: true, message: "端口可以连接。" });
      socket.destroy();
    });
    socket.once("error", reject);
  });
}

/** @returns {Promise<{ok: boolean, message: string, status?: number}>} */
async function checkOrigin(service, options) {
  const url = URL.canParse(service) ? new URL(service) : null;
  if (!url) {
    return { ok: false, message: "源站地址格式不正确。" };
  }
  const isHttp = ["http:", "https:"].includes(url.protocol);
  const port = Number(url.port) || TCP_PORTS[url.protocol];
  if (!isHttp && (!port || !(url.protocol in TCP_PORTS))) {
    return { ok: false, message: "这种类型的服务无法直接测试。" };
  }
  try {
    // Brackets around an IPv6 address belong to the URL only.
    return await (isHttp ? checkHttp(url, options) : checkTcp(url.hostname.replace(/^\[|\]$/g, ""), port));
  } catch (error) {
    const timedOut = ["AbortError", "TimeoutError"].includes(error.name);
    return { ok: false, message: describeError(timedOut ? { code: "ETIMEDOUT" } : error) };
  }
}

module.exports = { checkOrigin };
