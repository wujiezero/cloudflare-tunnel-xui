// Behavioural tests for the pure frontend helpers. The source is an ES module
// inside a CommonJS package, so it is loaded through a data: URL.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const source = fs.readFileSync(new URL("../src/frontend/utils/formatters.js", import.meta.url), "utf8");
const f = await import(`data:text/javascript,${encodeURIComponent(source)}`);

test("getTunnelHealth maps Cloudflare status and local processes", () => {
  const running = new Set(["b"]);
  assert.equal(f.getTunnelHealth({ id: "a", status: "healthy" }, running).label, "在线");
  assert.equal(f.getTunnelHealth({ id: "a", status: "degraded" }, running).level, "warn");
  assert.equal(f.getTunnelHealth({ id: "a", status: "degraded" }, running).online, true);
  assert.equal(f.getTunnelHealth({ id: "a", status: "down" }, running).online, false);
  const local = f.getTunnelHealth({ id: "b", status: "inactive" }, running);
  assert.equal(local.online, true);
  assert.equal(local.runningLocally, true);
});

test("mergeLineSnapshots appends only the new tail of a log snapshot", () => {
  assert.deepEqual(f.mergeLineSnapshots(["a", "b", "c"], ["b", "c", "d"]), ["a", "b", "c", "d"]);
  assert.deepEqual(f.mergeLineSnapshots([], ["x"]), ["x"]);
  assert.equal(f.mergeLineSnapshots(["a"], Array.from({ length: 1200 }, (_, i) => `l${i}`)).length, 1000);
});

test("parseMetricsText sums known cloudflared metrics", () => {
  const text = [
    "# HELP x",
    "cloudflared_tunnel_ha_connections 4",
    'cloudflared_tunnel_total_requests{a="1"} 10',
    'cloudflared_tunnel_total_requests{a="2"} 5',
    "cloudflared_tunnel_request_errors 1"
  ].join("\n");
  const parsed = f.parseMetricsText(text);
  assert.equal(parsed.activeConnections, "4");
  assert.equal(parsed.totalRequests, "15");
  assert.equal(parsed.errors, "1");
  assert.equal(f.parseMetricsText("").uptime, "—");
});

test("time helpers", () => {
  const now = Date.parse("2026-10-26T12:00:00Z");
  assert.equal(f.formatRelativeTime(now - 5000, now), "刚刚");
  assert.equal(f.formatRelativeTime(now - 5 * 60000, now), "5 分钟前");
  assert.equal(f.formatDuration("2026-10-26T10:30:00Z", now), "1h 30m");
  assert.equal(f.formatLogTime("2026-10-26T10:30:05Z"), "10:30:05");
  assert.equal(f.formatBytes(1536), "1.5 KB");
});
