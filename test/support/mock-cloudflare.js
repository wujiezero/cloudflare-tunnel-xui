"use strict";

// Minimal in-memory stand-in for the Cloudflare v4 API endpoints the panel
// uses. Point the server at it with CLOUDFLARE_API_BASE_URL. Used by the
// integration tests and handy for UI work without a real account:
//   node test/support/mock-cloudflare.js 8799 [host]
// fake-cloudflared.js reports its edge connections to /__connectors, so tunnel
// status and connection counts follow the processes the panel really runs.

const http = require("node:http");
const crypto = require("node:crypto");

function createState() {
  const accounts = [{ id: "acc123", name: "Example Account" }];
  const zones = [{ id: "z1".padEnd(32, "0"), name: "example.com", status: "active", account: accounts[0] }];
  const tunnels = [
    {
      id: "11111111-1111-4111-8111-111111111111",
      name: "home-server",
      status: "healthy",
      created_at: "2026-03-02T08:00:00Z",
      deleted_at: null,
      connections: [{ id: "c1" }, { id: "c2" }],
      ingress: [
        { hostname: "nas.example.com", service: "http://192.168.1.10:5000" },
        { hostname: "photos.example.com", service: "https://192.168.1.10:2342", originRequest: { noTLSVerify: true } },
        { hostname: "git.example.com", service: "http://localhost:3000", path: "/api/*" }
      ]
    },
    {
      id: "22222222-2222-4222-8222-222222222222",
      name: "office-vpn",
      status: "degraded",
      created_at: "2026-05-11T10:00:00Z",
      deleted_at: null,
      connections: [{ id: "c3" }],
      ingress: [{ hostname: "vpn.example.com", service: "tcp://localhost:1194" }]
    },
    {
      id: "33333333-3333-4333-8333-333333333333",
      name: "staging-api",
      status: "inactive",
      created_at: "2026-07-20T12:00:00Z",
      deleted_at: null,
      connections: [],
      ingress: []
    },
    {
      id: "44444444-4444-4444-8444-444444444444",
      name: "removed-tunnel",
      status: "inactive",
      created_at: "2026-01-01T00:00:00Z",
      deleted_at: "2026-02-01T00:00:00Z",
      connections: [],
      ingress: []
    }
  ];
  const dnsRecords = [
    { id: "r1", type: "CNAME", name: "nas.example.com", content: `${tunnels[0].id}.cfargotunnel.com`, proxied: true, zoneId: zones[0].id }
  ];
  // Tests may set `intercept({ method, path, body, token })` to return the status of a
  // failure to answer with instead of handling the request.
  return { accounts, zones, tunnels, dnsRecords, intercept: null };
}

function toApiTunnel(t) {
  return {
    id: t.id,
    name: t.name,
    status: t.status,
    created_at: t.created_at,
    deleted_at: t.deleted_at,
    connections: t.connections,
    remote_config: true
  };
}

function createMockCloudflare() {
  const state = createState();
  const calls = [];

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://mock");
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      const json = body ? JSON.parse(body) : null;
      const token = req.headers.authorization?.replace("Bearer ", "");
      const call = { method: req.method, path: url.pathname, search: url.search, body: json, token };
      calls.push(call);
      const send = (status, result, extra = {}) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ success: status < 400, errors: [], messages: [], result, ...extra }));
      };
      const parts = url.pathname.split("/").filter(Boolean);

      const failure = state.intercept?.(call);
      if (failure) {
        return send(failure, null, { success: false, errors: [{ code: 10000, message: `mock failure ${failure}` }] });
      }

      if (parts[0] === "__connectors") {
        const tunnel = state.tunnels.find((t) => t.id === parts[1]);
        if (!tunnel) return send(404, null);
        tunnel.connections = tunnel.connections.filter((c) => c.client_id !== parts[2]);
        if (req.method === "PUT") {
          for (let index = 0; index < 4; index += 1) {
            tunnel.connections.push({
              id: crypto.randomUUID(), client_id: parts[2], client_version: "2026.3.0",
              colo_name: `lax0${index}`, is_pending_reconnect: false,
              origin_ip: "203.0.113.10", opened_at: new Date().toISOString()
            });
          }
        }
        tunnel.status = tunnel.connections.length ? "healthy" : "down";
        return send(200, toApiTunnel(tunnel));
      }

      if (url.pathname === "/user/tokens/verify") return send(200, { id: "tok", status: "active" });
      if (parts[0] === "user" && parts[1] === "tokens") {
        return send(200, { policies: [{ permission_groups: [
          { name: "Cloudflare Tunnel Read" }, { name: "Cloudflare Tunnel Write" },
          { name: "Zone Read" }, { name: "DNS Read" }, { name: "DNS Write" }
        ] }] });
      }

      if (url.pathname === "/accounts") return send(200, state.accounts);
      if (parts[0] === "accounts" && parts[2] === "cfd_tunnel") {
        const id = parts[3];
        const tunnel = state.tunnels.find((t) => t.id === id);
        if (!id && req.method === "GET") {
          let items = state.tunnels;
          if (url.searchParams.get("is_deleted") === "false") items = items.filter((t) => !t.deleted_at);
          return send(200, items.map(toApiTunnel), { result_info: { page: 1, total_pages: 1 } });
        }
        if (!id && req.method === "POST") {
          const created = {
            id: crypto.randomUUID(), name: json.name, status: "inactive",
            created_at: new Date().toISOString(), deleted_at: null, connections: [], ingress: []
          };
          state.tunnels.push(created);
          return send(200, toApiTunnel(created));
        }
        if (!tunnel) return send(404, null, { success: false, errors: [{ code: 1003, message: "Tunnel not found" }] });
        if (parts[4] === "token") return send(200, `token-${tunnel.id}`);
        if (parts[4] === "configurations") {
          if (req.method === "PUT") {
            tunnel.ingress = json.config.ingress.slice(0, -1);
            tunnel.catchAll = json.config.ingress.at(-1);
          }
          return send(200, {
            version: 2,
            config: { ingress: [...tunnel.ingress, tunnel.catchAll || { service: "http_status:404" }] }
          });
        }
        if (req.method === "PATCH") {
          tunnel.name = json.name || tunnel.name;
          return send(200, toApiTunnel(tunnel));
        }
        if (req.method === "DELETE") {
          tunnel.deleted_at = new Date().toISOString();
          return send(200, toApiTunnel(tunnel));
        }
        return send(200, toApiTunnel(tunnel));
      }

      if (parts[0] === "zones" && !parts[1]) {
        const accountId = url.searchParams.get("account.id");
        const zones = state.zones.filter((zone) => !accountId || zone.account.id === accountId);
        return send(200, zones, { result_info: { page: 1, total_pages: 1 } });
      }
      if (parts[0] === "zones" && parts[2] === "dns_records") {
        if (req.method === "GET" && !parts[3]) {
          const name = url.searchParams.get("name");
          return send(200, state.dnsRecords.filter((r) => !name || r.name === name));
        }
        if (req.method === "POST") {
          if (state.dnsRecords.some((r) => r.name === json.name)) {
            return send(400, null, {
              success: false,
              errors: [{ code: 81053, message: "An A, AAAA, or CNAME record with that host already exists." }]
            });
          }
          const record = { id: crypto.randomUUID(), ...json, zoneId: parts[1] };
          state.dnsRecords.push(record);
          return send(200, record);
        }
        if (req.method === "PUT" || req.method === "PATCH") {
          const record = state.dnsRecords.find((r) => r.id === parts[3]);
          if (!record) return send(404, null, { success: false, errors: [{ message: "Record not found" }] });
          Object.assign(record, json);
          return send(200, record);
        }
        return send(404, null, { success: false, errors: [{ message: "Record not found" }] });
      }

      return send(404, null, { success: false, errors: [{ message: `mock: no route for ${req.method} ${url.pathname}` }] });
    });
  });

  return { server, state, calls };
}

module.exports = { createMockCloudflare };

if (require.main === module) {
  const port = Number(process.argv[2] || 8799);
  const host = process.argv[3] || "127.0.0.1";
  createMockCloudflare().server.listen(port, host, () => {
    console.log(`Mock Cloudflare API on http://${host}:${port}`);
  });
}
