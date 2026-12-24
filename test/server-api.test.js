"use strict";

// End-to-end API tests: boots the real server against an in-memory mock of
// the Cloudflare API, with a throwaway config and a fake cloudflared binary.

const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const { startPanel } = require("./support/panel-server");

let panel;
let mock;
let Client;

before(async () => {
  // Reports a version but does not run: these tests start no connectors.
  panel = await startPanel({ binary: "#!/bin/sh\necho 'cloudflared version 2026.1.0 (built 2026-01-01)'\n" });
  ({ mock, Client } = panel);
});

after(() => panel?.close());

test("anonymous /api/auth/me does not leak the Cloudflare account or config", async () => {
  const res = await new Client().request("GET", "/api/auth/me");
  assert.equal(res.status, 200);
  assert.deepEqual(res.data, { authenticated: false });
});

test("tunnel list excludes soft-deleted tunnels and reports configured", async () => {
  const client = await new Client().login();
  const res = await client.request("GET", "/api/tunnels");
  assert.equal(res.status, 200);
  assert.equal(res.data.configured, true);
  const names = res.data.items.map((t) => t.name);
  assert.ok(names.includes("home-server"));
  assert.ok(!names.includes("removed-tunnel"));
  const listCall = mock.calls.find((c) => c.path.endsWith("/cfd_tunnel") && c.method === "GET");
  assert.match(listCall.search, /is_deleted=false/);
});

test("export is not shadowed by the /api/tunnels/:id route", async () => {
  const client = await new Client().login();
  const res = await client.request("GET", "/api/tunnels/export");
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.match(res.headers.get("content-disposition") || "", /attachment; filename="cloudflare-tunnels-/);
  assert.ok(Array.isArray(res.data.tunnels));
  assert.ok(res.data.tunnels.every((t) => t.configuration && Array.isArray(t.configuration.mappings)));
});

test("batch actions report success/failed counts alongside per-tunnel results", async () => {
  const client = await new Client().login();
  const res = await client.request("POST", "/api/tunnels/batch", {
    action: "stop",
    tunnelIds: ["33333333-3333-4333-8333-333333333333", "external:123"]
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.success, 1);
  assert.equal(res.data.failed, 1);
  assert.equal(res.data.results.length, 2);
});

test("import normalizes mappings and matches existing tunnels by name", async () => {
  const client = await new Client().login();
  const before = mock.state.tunnels.length;
  const res = await client.request("POST", "/api/tunnels/import", {
    tunnels: [{
      id: "not-an-existing-id",
      name: "staging-api",
      configuration: {
        mappings: [
          { hostname: "api.example.com", service: "http://localhost:9000", path: "", originRequest: null },
          { hostname: "", service: "http://localhost:1" }
        ]
      }
    }]
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.updated, 1);
  assert.equal(res.data.created, 0);
  assert.equal(res.data.skippedRoutes, 1);
  assert.equal(mock.state.tunnels.length, before);
  const staging = mock.state.tunnels.find((t) => t.name === "staging-api");
  assert.deepEqual(staging.ingress, [{ hostname: "api.example.com", service: "http://localhost:9000" }]);
});

test("API errors are JSON, including unknown routes and malformed bodies", async () => {
  const client = await new Client().login();
  const missing = await client.request("GET", "/api/does-not-exist");
  assert.equal(missing.status, 404);
  assert.equal(typeof missing.data.message, "string");

  const malformed = await client.request("POST", "/api/tunnels/batch", "{not json");
  assert.equal(malformed.status, 400);
  assert.equal(typeof malformed.data.message, "string");
});

test("same-origin check accepts an HTTPS proxy origin for the same host", async () => {
  const client = await new Client().login();
  const host = new URL(panel.baseUrl).host;
  const res = await client.request(
    "POST",
    "/api/tunnels/33333333-3333-4333-8333-333333333333/origin-test",
    { service: "tcp://localhost:1" },
    { Origin: `https://${host}` }
  );
  assert.equal(res.status, 200, JSON.stringify(res.data));

  const crossSite = await client.request(
    "POST",
    "/api/tunnels/33333333-3333-4333-8333-333333333333/origin-test",
    { service: "tcp://localhost:1" },
    { Origin: "https://evil.example" }
  );
  assert.equal(crossSite.status, 403);
});

test("password change signs the session out so the client must not call /logout", async () => {
  const client = await new Client().login();
  const res = await client.request("POST", "/api/auth/password", {
    currentPassword: "ChangeMe123!",
    newPassword: "ChangeMe123!"
  });
  assert.equal(res.status, 200);
  const me = await client.request("GET", "/api/auth/me");
  assert.equal(me.data.authenticated, false);
});
