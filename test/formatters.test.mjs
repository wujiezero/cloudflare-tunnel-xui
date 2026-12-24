// Behavioural tests for the pure frontend helpers. The sources are ES modules
// inside a CommonJS package, so they are loaded through data: URLs.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

function load(name) {
  const source = fs.readFileSync(new URL(`../src/frontend/utils/${name}.js`, import.meta.url), "utf8");
  return import(`data:text/javascript,${encodeURIComponent(source)}`);
}

const [format, connectors, mappings, metrics, logs, credentials] = await Promise.all(
  ["formatters", "connectors", "mappings", "metrics", "logs", "credentials"].map(load)
);

test("numbers and times", () => {
  const now = Date.parse("2026-10-26T12:00:00Z");
  assert.equal(format.formatRelativeTime(now - 59000, now), "刚刚");
  assert.equal(format.formatRelativeTime("2026-10-26T11:55:00Z", now), "5 分钟前");
  assert.equal(format.formatRelativeTime(null, now), "—");
  assert.equal(format.formatDuration("2026-10-26T10:30:00Z", now), "1h 30m");
  assert.equal(format.formatDuration("2026-10-13T08:00:00Z", now), "13d 4h");
  assert.equal(format.formatDuration(now - 250 * 1000, now), "4m 10s");
  assert.equal(format.formatDuration(now + 1000, now), "0s", "clocks differ a little");
  assert.equal(format.formatDuration(null, now), "—");
  assert.equal(format.formatDateTime("nonsense"), "—");
  assert.equal(format.formatBytes(0), "0 B");
  assert.equal(format.formatBytes(1536), "1.5 KB");
  assert.equal(format.formatBytes(null), "—");
  assert.equal(format.formatCount(12345), "12,345");
  assert.equal(format.formatCount(1234567), "123.5万");
});

test("a tunnel with several paths on one domain shows the domain once", () => {
  const domains = ["a.example.com", "a.example.com", "b.example.com", "c.example.com"];
  const { shown, hidden, label } = format.getDomainChips(domains, 2, false);
  assert.deepEqual(shown, ["a.example.com", "b.example.com"]);
  assert.equal(hidden, 1);
  assert.equal(label, "+1 个");
  assert.equal(format.getDomainChips(domains, 2, true).shown.length, 3);
});

// ------------------------------------------------------------------ connectors

const local = (state, extra = {}) => ({ state, readyConnections: state === "connected" ? 4 : 0, ...extra });
const remote = (own = false) => ({ id: "c", connections: 2, own });

test("tunnel health follows Cloudflare when nothing runs on this host", () => {
  const health = (status, list = [remote()]) => connectors.getTunnelHealth({ status, connectors: list });
  assert.deepEqual(
    [health("healthy"), health("degraded"), health("down", []), health("inactive", [])].map(({ label, online }) => [label, online]),
    [["在线", true], ["降级", true], ["离线", false], ["未运行", false]]
  );
  assert.equal(health("healthy").runningLocally, false);
  assert.equal(health("healthy").elsewhere, 1);
  assert.equal(health("healthy").connections, 2);
});

test("the local connector is more up to date than Cloudflare's status", () => {
  const starting = connectors.getTunnelHealth({ status: "inactive", connectors: [] }, local("starting"));
  assert.deepEqual([starting.label, starting.online, starting.runningLocally], ["启动中", false, true]);

  const connected = connectors.getTunnelHealth({ status: "down", connectors: [] }, local("connected"));
  assert.deepEqual([connected.label, connected.online, connected.connections], ["在线", true, 4]);

  const unreachable = connectors.getTunnelHealth({ status: "healthy", connectors: [remote(true)] }, local("connecting"));
  assert.deepEqual([unreachable.label, unreachable.online], ["连接中", false]);
});

test("connections that Cloudflare still lists after a stop do not count as online", () => {
  const stopped = connectors.getTunnelHealth({ status: "healthy", connectors: [remote(true)] }, null);
  assert.deepEqual([stopped.label, stopped.online, stopped.connections], ["离线", false, 0]);
});

test("a failed start is shown unless the tunnel is served from elsewhere", () => {
  assert.equal(connectors.getTunnelHealth({ status: "inactive", connectors: [] }, local("failed")).label, "启动失败");
  assert.equal(connectors.getTunnelHealth({ status: "healthy", connectors: [remote()] }, local("failed")).label, "在线");
});

test("the main button of a tunnel", () => {
  const action = (tunnel, connector, pending) =>
    connectors.describeAction(connectors.getTunnelHealth(tunnel, connector), pending);
  const idle = { status: "inactive", connectors: [] };
  assert.deepEqual([action(idle).action, action(idle).label], ["start", "启动"]);
  assert.equal(action({ status: "healthy", connectors: [remote()] }).label, "在本机启动");
  assert.equal(action(idle, local("connecting")).action, "stop");
  assert.equal(action(idle, local("restarting")).action, "stop");
  assert.equal(action(idle, local("failed")).action, "start");
  assert.equal(action(idle, local("connected"), "restart").label, "重启中");
});

test("problems say when the next attempt happens", () => {
  const now = Date.parse("2026-10-26T12:00:00Z");
  const waiting = (nextAt) => ({ problem: { message: "意外退出。" }, restart: { attempts: 3, nextAt } });
  assert.equal(connectors.describeProblem({ problem: null }), "");
  assert.equal(connectors.describeProblem({ problem: { message: "连不上。" }, restart: null }), "连不上。");
  assert.equal(connectors.describeProblem(waiting("2026-10-26T12:00:08Z"), now), "意外退出。8 秒后自动重试（第 3 次）。");
  assert.equal(connectors.describeProblem(waiting("2026-10-26T12:05:00Z"), now), "意外退出。约 5 分钟后自动重试（第 3 次）。");
  assert.equal(connectors.describeProblem(waiting("2026-10-26T11:59:59Z"), now), "意外退出。即将自动重试（第 3 次）。");
});

// -------------------------------------------------------------------- mappings

test("origin settings the editor does not know survive editing", () => {
  const mapping = {
    hostname: " a.example.com ",
    service: "https://10.0.0.2",
    originRequest: { httpHostHeader: "internal", noTLSVerify: true, access: { required: true } }
  };
  const edited = mappings.normalizeMapping(mapping);
  assert.equal(edited.hostname, "a.example.com");
  assert.deepEqual(edited.originRequest, {
    httpHostHeader: "internal",
    noTLSVerify: true,
    access: { required: true },
    disableChunkedEncoding: false,
    http2Origin: false
  });
  assert.deepEqual(mappings.listOtherSettings(mapping), ["httpHostHeader", "access"]);
  assert.notEqual(edited.originRequest, mapping.originRequest);
});

test("an untouched route list compares equal", () => {
  const saved = [{ hostname: "a.example.com", service: "http://x", path: "", originRequest: null }];
  const opened = saved.map(mappings.normalizeMapping);
  assert.equal(mappings.serializeMappings(opened), mappings.serializeMappings(saved));
  // Adding a row is not a change until something is typed into it.
  opened.push({ hostname: "", service: "http://", path: "", originRequest: {} });
  assert.equal(mappings.serializeMappings(opened), mappings.serializeMappings(saved));
  assert.equal(mappings.cleanMappings(opened).length, 1);
  opened[0].path = "/api";
  assert.notEqual(mappings.serializeMappings(opened), mappings.serializeMappings(saved));
});

test("route checks", () => {
  const check = (...rows) => mappings.checkMappings(rows.map(([hostname, service, path]) => ({ hostname, service, path })));
  const errors = (...rows) => check(...rows).map((item) => item.error || "");

  assert.deepEqual(errors(["a.example.com", "http://localhost:1"], ["", "http://"], ["*.example.com", "http_status:404"]), ["", "", ""]);
  assert.deepEqual(errors(["b.xn--fiqs8s", "tcp://localhost:22"], ["c.example.com", "hello_world"]), ["", ""]);
  assert.match(errors(["", "http://localhost:1"])[0], /公网域名/);
  assert.match(errors(["not a host", "http://localhost:1"])[0], /格式不正确/);
  assert.match(errors(["a.example.com", "https://"])[0], /本地服务地址/);
  assert.match(errors(["a.example.com", "localhost:8080"])[0], /协议/);
  assert.match(errors(["a.example.com", "http://x"], ["A.example.com", "http://y"])[1], /重复/);
});

test("a route hidden by an earlier one is pointed out", () => {
  const shadowedBy = (...rows) =>
    mappings
      .checkMappings(rows.map(([hostname, path]) => ({ hostname, path, service: "http://x" })))
      .map((item) => item.shadowedBy);
  assert.deepEqual(shadowedBy(["*.example.com"], ["a.example.com"]), [undefined, 0]);
  assert.deepEqual(shadowedBy(["a.example.com"], ["a.example.com", "/api"]), [undefined, 0]);
  assert.deepEqual(shadowedBy(["a.example.com", "/api"], ["a.example.com"]), [undefined, undefined]);
  assert.deepEqual(shadowedBy(["*.example.com"], ["example.com"]), [undefined, undefined]);
});

// --------------------------------------------------------------------- metrics

test("metrics of a current cloudflared", () => {
  const reading = metrics.parseMetrics(
    [
      "# HELP cloudflared_tunnel_ha_connections Number of active ha connections",
      "cloudflared_tunnel_ha_connections 4",
      "cloudflared_tunnel_concurrent_requests_per_tunnel 3",
      "cloudflared_tunnel_total_requests 1.5e+03",
      "cloudflared_tunnel_request_errors 2",
      'cloudflared_tunnel_response_by_code{status_code="404"} 10',
      'cloudflared_tunnel_response_by_code{status_code="200"} 1480',
      'cloudflared_tunnel_server_locations{connection_id="0",edge_location="sin02"} 0',
      'cloudflared_tunnel_server_locations{connection_id="0",edge_location="hkg01"} 1',
      'cloudflared_tunnel_server_locations{connection_id="1",edge_location="hkg01"} 1',
      "process_resident_memory_bytes 4.2e+07",
      'go_gc_duration_seconds{quantile="1"} NaN'
    ].join("\n"),
    1000
  );
  assert.equal(reading.at, 1000);
  // Requests in progress are not connections: the two used to be added up.
  assert.equal(reading.connections, 4);
  assert.equal(reading.inFlight, 3);
  assert.equal(reading.requests, 1500);
  assert.equal(reading.errors, 2);
  assert.equal(reading.memoryBytes, 4.2e7);
  assert.equal(reading.sentBytes, null);
  assert.deepEqual(reading.statusCodes, [{ code: "200", count: 1480 }, { code: "404", count: 10 }]);
  assert.deepEqual(reading.locations, ["hkg01"]);
});

test("metrics under the names of other cloudflared versions", () => {
  const reading = metrics.parseMetrics(
    [
      "cloudflared_tunnel_active_connections 2",
      'cloudflared_tunnel_requests{a="1"} 10',
      'cloudflared_tunnel_requests{a="2"} 5',
      "cloudflared_tunnel_total_bytes 2048",
      "cloudflared_tunnel_received_bytes 1024"
    ].join("\n")
  );
  assert.deepEqual(
    [reading.connections, reading.requests, reading.sentBytes, reading.receivedBytes, reading.errors],
    [2, 15, 2048, 1024, null]
  );
  assert.equal(metrics.parseMetrics("").requests, null);
});

test("request rates between readings", () => {
  const readings = [[0, 100], [5000, 110], [10000, 110], [15000, 3]].map(([at, requests]) => ({ at, requests }));
  // The last step is a restarted process, whose counters begin at zero.
  assert.deepEqual(metrics.computeRequestRates(readings).map((item) => item.value), [2, 0, 0]);
  assert.deepEqual(metrics.computeRequestRates([{ at: 0, requests: null }, { at: 5000, requests: null }]), []);
});

// ------------------------------------------------------------------------ logs

test("log lines are taken apart", () => {
  const now = new Date(2026, 9, 26, 12, 0, 0);
  const at = (...time) => new Date(2026, 9, ...time).toISOString();
  assert.deepEqual(logs.parseLogLine(`${at(26, 9, 5, 7)} ERR Failed to dial edge=1.2.3.4`, now), {
    time: "09:05:07",
    level: "ERR",
    text: "Failed to dial edge=1.2.3.4",
    fromPanel: false
  });
  assert.equal(logs.parseLogLine(`${at(25, 23, 59, 1)} WRN x`, now).time, "10-25 23:59:01");
  assert.deepEqual(logs.parseLogLine(`${at(26, 9, 0, 0)} INF [panel] 收到重启请求`, now), {
    time: "09:00:00",
    level: "INF",
    text: "收到重启请求",
    fromPanel: true
  });
  assert.deepEqual(logs.parseLogLine("  --metrics value", now), {
    time: "",
    level: "",
    text: "  --metrics value",
    fromPanel: false
  });
  const json = JSON.stringify({ level: "warn", time: at(26, 8, 0, 0), message: "slow", connIndex: 2 });
  assert.deepEqual(logs.parseLogLine(json, now), { time: "08:00:00", level: "WRN", text: "slow connIndex=2", fromPanel: false });
  assert.equal(logs.parseLogLine("{broken", now).text, "{broken");
});

test("log levels can be filtered", () => {
  const visible = (minimum) => ["DBG", "INF", "", "WRN", "ERR", "FTL"].filter((level) => logs.isAtLeast(level, minimum));
  assert.deepEqual(visible("WRN"), ["WRN", "ERR", "FTL"]);
  assert.deepEqual(visible("ERR"), ["ERR", "FTL"]);
  assert.equal(visible("DBG").length, 6);
});

test("the token link asks for exactly what the panel needs", () => {
  const link = credentials.tokenTemplateUrl("Büro & Labor");
  const url = new URL(link);
  assert.equal(url.origin + url.pathname, "https://dash.cloudflare.com/profile/api-tokens");
  assert.deepEqual(JSON.parse(url.searchParams.get("permissionGroupKeys")), [
    { key: "argotunnel", type: "edit" },
    { key: "dns", type: "edit" },
    { key: "zone", type: "read" }
  ]);
  assert.equal(url.searchParams.get("accountId"), "*");
  assert.equal(url.searchParams.get("zoneId"), "all");
  assert.equal(url.searchParams.get("name"), "Büro & Labor");
  assert.doesNotMatch(link, /[\s+"{}[\]]/, "Cloudflare documents percent encoding, not plus signs");
});

test("an account ID is only filled in when there is nothing to decide", () => {
  const [a, b] = [{ id: "a", name: "A" }, { id: "b", name: "B" }];
  assert.equal(credentials.matchAccount([], "a"), "unknown");
  assert.equal(credentials.matchAccount([a], ""), "single");
  assert.equal(credentials.matchAccount([a], "a"), "match");
  assert.equal(credentials.matchAccount([a], "b"), "conflict");
  assert.equal(credentials.matchAccount([a, b], ""), "choose");
  assert.equal(credentials.matchAccount([a, b], "b"), "match");
  assert.equal(credentials.matchAccount([a, b], "c"), "conflict");
});
