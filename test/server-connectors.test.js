"use strict";

// End-to-end: the real server starting, stopping and upgrading (fake) cloudflared
// processes, and what it does when Cloudflare answers with errors.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { describe, test, before, after, beforeEach } = require("node:test");
const { fakeCloudflared, startPanel } = require("./support/panel-server");
const { createReleaseServer } = require("./support/release-server");

const HOME = "11111111-1111-4111-8111-111111111111";
const OFFICE = "22222222-2222-4222-8222-222222222222";
const STAGING = "33333333-3333-4333-8333-333333333333";

async function until(check, what, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    assert.ok(Date.now() < deadline, `timed out waiting for ${what}`);
    await new Promise((resolve) => { setTimeout(resolve, 50); });
  }
}

describe("connectors", () => {
  let panel;
  let client;
  let releases;
  const tunnel = (id) => panel.mock.state.tunnels.find((item) => item.id === id);
  const statusOf = async (id) => {
    const { data } = await client.request("GET", "/api/cloudflared/status");
    return data.processes.find((item) => item.tunnelId === id);
  };

  before(async () => {
    releases = await createReleaseServer({
      version: "2026.12.2",
      binary: fakeCloudflared({ FAKE_CFD_VERSION: "2026.12.2" })
    });
    panel = await startPanel({
      binary: fakeCloudflared({ FAKE_CFD_BIND_DELAY_MS: 500 }),
      cloudflared: { autoStart: true },
      env: { CLOUDFLARED_PACKAGES_URL: releases.sources.packagesUrl, CLOUDFLARED_GITHUB_URL: releases.sources.githubUrl }
    });
    for (const id of [HOME, OFFICE]) tunnel(id).connections = [];
    client = await new panel.Client().login();
  });

  after(async () => {
    await panel?.close();
    await releases?.close();
  });

  test("starting a second tunnel while the first is still coming up works", async () => {
    const first = client.request("POST", `/api/tunnels/${HOME}/start`, {});
    await new Promise((resolve) => { setTimeout(resolve, 200); });
    const second = client.request("POST", `/api/tunnels/${OFFICE}/start`, {});
    const results = await Promise.all([first, second]);
    assert.deepEqual(results.map((res) => [res.status, res.data.state]), Array(2).fill([200, "connected"]));
    assert.notEqual(results[0].data.metricsPort, results[1].data.metricsPort);

    const { data } = await client.request("GET", "/api/tunnels");
    const home = data.items.find((item) => item.id === HOME);
    assert.equal(home.connections, 4);
    assert.deepEqual(home.connectors.map((item) => [item.connections, item.own]), [[4, true]]);
  });

  test("a running tunnel cannot be deleted", async () => {
    const res = await client.request("DELETE", `/api/tunnels/${HOME}`);
    assert.equal(res.status, 409);
    assert.equal(tunnel(HOME).deleted_at, null);
  });

  test("saved routes reach the local copy of a running tunnel", async () => {
    await client.request("PUT", `/api/tunnels/${OFFICE}/configuration`, {
      mappings: [{ hostname: "new.example.com", service: "http://localhost:1" }]
    });
    await until(async () => (await statusOf(OFFICE)).hostnames.includes("new.example.com"), "the new hostname");
  });

  test("our own connector, still listed by Cloudflare after a stop, does not block the next start", async () => {
    const { connectorId } = await until(async () => {
      const status = await statusOf(HOME);
      return status.connectorId && status;
    }, "the connector ID");
    assert.equal((await client.request("POST", `/api/tunnels/${HOME}/stop`, {})).data.state, "stopped");

    tunnel(HOME).connections = [{ id: "stale", client_id: connectorId }];
    assert.equal((await client.request("POST", `/api/tunnels/${HOME}/start`, {})).status, 200);
    tunnel(HOME).connections = tunnel(HOME).connections.filter((item) => item.id !== "stale");
  });

  test("a tunnel that runs elsewhere asks first, and then adds a connector", async () => {
    tunnel(STAGING).connections = [{ id: "x", client_id: "remote-connector", origin_ip: "198.51.100.7" }];
    const asked = await client.request("POST", `/api/tunnels/${STAGING}/start`, {});
    assert.equal(asked.status, 409);
    assert.equal(asked.data.code, "running-elsewhere");
    assert.match(asked.data.message, /198\.51\.100\.7/);
    assert.match(asked.data.message, /不会断开/);

    const batch = { action: "start", tunnelIds: [STAGING, HOME] };
    const refused = await client.request("POST", "/api/tunnels/batch", batch);
    assert.deepEqual([refused.data.success, refused.data.failed], [1, 1]); // HOME already runs: fine
    const forced = await client.request("POST", "/api/tunnels/batch", { ...batch, force: true });
    assert.deepEqual([forced.data.success, forced.data.failed], [2, 0]);
    assert.ok(tunnel(STAGING).connections.some((item) => item.client_id === "remote-connector"));
  });

  test("tunnels come back when the panel is restarted, even while Cloudflare's API is down", async () => {
    await panel.shutDown();
    assert.deepEqual(tunnel(HOME).connections, []); // stopped gracefully, not killed
    panel.mock.state.intercept = ({ path: apiPath }) => apiPath.startsWith("/accounts/") && 503;
    await panel.boot();
    client = await new panel.Client().login();
    for (const id of [HOME, OFFICE, STAGING]) {
      await until(async () => (await statusOf(id))?.state === "connected", `${id} to come back`);
    }
    panel.mock.state.intercept = null;
  });

  test("cloudflared can be upgraded from the page while tunnels keep running", async () => {
    const release = await client.request("GET", "/api/cloudflared/release");
    assert.equal(release.data.version, "2026.3.0");
    assert.equal(release.data.latestVersion, "2026.12.2");
    assert.equal(release.data.updateAvailable, true);

    assert.equal((await client.request("POST", "/api/cloudflared/upgrade", {})).status, 202);
    const { upgrade } = await until(async () => {
      const { data } = await client.request("GET", "/api/cloudflared/status");
      assert.deepEqual(data.processes.filter((item) => !item.running), [], "no tunnel goes down in between");
      return !data.upgrade.active && data;
    }, "the upgrade", 30000);
    assert.equal(upgrade.step, "done", upgrade.message);
    assert.deepEqual(upgrade.connectors, { total: 3, done: 3 });
    assert.equal((await statusOf(HOME)).version, "2026.12.2");
  });

  test("stopping works without Cloudflare credentials or API", async () => {
    panel.mock.state.intercept = () => 503;
    const res = await client.request("POST", "/api/tunnels/batch", { action: "stop", tunnelIds: [HOME, OFFICE, STAGING] });
    panel.mock.state.intercept = null;
    assert.equal(res.data.success, 3);
    assert.deepEqual(fs.readdirSync(path.join(panel.dir, ".cloudflared")), []);
  });
});

describe("Cloudflare errors and configuration", () => {
  let panel;
  let client;
  const configPath = `/api/tunnels/${HOME}/configuration`;
  const home = () => panel.mock.state.tunnels.find((item) => item.id === HOME);

  before(async () => {
    panel = await startPanel({ binary: fakeCloudflared({ FAKE_CFD_FAIL: "Provided Tunnel token is not valid." }) });
    client = await new panel.Client().login();
  });
  after(() => panel?.close());
  beforeEach(() => { panel.mock.state.intercept = null; });

  test("a rejected Cloudflare token does not look like an expired panel session", async () => {
    panel.mock.state.intercept = () => 401;
    const res = await client.request("GET", "/api/tunnels");
    assert.equal(res.status, 502);
    assert.equal(res.data.code, "cf_auth");
  });

  test("a failed start explains itself", async () => {
    const res = await client.request("POST", `/api/tunnels/${STAGING}/start`, {});
    assert.equal(res.status, 500);
    assert.match(res.data.message, /凭证/);
    assert.match(res.data.details.logs.join("\n"), /token is not valid/);
  });

  test("routes that cannot be read are never presented as an empty list", async () => {
    panel.mock.state.intercept = ({ path: apiPath }) => apiPath.includes(HOME) && apiPath.endsWith("/configurations") && 500;
    const list = await client.request("GET", "/api/tunnels");
    assert.equal(list.status, 200);
    assert.match(list.data.items.find((item) => item.id === HOME).configuration.error, /mock failure/);
    assert.equal((await client.request("GET", `/api/tunnels/${HOME}`)).status, 500);
    assert.equal((await client.request("GET", "/api/tunnels/export")).status, 500);
  });

  test("saving routes keeps everything the editor does not show", async () => {
    const hidden = { path: "^/healthz$", service: "http://localhost:9999" };
    home().ingress = [
      { hostname: "a.example.com", service: "http://localhost:1", originRequest: { connectTimeout: 10, noTLSVerify: true } },
      hidden,
      { hostname: "b.example.com", service: "http://localhost:2" }
    ];
    home().catchAll = { service: "http://localhost:8000" };

    const { data } = await client.request("GET", `/api/tunnels/${HOME}`);
    const [first, second] = data.configuration.mappings;
    first.originRequest.noTLSVerify = false;
    const saved = await client.request("PUT", configPath, { mappings: [first, second] });
    assert.equal(saved.status, 200);
    assert.deepEqual(home().ingress, [
      { hostname: "a.example.com", service: "http://localhost:1", originRequest: { connectTimeout: 10 } },
      hidden,
      { hostname: "b.example.com", service: "http://localhost:2" }
    ]);
    assert.deepEqual(home().catchAll, { service: "http://localhost:8000" });
    assert.equal((await client.request("PUT", configPath, {})).status, 400, "no routes given is not an empty list");
  });

  test("an export brings back routes and catch-all rule of a tunnel that is gone", async () => {
    home().ingress = [{ hostname: "a.example.com", service: "http://localhost:1" }];
    home().catchAll = { service: "http://localhost:8000" };
    const { data: backup } = await client.request("GET", "/api/tunnels/export");
    const tunnels = backup.tunnels.filter((item) => item.id === HOME).map((item) => ({ ...item, id: "gone", name: "restored" }));

    const { data } = await client.request("POST", "/api/tunnels/import", { tunnels });
    assert.deepEqual([data.created, data.errors], [1, []]);
    const restored = panel.mock.state.tunnels.find((item) => item.name === "restored");
    assert.deepEqual(restored.ingress, home().ingress);
    assert.deepEqual(restored.catchAll, { service: "http://localhost:8000" });
  });

  test("two routes on one hostname share a DNS record", async () => {
    const res = await client.request("PUT", configPath, {
      mappings: [
        { hostname: "split.example.com", path: "/api", service: "http://localhost:1" },
        { hostname: "split.example.com", service: "http://localhost:2" }
      ]
    });
    assert.deepEqual(res.data.dnsSync.items.map((item) => [item.hostname, item.status]), [["split.example.com", "published"]]);
    assert.equal(res.data.dnsSync.summary.total, 1);
    assert.equal(panel.mock.state.dnsRecords.filter((item) => item.name === "split.example.com").length, 1);
  });

  test("a DNS problem is reported next to the saved routes, per hostname", async () => {
    const mappings = [
      { hostname: "ok.example.com", service: "http://localhost:1" },
      { hostname: "bad.example.com", service: "http://localhost:2" }
    ];
    panel.mock.state.intercept = ({ search }) => search.includes("bad.example.com") && 403;
    const partial = await client.request("PUT", configPath, { mappings });
    assert.equal(partial.status, 200);
    assert.deepEqual(partial.data.dnsSync.items.map((item) => item.status), ["published", "check_failed"]);

    panel.mock.state.intercept = ({ path: apiPath }) => apiPath.startsWith("/zones") && 403;
    const none = await client.request("PUT", configPath, { mappings: mappings.slice(0, 1) });
    assert.equal(none.status, 200);
    assert.match(none.data.dnsSync.error, /DNS/);
    assert.deepEqual(home().ingress.map((rule) => rule.hostname).filter(Boolean), ["ok.example.com"]);
  });

  test("creating a tunnel is never repeated, reading is", async () => {
    const count = (method) => panel.mock.calls.filter((call) => call.method === method && call.path.endsWith("/cfd_tunnel")).length;
    const before = { POST: count("POST"), GET: count("GET") };
    let failures = 0;
    panel.mock.state.intercept = () => (failures++ ? undefined : 502);
    assert.equal((await client.request("POST", "/api/tunnels", { name: "once" })).status, 502);
    assert.equal(count("POST"), before.POST + 1);

    failures = 0;
    assert.equal((await client.request("GET", "/api/tunnels")).status, 200);
    assert.equal(count("GET"), before.GET + 2);

    await client.request("POST", "/api/tunnels", { name: "managed-at-cloudflare" });
    assert.equal(panel.mock.calls.findLast((call) => call.method === "POST").body.config_src, "cloudflare");
  });

  test("importing an incomplete entry changes nothing", async () => {
    const before = structuredClone(home().ingress);
    const res = await client.request("POST", "/api/tunnels/import", { tunnels: [{ id: HOME, name: "home-server" }] });
    assert.equal(res.data.updated, 0);
    assert.equal(res.data.errors.length, 1);
    assert.deepEqual(home().ingress, before);
  });

  test("the token test reports what works, not which permission names it finds", async () => {
    const check = () => client.request("POST", "/api/settings/cloudflare/test", {});
    const complete = (await check()).data;
    assert.equal(complete.valid, true);
    assert.deepEqual(complete.issues, []);
    assert.ok(complete.granted.includes("DNS Write"));

    // A token need not be allowed to look itself up.
    panel.mock.state.intercept = ({ path: apiPath }) => apiPath.startsWith("/user") && 403;
    const minimal = (await check()).data;
    assert.equal(minimal.valid, true);
    assert.deepEqual([minimal.granted, minimal.issues], [[], []]);

    panel.mock.state.intercept = ({ path: apiPath }) => apiPath.startsWith("/zones") && 403;
    const partial = (await check()).data;
    assert.equal(partial.valid, false);
    assert.deepEqual(partial.ready, { tunnelManagement: true, dnsPublish: false });
    assert.equal(partial.issues.length, 1);

    // An outage must not look like a bad token.
    panel.mock.state.intercept = () => 503;
    const outage = await check();
    assert.equal(outage.status, 503);
    assert.match(outage.data.message, /不可用/);
  });

  test("a pasted token is enough to find its account", async () => {
    const { state, calls } = panel.mock;
    const saved = structuredClone({ zones: state.zones, accounts: state.accounts });
    const apiToken = "pasted-token-that-is-not-saved-yet";
    const find = async () => (await client.request("POST", "/api/settings/cloudflare/accounts", { apiToken })).data;
    const [mine] = saved.accounts;
    const other = { id: "acc456", name: "Second Account" };

    // Several domains, one account. Being allowed to list domains is enough.
    state.zones.push({ ...state.zones[0], id: "z2", name: "example.org" });
    state.intercept = ({ path: apiPath }) => apiPath === "/accounts" && 403;
    assert.deepEqual(await find(), { accounts: [mine], issue: null });
    const lookup = calls.findLast((call) => call.path === "/zones");
    assert.equal(lookup.token, apiToken);
    assert.ok(!lookup.search.includes("account.id"));

    state.zones.push({ ...state.zones[0], id: "z3", name: "example.net", account: other });
    assert.deepEqual((await find()).accounts, [mine, other]);

    // No domain yet: the account list helps, if the token may read it.
    state.zones = [];
    const nothing = await find();
    assert.deepEqual(nothing.accounts, []);
    assert.match(nothing.issue, /看不到任何域名/);
    state.intercept = null;
    assert.deepEqual(await find(), { accounts: [mine], issue: null });
    state.accounts = [];
    assert.match((await find()).issue, /手动填写/);

    state.intercept = () => 401;
    const refused = await client.request("POST", "/api/settings/cloudflare/accounts", { apiToken });
    assert.equal(refused.status, 200, "401 would sign the user out of the panel");
    assert.deepEqual(refused.data.accounts, []);
    assert.match(refused.data.issue, /没有接受这个 Token/);

    // An outage says nothing about the token.
    state.intercept = () => 503;
    const outage = await client.request("POST", "/api/settings/cloudflare/accounts", { apiToken });
    assert.equal(outage.status, 503);
    assert.match(outage.data.message, /不可用/);

    state.intercept = null;
    Object.assign(state, saved);
    assert.equal((await client.request("POST", "/api/settings/cloudflare/accounts", {})).status, 400);
    const stranger = new panel.Client();
    await stranger.request("GET", "/api/auth/me");
    assert.equal((await stranger.request("POST", "/api/settings/cloudflare/accounts", { apiToken })).status, 401);
    assert.ok(!panel.output.includes(apiToken), "tokens stay out of the log");
  });

  test("health checks leave no session behind", async () => {
    const res = await new panel.Client().request("GET", "/api/health");
    assert.equal(res.data.status, "ok");
    assert.equal(res.data.cloudflared.binaryReady, true);
    assert.equal(res.headers.get("set-cookie"), null);
  });

  test("a new password signs out every other session", async () => {
    const other = await new panel.Client().login();
    const res = await client.request("POST", "/api/auth/password", {
      currentPassword: "ChangeMe123!",
      newPassword: "ChangeMe123!"
    });
    assert.equal(res.status, 200);
    assert.equal((await other.request("GET", "/api/auth/me")).data.authenticated, false);
  });
});
