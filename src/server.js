"use strict";

const express = require("express");
const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const path = require("node:path");
const session = require("express-session");
const crypto = require("node:crypto");
const {
  ensureConfig,
  getCloudflareCredentials,
  getPublicConfig,
  readConfig,
  updateAuthPassword,
  updateCloudflareCredentials,
} = require("./config-store");
const { verifyPassword } = require("./crypto-utils");
const {
  createTunnel,
  deleteTunnel,
  ensureTunnelDnsRecords,
  findTokenAccounts,
  getTunnel,
  getTunnelPublishStatus,
  getTunnelConfiguration,
  getTunnelToken,
  listTunnels,
  testCloudflareCredentials,
  updateTunnel,
  updateTunnelConfiguration
} = require("./cloudflare-service");
const { CloudflaredManager } = require("./cloudflared-manager");
const { checkOrigin } = require("./origin-check");

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_BLOCK_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 5;
const LOGIN_ATTEMPTS = new Map();
const SESSION_MS = 8 * 60 * 60 * 1000;
const ANONYMOUS_SESSION_MS = 60 * 60 * 1000;
const SHUTDOWN_LIMIT_MS = 12 * 1000;

function createCsrfToken() {
  return crypto.randomBytes(24).toString("hex");
}

function getClientAddress(req) {
  return String(req.ip || req.socket?.remoteAddress || "unknown");
}

function pruneLoginAttempts(now = Date.now()) {
  for (const [key, entry] of LOGIN_ATTEMPTS.entries()) {
    const stale =
      entry.blockedUntil <= now &&
      (!entry.lastFailureAt || now - entry.lastFailureAt > LOGIN_WINDOW_MS);
    if (stale) {
      LOGIN_ATTEMPTS.delete(key);
    }
  }
}

function getLoginAttemptEntry(req) {
  pruneLoginAttempts();
  const key = getClientAddress(req);
  const existing = LOGIN_ATTEMPTS.get(key);
  if (existing) {
    return existing;
  }

  const created = {
    key,
    count: 0,
    blockedUntil: 0,
    lastFailureAt: 0
  };
  LOGIN_ATTEMPTS.set(key, created);
  return created;
}

function getLoginThrottleState(req) {
  const now = Date.now();
  const entry = getLoginAttemptEntry(req);

  if (entry.blockedUntil > now) {
    return {
      blocked: true,
      retryAfterMs: entry.blockedUntil - now
    };
  }

  if (entry.lastFailureAt && now - entry.lastFailureAt > LOGIN_WINDOW_MS) {
    entry.count = 0;
    entry.lastFailureAt = 0;
    entry.blockedUntil = 0;
  }

  return {
    blocked: false,
    retryAfterMs: 0
  };
}

function recordFailedLogin(req) {
  const now = Date.now();
  const entry = getLoginAttemptEntry(req);

  if (entry.lastFailureAt && now - entry.lastFailureAt > LOGIN_WINDOW_MS) {
    entry.count = 0;
  }

  entry.count += 1;
  entry.lastFailureAt = now;

  if (entry.count >= MAX_LOGIN_ATTEMPTS) {
    entry.blockedUntil = now + LOGIN_BLOCK_MS;
  }
}

function clearFailedLogin(req) {
  LOGIN_ATTEMPTS.delete(getClientAddress(req));
}

function regenerateSession(req) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(req.session);
    });
  });
}

function getUrlHost(value) {
  try {
    return new URL(value).host.toLowerCase();
  } catch (_error) {
    return "";
  }
}

function isSameOriginRequest(req) {
  // Compare hosts only: when the panel sits behind an HTTPS reverse proxy (for
  // example a Cloudflare Tunnel) without TRUST_PROXY, req.protocol is "http"
  // while the browser Origin is "https", which used to reject every mutation.
  // The per-session CSRF token is still required for all mutating requests.
  const expectedHost = String(req.get("host") || "").toLowerCase();
  const origin = String(req.get("origin") || "").trim();
  const referer = String(req.get("referer") || "").trim();

  if (origin && origin !== "null") {
    return getUrlHost(origin) === expectedHost;
  }

  if (referer) {
    return getUrlHost(referer) === expectedHost;
  }

  return true;
}

async function mapWithConcurrency(items, limit, iteratee) {
  const results = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await iteratee(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

function createHttpError(status, message, extras = {}) {
  return Object.assign(new Error(message), { status, ...extras });
}

// Switches in the route editor; off is cloudflared's default, so it is not stored.
const EDITOR_SWITCHES = ["noTLSVerify", "disableChunkedEncoding", "http2Origin"];

function normalizeMappingInput(mapping) {
  const { originRequest: input } = mapping || {};
  // Settings the editor does not know (timeouts, Access, host header...) pass through untouched.
  const originRequest = input && typeof input === "object" && !Array.isArray(input) ? { ...input } : {};
  for (const name of EDITOR_SWITCHES) {
    if (originRequest[name]) {
      originRequest[name] = true;
    } else {
      delete originRequest[name];
    }
  }
  return {
    hostname: String(mapping?.hostname || "").trim(),
    service: String(mapping?.service || "").trim(),
    path: String(mapping?.path || "").trim(),
    originRequest
  };
}

function normalizeMappings(mappings) {
  return mappings.map(normalizeMappingInput).filter((mapping) => mapping.hostname && mapping.service);
}

async function bootstrap() {
  const config = await ensureConfig();
  const host = process.env.HOST || config.server.host;
  const port = Number(process.env.PORT || config.server.port);
  const distRoot = path.resolve(process.cwd(), "dist");
  const entryPage = path.join(distRoot, "index.html");
  const app = express();
  const manager = new CloudflaredManager(
    { readConfig },
    { loadStartOptions: async (tunnelId) => (await loadTunnel(tunnelId)).startOptions }
  );

  if (process.env.TRUST_PROXY) {
    const parsed = Number(process.env.TRUST_PROXY);
    app.set("trust proxy", Number.isFinite(parsed) ? parsed : process.env.TRUST_PROXY);
  }

  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self' data:; manifest-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
    );
    next();
  });

  // File names carry a content hash. A missing one must be a 404: the page served
  // for unknown paths below is not a script.
  app.use(
    "/assets",
    express.static(path.join(distRoot, "assets"), { immutable: true, maxAge: "1y" }),
    (_req, res) => res.status(404).end()
  );
  app.use(express.static(distRoot));

  // Answers without a session or a child process, so it can be polled freely.
  app.get("/api/health", (_req, res) => {
    const { managed, running } = manager.countConnectors();
    res.setHeader("Cache-Control", "no-store");
    res.json({
      status: "ok",
      uptime: process.uptime(),
      cloudflared: {
        binaryReady: manager.binary.state === "ready",
        version: manager.binary.versionText,
        managedProcesses: managed,
        runningProcesses: running
      }
    });
  });

  // MemoryStore drops expired sessions only when it reads them, and every caller
  // without a cookie gets one (for the CSRF token). all() reads each of them.
  const sessionStore = new session.MemoryStore();
  setInterval(() => sessionStore.all(() => null), 15 * 60 * 1000).unref();

  app.use(express.json({ limit: "1mb" }));
  app.use(
    session({
      store: sessionStore,
      name: "cf_tunnel_xui.sid",
      secret: config.auth.sessionSecret,
      resave: false,
      rolling: true,
      saveUninitialized: false,
      unset: "destroy",
      cookie: {
        httpOnly: true,
        sameSite: "strict",
        secure: "auto",
        maxAge: SESSION_MS
      }
    })
  );

  app.use("/api", (req, res, next) => {
    if (!req.session.csrfToken) {
      req.session.csrfToken = createCsrfToken();
      req.session.cookie.maxAge = ANONYMOUS_SESSION_MS; // signing in starts a new session
    }

    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-CSRF-Token", req.session.csrfToken);

    if (!MUTATING_METHODS.has(req.method)) {
      return next();
    }

    if (!isSameOriginRequest(req)) {
      return res.status(403).json({ message: "请求来源校验失败。" });
    }

    const csrfToken = String(req.get("x-csrf-token") || "").trim();
    if (!csrfToken || csrfToken !== req.session.csrfToken) {
      return res.status(403).json({ code: "csrf", message: "CSRF 校验失败，请刷新页面后重试。" });
    }

    return next();
  });

  function requireAuth(req, res, next) {
    if (req.session?.isAuthenticated) {
      return next();
    }

    return res.status(401).json({ message: "请先登录。" });
  }

  async function resolveCredentials(req) {
    const saved = await getCloudflareCredentials();
    return {
      accountId: req.body?.accountId || saved.accountId,
      apiToken: req.body?.apiToken || saved.apiToken
    };
  }

  function hasCloudflareCredentials(credentials) {
    return Boolean(credentials?.accountId && credentials?.apiToken);
  }

  async function requireCloudflareCredentials() {
    const credentials = await getCloudflareCredentials();
    if (!hasCloudflareCredentials(credentials)) {
      throw createHttpError(400, "请先在「Cloudflare 配置」中填写 Account ID 和 API Token。");
    }
    return credentials;
  }

  /** What Cloudflare knows about a tunnel, and what the manager needs to start it. */
  async function loadTunnel(tunnelId) {
    const { accountId, apiToken } = await requireCloudflareCredentials();
    const [tunnel, runToken, configuration] = await Promise.all([
      getTunnel(accountId, apiToken, tunnelId),
      getTunnelToken(accountId, apiToken, tunnelId),
      getTunnelConfiguration(accountId, apiToken, tunnelId)
    ]);
    return {
      tunnel,
      startOptions: {
        tunnelId: tunnel.id,
        tunnelName: tunnel.name,
        runToken,
        mappings: configuration.mappings,
        catchAllService: configuration.catchAll.service
      }
    };
  }

  async function startTunnel(tunnelId, { force = false } = {}) {
    const status = await manager.getManagedTunnelStatus(tunnelId);
    if (status.running) {
      return { ...status, alreadyRunning: true };
    }

    const { tunnel, startOptions } = await loadTunnel(tunnelId);
    // Cloudflare keeps listing our own connections for a while after a process is gone.
    const elsewhere = tunnel.connectors.filter((connector) => !manager.isOwnConnector(connector.id));
    if (elsewhere.length && !force) {
      const origins = [...new Set(elsewhere.map((connector) => connector.originIp).filter(Boolean))];
      throw createHttpError(
        409,
        `这条 Tunnel 已经有 ${elsewhere.length} 个连接器在别处运行${origins.length ? `（来自 ${origins.join("、")}）` : ""}。` +
          "在本机启动会再增加一个副本，不会断开它们，之后 Cloudflare 会把请求分给所有副本。" +
          "如果本机访问不到同样的源站，部分请求会失败。",
        { code: "running-elsewhere" }
      );
    }

    try {
      return await manager.start(startOptions);
    } catch (error) {
      console.error(`Failed to start tunnel ${tunnel.name} (${tunnelId}): ${error.message}`);
      throw error;
    }
  }

  async function removeTunnel(tunnelId) {
    const { state } = await manager.getManagedTunnelStatus(tunnelId);
    if (!["stopped", "failed"].includes(state)) {
      throw createHttpError(409, "这条 Tunnel 正在本机运行，请先停止再删除。", { code: "running" });
    }
    const { accountId, apiToken } = await requireCloudflareCredentials();
    const result = await deleteTunnel(accountId, apiToken, tunnelId);
    await manager.stop(tunnelId); // clears leftovers such as the log of a failed start
    return result;
  }

  app.post("/api/auth/login", async (req, res) => {
    const throttle = getLoginThrottleState(req);
    if (throttle.blocked) {
      res.setHeader("Retry-After", String(Math.ceil(throttle.retryAfterMs / 1000)));
      return res.status(429).json({
        message: `登录失败次数过多，请 ${Math.ceil(throttle.retryAfterMs / 60000)} 分钟后再试。`
      });
    }

    const latestConfig = await readConfig();
    const { username = "", password = "" } = req.body || {};

    const validUsername = username === latestConfig.auth.username;
    const validPassword = verifyPassword(
      password,
      latestConfig.auth.passwordSalt,
      latestConfig.auth.passwordHash
    );

    if (!validUsername || !validPassword) {
      recordFailedLogin(req);
      return res.status(401).json({ message: "用户名或密码错误。" });
    }

    await regenerateSession(req);
    req.session.isAuthenticated = true;
    req.session.user = username;
    req.session.csrfToken = createCsrfToken();
    res.setHeader("X-CSRF-Token", req.session.csrfToken);
    clearFailedLogin(req);

    return res.json({
      success: true,
      user: username
    });
  });

  app.post("/api/auth/logout", requireAuth, async (req, res) => {
    await regenerateSession(req);
    req.session.csrfToken = createCsrfToken();
    res.setHeader("X-CSRF-Token", req.session.csrfToken);
    res.json({ success: true });
  });

  app.post("/api/auth/password", requireAuth, async (req, res) => {
    const latestConfig = await readConfig();
    const { currentPassword = "", newPassword = "" } = req.body || {};

    const validPassword = verifyPassword(
      currentPassword,
      latestConfig.auth.passwordSalt,
      latestConfig.auth.passwordHash
    );

    if (!validPassword) {
      return res.status(400).json({ message: "当前密码不正确。" });
    }

    if (String(newPassword).trim().length < 8) {
      return res.status(400).json({ message: "新密码至少需要 8 位。" });
    }

    await updateAuthPassword(String(newPassword)); // as typed: signing in does not trim it either
    // Whoever knew the old password must not stay signed in elsewhere.
    await new Promise((resolve) => {
      sessionStore.clear(resolve);
    });
    await regenerateSession(req);
    req.session.csrfToken = createCsrfToken();
    res.setHeader("X-CSRF-Token", req.session.csrfToken);

    return res.json({ success: true });
  });

  app.get("/api/auth/me", async (req, res) => {
    // Anonymous callers only learn that they are signed out: the public config
    // contains the decrypted Cloudflare Account ID and must stay behind auth.
    if (!req.session?.isAuthenticated) {
      return res.json({ authenticated: false });
    }
    return res.json({
      authenticated: true,
      user: req.session.user,
      config: await getPublicConfig()
    });
  });

  app.get("/api/settings", requireAuth, async (_req, res) => {
    return res.json({ config: await getPublicConfig() });
  });

  app.post("/api/settings/cloudflare", requireAuth, async (req, res) => {
    const { accountId = "", apiToken = "" } = req.body || {};
    await updateCloudflareCredentials({ accountId, apiToken });
    return res.json({ success: true, config: await getPublicConfig() });
  });

  app.post("/api/settings/cloudflare/test", requireAuth, async (req, res) => {
    const credentials = await resolveCredentials(req);
    if (!hasCloudflareCredentials(credentials)) {
      return res.status(400).json({ message: "请先提供 Account ID 和 API Token。" });
    }
    return res.json(await testCloudflareCredentials(credentials));
  });

  app.post("/api/settings/cloudflare/accounts", requireAuth, async (req, res) => {
    const apiToken = String(req.body?.apiToken || "").trim();
    if (!apiToken) {
      return res.status(400).json({ message: "请先填写 API Token。" });
    }
    return res.json(await findTokenAccounts(apiToken));
  });

  // ------------------------------------------------------------ cloudflared

  app.get("/api/cloudflared/status", requireAuth, async (_req, res) => {
    return res.json(await manager.getStatus());
  });

  app.get("/api/cloudflared/release", requireAuth, async (req, res) => {
    await manager.binary.refresh();
    await manager.binary.checkLatest({ force: req.query.refresh === "1" }).catch((error) => {
      throw createHttpError(502, error.message, { code: "release-lookup" });
    });
    return res.json(manager.binary.describe());
  });

  app.post("/api/cloudflared/upgrade", requireAuth, (_req, res) => {
    return res.status(202).json(manager.startUpgrade());
  });

  // ---------------------------------------------------------------- tunnels

  app.get("/api/tunnels", requireAuth, async (_req, res) => {
    const credentials = await getCloudflareCredentials();
    if (!hasCloudflareCredentials(credentials)) {
      return res.json({
        items: [],
        configured: false,
        message: "请先在设置里填写 Cloudflare Account ID 和 API Token。"
      });
    }

    const { accountId, apiToken } = credentials;
    const tunnels = await listTunnels(accountId, apiToken);
    const items = await mapWithConcurrency(tunnels, 6, async (tunnel) => ({
      ...tunnel,
      connectors: tunnel.connectors.map((connector) => ({ ...connector, own: manager.isOwnConnector(connector.id) })),
      configuration: await getTunnelConfiguration(accountId, apiToken, tunnel.id).catch((error) => ({
        // Unknown is not the same as empty: saving over it would delete the routes.
        mappings: [],
        error: error.message
      }))
    }));
    return res.json({ configured: true, items });
  });

  app.post("/api/tunnels", requireAuth, async (req, res) => {
    const name = String(req.body?.name || "").trim();
    const secret = String(req.body?.tunnelSecret || "");
    if (!name) {
      return res.status(400).json({ message: "请填写 Tunnel 名称。" });
    }
    if (secret && Buffer.byteLength(secret) < 32) {
      return res.status(400).json({ message: "自定义密钥至少需要 32 个字符，留空则自动生成。" });
    }
    const { accountId, apiToken } = await requireCloudflareCredentials();
    const tunnel = await createTunnel(accountId, apiToken, {
      name,
      tunnel_secret: (secret ? Buffer.from(secret) : crypto.randomBytes(32)).toString("base64")
    });
    return res.status(201).json(tunnel);
  });

  // Must be registered before /api/tunnels/:id, otherwise "export" is treated as a tunnel id.
  app.get("/api/tunnels/export", requireAuth, async (_req, res) => {
    const { accountId, apiToken } = await requireCloudflareCredentials();
    const tunnels = await listTunnels(accountId, apiToken);
    // A route list that cannot be read fails the export: a backup that silently
    // lacks it would delete those routes when it is imported.
    const exportData = await mapWithConcurrency(tunnels, 6, async (tunnel) => {
      const { mappings, catchAll } = await getTunnelConfiguration(accountId, apiToken, tunnel.id);
      return { id: tunnel.id, name: tunnel.name, createdAt: tunnel.createdAt, configuration: { mappings, catchAll } };
    });
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    res.setHeader("Content-Disposition", `attachment; filename="cloudflare-tunnels-${timestamp}.json"`);
    return res.json({
      exportedAt: new Date().toISOString(),
      version: "1.0",
      tunnels: exportData
    });
  });

  app.post("/api/tunnels/import", requireAuth, async (req, res) => {
    const { accountId, apiToken } = await requireCloudflareCredentials();
    const tunnels = Array.isArray(req.body?.tunnels) ? req.body.tunnels : [];
    if (!tunnels.length) {
      return res.status(400).json({ message: "导入数据中没有找到 Tunnel 配置。" });
    }

    const existingTunnels = await listTunnels(accountId, apiToken);
    const existingById = new Map(existingTunnels.map((tunnel) => [tunnel.id, tunnel]));
    const existingByName = new Map(existingTunnels.map((tunnel) => [String(tunnel.name || "").trim(), tunnel]));
    const results = { created: 0, updated: 0, skippedRoutes: 0, errors: [] };

    for (const [index, item] of tunnels.entries()) {
      const name = String(item?.name || "").trim();
      try {
        const { mappings: routes, catchAll } = item?.configuration || {};
        if (!Array.isArray(routes)) {
          throw new Error("缺少 configuration.mappings。");
        }
        // Same cleaning as the editor's save path, so exported `originRequest: null`
        // and half-filled rows never reach the Cloudflare API.
        const mappings = normalizeMappings(routes);
        // Match by id first, then by name so re-importing into another account
        // updates same-named tunnels instead of creating duplicates.
        let tunnel = existingById.get(item.id) || existingByName.get(name);
        const isNew = !tunnel;
        if (isNew) {
          tunnel = await createTunnel(accountId, apiToken, {
            name: name || `imported-${Date.now()}`,
            tunnel_secret: crypto.randomBytes(32).toString("base64")
          });
          existingByName.set(tunnel.name, tunnel);
        }
        const configuration = await updateTunnelConfiguration(accountId, apiToken, tunnel.id, { mappings, catchAll });
        updateLocalCopy(tunnel.id, configuration);
        results[isNew ? "created" : "updated"] += 1;
        results.skippedRoutes += routes.length - mappings.length;
      } catch (error) {
        results.errors.push({ tunnelId: item?.id || "", name: name || `第 ${index + 1} 项`, message: error.message });
      }
    }

    return res.json(results);
  });

  app.post("/api/tunnels/batch", requireAuth, async (req, res) => {
    const { action, tunnelIds, force } = req.body || {};
    const actions = {
      start: (tunnelId) => startTunnel(tunnelId, { force: force === true }),
      stop: (tunnelId) => manager.stop(tunnelId),
      delete: removeTunnel
    };
    const ids = [...new Set((Array.isArray(tunnelIds) ? tunnelIds : []).filter(Boolean).map(String))];
    if (!Object.hasOwn(actions, String(action))) {
      return res.status(400).json({ message: "action 只能是 start、stop 或 delete。" });
    }
    if (!ids.length) {
      return res.status(400).json({ message: "请至少选择一条 Tunnel。" });
    }

    const results = await mapWithConcurrency(ids, 4, async (tunnelId) => {
      try {
        await actions[action](tunnelId);
        return { tunnelId, success: true };
      } catch (error) {
        return { tunnelId, success: false, error: error.message, code: error.code || "" };
      }
    });
    const succeeded = results.filter((item) => item.success).length;
    return res.json({
      results,
      success: succeeded,
      failed: results.length - succeeded
    });
  });

  app.get("/api/tunnels/:id", requireAuth, async (req, res) => {
    const { accountId, apiToken } = await requireCloudflareCredentials();
    const [tunnel, configuration] = await Promise.all([
      getTunnel(accountId, apiToken, req.params.id),
      getTunnelConfiguration(accountId, apiToken, req.params.id)
    ]);
    return res.json({ ...tunnel, configuration });
  });

  app.put("/api/tunnels/:id", requireAuth, async (req, res) => {
    const name = String(req.body?.name || "").trim();
    if (!name) {
      return res.status(400).json({ message: "请填写 Tunnel 名称。" });
    }
    const { accountId, apiToken } = await requireCloudflareCredentials();
    const tunnel = await updateTunnel(accountId, apiToken, req.params.id, { name });
    manager.updateDetails(tunnel.id, { tunnelName: tunnel.name }).catch(reportLocalCopyError);
    return res.json(tunnel);
  });

  app.delete("/api/tunnels/:id", requireAuth, async (req, res) => {
    return res.json({ success: true, result: await removeTunnel(req.params.id) });
  });

  function reportLocalCopyError(error) {
    console.error("Failed to update the local copy of a tunnel:", error.message);
  }

  // Not awaited by callers: it waits for a start or stop in progress, and what
  // the user asked for is already done at Cloudflare.
  function updateLocalCopy(tunnelId, { mappings, catchAll }) {
    manager.updateDetails(tunnelId, { mappings, catchAllService: catchAll.service }).catch(reportLocalCopyError);
  }

  app.put("/api/tunnels/:id/configuration", requireAuth, async (req, res) => {
    if (!Array.isArray(req.body?.mappings)) {
      return res.status(400).json({ message: "缺少 mappings。" });
    }
    const { accountId, apiToken } = await requireCloudflareCredentials();
    const configuration = await updateTunnelConfiguration(accountId, apiToken, req.params.id, {
      mappings: normalizeMappings(req.body.mappings)
    });
    updateLocalCopy(req.params.id, configuration);

    // The routes are saved at this point, whatever happens to the DNS records.
    const dnsSync = await ensureTunnelDnsRecords(accountId, apiToken, req.params.id, configuration.mappings).catch(
      (error) => ({ items: [], summary: null, error: error.message })
    );
    return res.json({ configuration, dnsSync });
  });

  app.get("/api/tunnels/:id/publish-status", requireAuth, async (req, res) => {
    const { accountId, apiToken } = await requireCloudflareCredentials();
    const { mappings } = await getTunnelConfiguration(accountId, apiToken, req.params.id);
    return res.json(await getTunnelPublishStatus(accountId, apiToken, req.params.id, mappings));
  });

  app.post("/api/tunnels/:id/dns-sync", requireAuth, async (req, res) => {
    const { accountId, apiToken } = await requireCloudflareCredentials();
    const { mappings } = await getTunnelConfiguration(accountId, apiToken, req.params.id);
    return res.json(await ensureTunnelDnsRecords(accountId, apiToken, req.params.id, mappings));
  });

  app.post("/api/tunnels/:id/origin-test", requireAuth, async (req, res) => {
    const service = String(req.body?.service || "").trim();
    if (!service) {
      return res.status(400).json({ message: "缺少要测试的源站 service 地址。" });
    }
    return res.json(await checkOrigin(service, { noTLSVerify: Boolean(req.body?.originRequest?.noTLSVerify) }));
  });

  app.post("/api/tunnels/:id/start", requireAuth, async (req, res) => {
    const force = req.query?.force === "true" || req.body?.force === true;
    return res.json(await startTunnel(req.params.id, { force }));
  });

  app.post("/api/tunnels/:id/stop", requireAuth, async (req, res) => {
    return res.json(await manager.stop(req.params.id));
  });

  app.post("/api/tunnels/:id/restart", requireAuth, async (req, res) => {
    return res.json(await manager.restart(req.params.id));
  });

  app.get("/api/tunnels/:id/logs", requireAuth, async (req, res) => {
    return res.json(await manager.getLogs(req.params.id));
  });

  app.post("/api/tunnels/:id/logs/clear", requireAuth, async (req, res) => {
    return res.json(await manager.clearLogs(req.params.id));
  });

  app.get("/api/tunnels/:id/metrics", requireAuth, async (req, res) => {
    return res.type("text/plain").send(await manager.getMetrics(req.params.id));
  });

  app.use("/api", (_req, res) => {
    res.status(404).json({ message: "接口不存在。" });
  });

  app.use((_req, res) => {
    if (!fs.existsSync(entryPage)) {
      return res.status(503).type("text/plain").send("前端还没有构建，请先在项目目录运行 npm run build，再刷新页面。");
    }
    return res.sendFile(entryPage);
  });

  // Express 5 forwards rejected async handlers here, so the routes above do not
  // catch anything themselves. API calls get JSON the client can show.
  app.use((error, req, res, _next) => {
    // Cloudflare's 401/403 are about its API token. Passed on unchanged, a 401 would
    // tell the browser that the panel session is over and sign the user out.
    const status = error?.category === "auth" ? 502 : Number(error?.status || error?.statusCode || 500);
    if (status >= 500) {
      // Errors with a status were raised on purpose; only the others need a stack trace.
      console.error(`${req.method} ${req.path}:`, error?.status ? error.message : error);
    }
    if (req.path.startsWith("/api")) {
      return res.status(status).json({
        message: error?.message || "服务器内部错误。",
        code: error?.code || "",
        details: error?.details || (error?.logs?.length ? { logs: error.logs } : null)
      });
    }
    return res.status(status).send("Internal Server Error");
  });

  const sslConfig = config.server.ssl || {};
  let tlsOptions = null;
  if (sslConfig.enabled && sslConfig.certPath && sslConfig.keyPath) {
    const certPath = path.resolve(process.cwd(), sslConfig.certPath);
    const keyPath = path.resolve(process.cwd(), sslConfig.keyPath);
    if (fs.existsSync(certPath) && fs.existsSync(keyPath)) {
      tlsOptions = { cert: fs.readFileSync(certPath), key: fs.readFileSync(keyPath) };
    } else {
      console.warn("SSL is enabled but cert/key files are missing, falling back to HTTP only.");
    }
  }

  const server = tlsOptions ? https.createServer(tlsOptions, app) : http.createServer(app);
  server.once("error", (error) => {
    console.error(`Cannot listen on ${host}:${port}: ${error.message}`);
    process.exit(1);
  });
  server.listen(port, host, () => {
    console.log(`Cloudflare Tunnel XUI listening on ${tlsOptions ? "https" : "http"}://${host}:${port}`);

    // The panel has to be reachable while this goes on: a download can take
    // minutes, and a connector without network keeps being retried.
    manager.binary.ensureReady().catch((error) => console.error("cloudflared is not available:", error.message));
    manager.startSupervision();
    const autoStart = config.cloudflared.autoStart !== false;
    if (!autoStart) {
      console.log("Auto-start disabled (cloudflared.autoStart = false), stopped tunnels stay stopped.");
    }
    manager.restoreAll({ autoStart }).catch((error) => console.error("Failed to restore tunnels:", error.message));
  });

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) {
      process.exit(1); // asked twice, e.g. a second Ctrl+C
    }
    shuttingDown = true;
    console.log(`Received ${signal}, stopping cloudflared processes...`);
    setTimeout(() => process.exit(1), SHUTDOWN_LIMIT_MS).unref();
    server.close();
    await manager.shutdown();
    process.exit(0);
  }

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

bootstrap().catch((error) => {
  console.error(error);
  process.exit(1);
});
