#!/usr/bin/env node
"use strict";

// Stand-in for the real cloudflared binary, faithful to the parts the panel
// depends on (checked against cloudflared 2026.3.0):
//   - an explicit --metrics address is bound a moment *after* the process
//     starts, and a taken port is fatal ("Error opening metrics server
//     listener"), cloudflared never falls back to another one;
//   - /ready answers 503 until an edge connection is up, then 200;
//   - SIGTERM waits for in-flight requests (grace period), a second one does not.
//
// Knobs (environment variables):
//   FAKE_CFD_BIND_DELAY_MS     start -> metrics port bound      (default 250)
//   FAKE_CFD_CONNECT_DELAY_MS  metrics port -> edge connection  (default 150)
//   FAKE_CFD_GRACE_MS          SIGTERM -> exit                  (default 50)
//   FAKE_CFD_IGNORE_TERM       "1": only SIGKILL ends the process
//   FAKE_CFD_FAIL              message to log as fatal before exiting with 1
//   FAKE_CFD_FAIL_ONLY         tunnel ID that FAKE_CFD_FAIL applies to (default: all)
//   FAKE_CFD_REJECT_CONFIG     text the --config file must not contain, else exit with a parse error
//   FAKE_CFD_VERSION           version to report                (default 2026.3.0)
//   FAKE_CFD_API               mock Cloudflare API base URL to report connections to

const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");

const argv = process.argv.slice(2);
const version = process.env.FAKE_CFD_VERSION || "2026.3.0";
if (argv.includes("--version")) {
  console.log(`cloudflared version ${version} (built 2026-03-09-1200 UTC)`);
  process.exit(0);
}

function option(name) {
  const inline = argv.find((arg) => arg.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : "";
}

function delay(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && process.env[name] !== undefined ? value : fallback;
}

function log(level, message) {
  const time = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  fs.writeSync(2, `${time} ${level} ${message}\n`);
}

const [metricsHost, metricsPort] = option("--metrics").split(":");
const token = fs.readFileSync(option("--token-file"), "utf8").trim();
const tunnelId = token.replace(/^token-/, "");
const connectorId = crypto.randomUUID();
let readyConnections = 0;
let signals = 0;

async function report(method) {
  if (!process.env.FAKE_CFD_API) return;
  await fetch(`${process.env.FAKE_CFD_API}/__connectors/${tunnelId}/${connectorId}`, { method }).catch(() => null);
}

async function finish(code) {
  readyConnections = 0;
  await report("DELETE");
  log("INF", "Tunnel server stopped");
  log("INF", "Metrics server stopped");
  process.exit(code);
}

function onSignal() {
  signals += 1;
  if (process.env.FAKE_CFD_IGNORE_TERM === "1") return;
  if (signals > 1) {
    finish(0);
    return;
  }
  log("INF", "Initiating graceful shutdown due to signal terminated ...");
  setTimeout(() => finish(0), delay("FAKE_CFD_GRACE_MS", 50));
}
process.on("SIGTERM", onSignal);
process.on("SIGINT", onSignal);

log("INF", `Starting tunnel tunnelID=${tunnelId}`);
log("INF", `Version ${version} (Checksum fake)`);
log("INF", `Generated Connector ID: ${connectorId}`);

if (process.env.FAKE_CFD_FAIL && [undefined, tunnelId].includes(process.env.FAKE_CFD_FAIL_ONLY)) {
  log("ERR", process.env.FAKE_CFD_FAIL);
  process.exit(1);
}
if (process.env.FAKE_CFD_REJECT_CONFIG && fs.readFileSync(option("--config"), "utf8").includes(process.env.FAKE_CFD_REJECT_CONFIG)) {
  fs.writeSync(2, `error parsing YAML in config file at ${option("--config")}: yaml: unmarshal errors\n`);
  process.exit(1);
}

const metrics = http.createServer((req, res) => {
  if (req.url === "/ready") {
    const status = readyConnections > 0 ? 200 : 503;
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status, readyConnections, connectorId }));
    return;
  }
  if (req.url === "/metrics") {
    // A load that changes over time, so that charts have something to show.
    const seconds = process.uptime();
    const requests = Math.floor(seconds * 7 + 40 * (1 - Math.cos(seconds / 9)));
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end([
      `cloudflared_tunnel_ha_connections ${readyConnections}`,
      `cloudflared_tunnel_total_requests ${requests}`,
      `cloudflared_tunnel_request_errors ${Math.floor(requests / 200)}`,
      `cloudflared_tunnel_concurrent_requests_per_tunnel ${Math.round(3 + 3 * Math.sin(seconds / 9))}`,
      `cloudflared_tunnel_response_by_code{status_code="200"} ${Math.floor(requests * 0.9)}`,
      `cloudflared_tunnel_response_by_code{status_code="304"} ${Math.floor(requests * 0.06)}`,
      `cloudflared_tunnel_response_by_code{status_code="404"} ${Math.floor(requests * 0.03)}`,
      `cloudflared_tunnel_response_by_code{status_code="502"} ${Math.floor(requests * 0.01)}`,
      ...Array.from({ length: readyConnections }, (_, index) =>
        `cloudflared_tunnel_server_locations{connection_id="${index}",edge_location="lax0${index}"} 1`),
      "process_resident_memory_bytes 4.1943040e+07",
      `process_start_time_seconds ${Math.floor(Date.now() / 1000 - seconds)}`,
      ""
    ].join("\n"));
    return;
  }
  res.writeHead(200);
  res.end("OK\n");
});

metrics.on("error", (error) => {
  const reason = error.code === "EADDRINUSE" ? "bind: address already in use" : error.message;
  log("ERR", `Error opening metrics server listener error="failed to bind to address (${metricsHost}:${metricsPort}): listen tcp ${metricsHost}:${metricsPort}: ${reason}"`);
  process.exit(1);
});

setTimeout(() => {
  metrics.listen(Number(metricsPort), metricsHost, () => {
    log("INF", `Starting metrics server on ${metricsHost}:${metricsPort}/metrics`);
    setTimeout(async () => {
      if (signals) return;
      readyConnections = 4;
      for (let index = 0; index < 4; index += 1) {
        log("INF", `Registered tunnel connection connIndex=${index} connection=${crypto.randomUUID()} event=0 ip=198.41.192.${10 + index} location=lax0${index} protocol=http2`);
      }
      await report("PUT");
    }, delay("FAKE_CFD_CONNECT_DELAY_MS", 150));
  });
}, delay("FAKE_CFD_BIND_DELAY_MS", 250));
