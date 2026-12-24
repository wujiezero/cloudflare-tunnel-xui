"use strict";

const API_BASE_URL = process.env.CLOUDFLARE_API_BASE_URL || "https://api.cloudflare.com/client/v4";
const API_TIMEOUT_MS = 10000;
const MAX_RETRY_DELAY_MS = 5000;

// Connection failures that happen before a request is sent.
const NOT_SENT_CODES = new Set([
  "EAI_AGAIN",
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "UND_ERR_CONNECT_TIMEOUT"
]);

function createCloudflareError(message, extras = {}) {
  const error = new Error(message);
  Object.assign(error, extras);
  return error;
}

function stripUrlPath(address) {
  try {
    const parsed = new URL(address);
    return `${parsed.protocol}//${parsed.host}`;
  } catch (_error) {
    return address.replace(/\/+$/, "");
  }
}

function translateCloudflareMessage(upstreamMessage) {
  const raw = String(upstreamMessage || "").trim();
  const invalidOriginWithPath = raw.match(
    /^Validation failed:\s+(\S+)\s+is an invalid address, ingress rules don't support proxying to a different path on the origin service\./i
  );

  if (invalidOriginWithPath) {
    const invalidAddress = invalidOriginWithPath[1];
    const suggestedAddress = stripUrlPath(invalidAddress);
    return [
      "保存映射失败：源站地址不能包含路径。",
      `请把 service 从「${invalidAddress}」改成「${suggestedAddress}」。`,
      "Cloudflare Tunnel 会保留用户原始请求路径，不能在这里把请求转发到源站的另一个路径。"
    ].join("");
  }

  return raw;
}

function extractCloudflareMessage(data, response) {
  return (
    data?.errors?.map((error) => error.message).join("; ") ||
    data?.messages?.map?.((item) => item.message || item).join("; ") ||
    data?.result?.message ||
    data?.message ||
    `Cloudflare API request failed with status ${response.status}`
  );
}

function classifyCloudflareResponseError(response, data) {
  const status = Number(response.status || 500);
  const upstreamMessage = extractCloudflareMessage(data, response);
  const friendlyMessage = translateCloudflareMessage(upstreamMessage);
  const retryAfterHeader = response.headers.get("retry-after");
  const retryAfter = retryAfterHeader ? Number(retryAfterHeader) || retryAfterHeader : null;

  if (status === 401 || status === 403) {
    return createCloudflareError(`Cloudflare 认证失败：${friendlyMessage}`, {
      status,
      details: {
        ...data,
        upstreamMessage
      },
      code: "cf_auth",
      category: "auth",
      retryable: false,
      retryAfter
    });
  }

  if (status === 429) {
    return createCloudflareError(`Cloudflare API 触发限流：${friendlyMessage}`, {
      status,
      details: {
        ...data,
        upstreamMessage
      },
      code: "cf_rate_limit",
      category: "rate_limit",
      retryable: true,
      retryAfter
    });
  }

  if (status >= 500) {
    return createCloudflareError(`Cloudflare 服务暂时不可用：${friendlyMessage}`, {
      status,
      details: {
        ...data,
        upstreamMessage
      },
      code: "cf_upstream",
      category: "upstream",
      retryable: true,
      retryAfter
    });
  }

  return createCloudflareError(friendlyMessage, {
    status,
    details: {
      ...data,
      upstreamMessage
    },
    code: "cf_request",
    category: "request",
    retryable: false,
    retryAfter
  });
}

// A POST whose answer got lost may still have gone through. Repeating it would
// create a second tunnel or DNS record, so only repeat what surely did nothing.
function canRepeat(method, error) {
  return error.retryable && (method !== "POST" || error.status === 429 || error.notSent);
}

async function requestCloudflare(path, { method = "GET", token, body, retries = 2 } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await requestCloudflareOnce(path, { method, token, body });
    } catch (error) {
      const delay = Number(error.retryAfter) * 1000 || 500 * 2 ** attempt;
      if (attempt >= retries || !canRepeat(method, error) || delay > MAX_RETRY_DELAY_MS) {
        throw error;
      }
      await new Promise((resolve) => {
        setTimeout(resolve, delay);
      });
    }
  }
}

async function requestCloudflareOnce(path, { method, token, body }) {
  let response;
  let text;

  try {
    // The limit covers the body too: a connection may stall after the headers.
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(API_TIMEOUT_MS)
    });
    text = await response.text();
  } catch (error) {
    if (error?.name === "TimeoutError") {
      throw createCloudflareError("Cloudflare API 请求超时，请检查网络或稍后重试。", {
        status: 504,
        details: { path, method },
        code: "cf_timeout",
        category: "timeout",
        retryable: true
      });
    }

    const reason = error.cause?.code || error.cause?.message || error.message;
    throw createCloudflareError(`连接 Cloudflare API 失败（${reason}），请检查主机的网络和 DNS。`, {
      status: 502,
      details: { path, method },
      code: "cf_network",
      category: "network",
      retryable: true,
      notSent: NOT_SENT_CODES.has(error.cause?.code)
    });
  }

  let data;
  try {
    data = JSON.parse(text);
  } catch (_error) {
    data = { message: text.slice(0, 500) };
  }

  if (!response.ok || data.success === false) {
    throw classifyCloudflareResponseError(response, data);
  }

  return data;
}

function tunnelPath(accountId, tunnelId = "", suffix = "") {
  const base = `/accounts/${encodeURIComponent(accountId)}/cfd_tunnel`;
  return tunnelId ? `${base}/${encodeURIComponent(tunnelId)}${suffix}` : base;
}

/** Edge connections grouped by the cloudflared process holding them (normally four each). */
function groupConnectors(connections) {
  const connectors = new Map();
  for (const connection of connections) {
    const id = connection.client_id || "";
    if (!connectors.has(id)) {
      connectors.set(id, {
        id,
        connections: 0,
        originIp: connection.origin_ip || "",
        version: connection.client_version || "",
        openedAt: connection.opened_at || null
      });
    }
    connectors.get(id).connections += 1;
  }
  return [...connectors.values()];
}

function normalizeTunnel(tunnel) {
  const connections = Array.isArray(tunnel.connections) ? tunnel.connections : [];
  return {
    id: tunnel.id,
    name: tunnel.name,
    createdAt: tunnel.created_at,
    deletedAt: tunnel.deleted_at,
    status: tunnel.status,
    connections: connections.length,
    connectors: groupConnectors(connections),
    metadata: tunnel.metadata || {}
  };
}

function normalizeTunnelConfiguration(result) {
  const config = result?.config || {};
  const rules = (Array.isArray(config.ingress) ? config.ingress : []).filter((rule) => rule?.service);
  // Only a rule without hostname *and* path matches everything; it is the last one.
  const catchAll = rules.findLast((rule) => !rule.hostname && !rule.path) || { service: "http_status:404" };
  const mappings = [];
  const hiddenRules = [];

  for (const rule of rules) {
    if (rule.hostname) {
      mappings.push({
        hostname: rule.hostname,
        service: rule.service,
        path: rule.path || "",
        originRequest: rule.originRequest || null
      });
    } else if (rule.path) {
      // Valid, but the route editor has no way to show it. Rules are matched in
      // order, so its place has to be kept as well.
      hiddenRules.push({ rule, position: mappings.length });
    }
  }

  return {
    version: result?.version || 1,
    source: result?.source || "",
    createdAt: result?.created_at || null,
    config,
    mappings,
    hiddenRules,
    catchAll
  };
}

function normalizeHostname(value) {
  return String(value || "")
    .trim()
    .replace(/\.+$/, "")
    .toLowerCase();
}

function createDefaultTunnelConfiguration() {
  return normalizeTunnelConfiguration({
    config: {
      ingress: [{ service: "http_status:404" }]
    }
  });
}

function isMissingTunnelConfigurationError(error) {
  return (
    error?.status === 404 &&
    /Configuration for tunnel not found/i.test(String(error.message || ""))
  );
}

async function listTunnels(accountId, token) {
  const perPage = 100;
  const maxPages = 20;
  const tunnels = [];
  for (let page = 1; page <= maxPages; page += 1) {
    // Without is_deleted=false Cloudflare also returns soft-deleted tunnels,
    // which made deleted tunnels reappear in the list after a refresh.
    const data = await requestCloudflare(
      `${tunnelPath(accountId)}?is_deleted=false&per_page=${perPage}&page=${page}`,
      { token }
    );
    const items = Array.isArray(data.result) ? data.result : [];
    tunnels.push(...items);
    const totalPages = Number(data.result_info?.total_pages || 0);
    if (items.length < perPage || (totalPages && page >= totalPages)) {
      break;
    }
  }
  return tunnels.filter((tunnel) => !tunnel.deleted_at).map(normalizeTunnel);
}

async function getTunnel(accountId, token, tunnelId) {
  const data = await requestCloudflare(tunnelPath(accountId, tunnelId), { token });
  return normalizeTunnel(data.result);
}

async function createTunnel(accountId, token, payload) {
  const data = await requestCloudflare(tunnelPath(accountId), {
    method: "POST",
    token,
    // The panel edits routes through the API, so they have to live at Cloudflare.
    // Without this the API creates a tunnel that expects a local config file.
    body: { config_src: "cloudflare", ...payload }
  });
  return normalizeTunnel(data.result);
}

async function updateTunnel(accountId, token, tunnelId, payload) {
  const data = await requestCloudflare(tunnelPath(accountId, tunnelId), {
    method: "PATCH",
    token,
    body: payload
  });
  return normalizeTunnel(data.result);
}

async function deleteTunnel(accountId, token, tunnelId) {
  const data = await requestCloudflare(tunnelPath(accountId, tunnelId), {
    method: "DELETE",
    token
  });
  return data.result;
}

async function getTunnelToken(accountId, token, tunnelId) {
  const data = await requestCloudflare(tunnelPath(accountId, tunnelId, "/token"), { token });
  return data.result;
}

async function getTunnelConfiguration(accountId, token, tunnelId) {
  try {
    const data = await requestCloudflare(tunnelPath(accountId, tunnelId, "/configurations"), { token });
    return normalizeTunnelConfiguration(data.result);
  } catch (error) {
    if (isMissingTunnelConfigurationError(error)) {
      return createDefaultTunnelConfiguration();
    }
    throw error;
  }
}

/** Replaces the routes of a tunnel, and its catch-all rule if one is given. The rest of its configuration stays. */
async function updateTunnelConfiguration(accountId, token, tunnelId, { mappings = [], catchAll } = {}) {
  const current = await getTunnelConfiguration(accountId, token, tunnelId);
  const ingress = mappings.map((mapping) => {
    const rule = {
      hostname: String(mapping.hostname || "").trim(),
      service: String(mapping.service || "").trim()
    };
    if (mapping.path) {
      rule.path = String(mapping.path).trim();
    }
    if (mapping.originRequest && Object.keys(mapping.originRequest).length) {
      rule.originRequest = mapping.originRequest;
    }
    return rule;
  });

  // From the back, so that earlier insertions do not shift later positions.
  for (const { rule, position } of [...current.hiddenRules].reverse()) {
    ingress.splice(Math.min(position, ingress.length), 0, rule);
  }
  ingress.push(catchAll?.service ? catchAll : current.catchAll);

  const data = await requestCloudflare(tunnelPath(accountId, tunnelId, "/configurations"), {
    method: "PUT",
    token,
    body: { config: { ...current.config, ingress } }
  });
  return normalizeTunnelConfiguration(data.result);
}

/** The domains the token can see in one account, or in all of them without an account ID. */
async function listZones(accountId, token) {
  const filter = accountId ? `account.id=${encodeURIComponent(accountId)}&` : "";
  const zones = [];
  let page = 1;

  while (page <= 20) {
    const data = await requestCloudflare(
      `/zones?${filter}per_page=100&page=${page}`,
      { token }
    );
    const pageItems = Array.isArray(data.result) ? data.result : [];
    zones.push(
      ...pageItems.map((zone) => ({
        id: zone.id,
        name: normalizeHostname(zone.name),
        status: zone.status || "",
        account: zone.account
      }))
    );

    const totalPages = Number(data?.result_info?.total_pages || 1);
    if (!pageItems.length || page >= totalPages) {
      break;
    }
    page += 1;
  }

  return zones;
}

async function listDnsRecords(zoneId, token, hostname) {
  const data = await requestCloudflare(
    `/zones/${zoneId}/dns_records?per_page=100&name=${encodeURIComponent(hostname)}`,
    { token }
  );
  return Array.isArray(data.result) ? data.result : [];
}

async function createDnsRecord(zoneId, token, payload) {
  const data = await requestCloudflare(`/zones/${zoneId}/dns_records`, {
    method: "POST",
    token,
    body: payload
  });
  return data.result || {};
}

async function updateDnsRecord(zoneId, token, recordId, payload) {
  const data = await requestCloudflare(`/zones/${zoneId}/dns_records/${recordId}`, {
    method: "PUT",
    token,
    body: payload
  });
  return data.result || {};
}

async function probeTunnelWriteCapability(accountId, token) {
  try {
    await requestCloudflare(tunnelPath(accountId, "00000000-0000-0000-0000-000000000000"), {
      method: "PATCH",
      token,
      body: {
        name: "write-probe"
      }
    });
    return true;
  } catch (error) {
    if (error?.status === 403) {
      return false;
    }
    if ([400, 404, 409, 422].includes(Number(error?.status))) {
      return true;
    }
    return null;
  }
}

async function probeDnsWriteCapability(zoneId, zoneName, token) {
  try {
    await requestCloudflare(
      `/zones/${zoneId}/dns_records/00000000000000000000000000000000`,
      {
        method: "PUT",
        token,
        body: {
          type: "CNAME",
          name: `_cf_probe.${zoneName}`,
          content: "invalid.cfargotunnel.com",
          proxied: true,
          ttl: 1
        }
      }
    );
    return true;
  } catch (error) {
    if (error?.status === 403) {
      return false;
    }
    if ([400, 404, 409, 422].includes(Number(error?.status))) {
      return true;
    }
    return null;
  }
}

function findBestZoneForHostname(hostname, zones) {
  const normalizedHostname = normalizeHostname(hostname);
  return zones
    .filter(
      (zone) =>
        normalizedHostname === zone.name ||
        normalizedHostname.endsWith(`.${zone.name}`)
    )
    .sort((left, right) => right.name.length - left.name.length)[0] || null;
}

function buildPublishStatusSummary(items) {
  return items.reduce(
    (summary, item) => {
      summary.total += 1;

      if (item.status === "published") {
        summary.published += 1;
      } else if (item.status === "published_warning") {
        summary.warnings += 1;
      } else {
        summary.unpublished += 1;
      }

      return summary;
    },
    {
      total: 0,
      published: 0,
      warnings: 0,
      unpublished: 0
    }
  );
}

function normalizeDnsRecords(records, hostname) {
  const normalizedHostname = normalizeHostname(hostname);
  return (Array.isArray(records) ? records : [])
    .filter((record) => normalizeHostname(record.name) === normalizedHostname)
    .map((record) => ({
      id: record.id,
      type: String(record.type || "").toUpperCase(),
      name: normalizeHostname(record.name),
      content: normalizeHostname(record.content),
      proxied: Boolean(record.proxied),
      ttl: Number(record.ttl || 1) || 1
    }));
}

function inspectHostnameDnsState(hostname, zone, records, expectedTarget) {
  const normalizedRecords = normalizeDnsRecords(records, hostname);

  if (!normalizedRecords.length) {
    return {
      hostname,
      status: "missing_record",
      zoneName: zone.name,
      dnsRecords: [],
      message: `Cloudflare DNS 里还没有「${hostname}」这条记录，请先把它发布到当前 Tunnel。`
    };
  }

  const nonCnameRecords = normalizedRecords.filter((record) => record.type !== "CNAME");
  if (nonCnameRecords.length) {
    return {
      hostname,
      status: "record_conflict",
      zoneName: zone.name,
      dnsRecords: normalizedRecords,
      message: `「${hostname}」已经存在 ${nonCnameRecords.map((record) => record.type).join(" / ")} 记录，无法自动改成 Tunnel CNAME，请先手动清理冲突记录。`
    };
  }

  const cnameRecord = normalizedRecords[0];
  if (normalizedRecords.length > 1) {
    return {
      hostname,
      status: "record_conflict",
      zoneName: zone.name,
      dnsRecords: normalizedRecords,
      message: `「${hostname}」存在多条 CNAME 记录，无法自动判断应保留哪一条，请先在 Cloudflare DNS 中清理。`
    };
  }

  if (cnameRecord.content !== expectedTarget) {
    return {
      hostname,
      status: "record_mismatch",
      zoneName: zone.name,
      dnsRecords: normalizedRecords,
      message: `「${hostname}」当前指向「${cnameRecord.content}」，而不是当前 Tunnel 的「${expectedTarget}」。`
    };
  }

  if (!cnameRecord.proxied) {
    return {
      hostname,
      status: "published_warning",
      zoneName: zone.name,
      dnsRecords: normalizedRecords,
      message: `「${hostname}」已经指向当前 Tunnel，但代理状态未开启，建议在 Cloudflare DNS 中保持 Proxied。`
    };
  }

  return {
    hostname,
    status: "published",
    zoneName: zone.name,
    dnsRecords: normalizedRecords,
    message: `「${hostname}」已经正确发布到当前 Tunnel。`
  };
}

function translatePublishStatusCheckError(error) {
  if (error?.code === "cf_auth") {
    return createCloudflareError(
      "无法检查或同步域名发布状态：当前 API Token 可能缺少 Zone Read、DNS Read、DNS Write 权限，或者无权访问对应 Zone。",
      {
        status: error.status || 403,
        details: error.details || null,
        code: "cf_publish_status_auth",
        category: "auth",
        retryable: false
      }
    );
  }

  return error;
}

/**
 * Runs `handle(hostname, zone, records)` once for each hostname in `mappings` and
 * returns one item per hostname; routes may share one and differ in their path
 * only. A hostname that cannot be handled does not affect the others.
 */
async function handleHostnames(accountId, token, mappings, handle) {
  const zones = await listZones(accountId, token).catch((error) => {
    throw translatePublishStatusCheckError(error);
  });

  const handleOne = async (hostname) => {
    const incomplete = { zoneName: "", dnsRecords: [], action: "skipped" };
    if (!hostname) {
      return {
        ...incomplete,
        status: "missing_hostname",
        message: "这条映射还没有填写 hostname，暂时无法处理它的 DNS 记录。"
      };
    }
    const zone = findBestZoneForHostname(hostname, zones);
    if (!zone) {
      return {
        ...incomplete,
        status: "zone_not_found",
        message: `当前 API Token 可访问的 Zone 里没有「${hostname}」所属的域名，无法处理它的 DNS 记录。`
      };
    }
    try {
      return await handle(hostname, zone, await listDnsRecords(zone.id, token, hostname));
    } catch (error) {
      return {
        ...incomplete,
        zoneName: zone.name,
        status: "check_failed",
        action: "failed",
        message: `「${hostname}」：${translatePublishStatusCheckError(error).message}`
      };
    }
  };

  const hostnames = new Set((mappings || []).map((mapping) => normalizeHostname(mapping?.hostname)));
  return Promise.all([...hostnames].map(async (hostname) => ({ ...(await handleOne(hostname)), hostname })));
}

async function getTunnelPublishStatus(accountId, token, tunnelId, mappings) {
  const expectedTarget = normalizeHostname(`${tunnelId}.cfargotunnel.com`);
  const items = await handleHostnames(accountId, token, mappings, (hostname, zone, records) =>
    inspectHostnameDnsState(hostname, zone, records, expectedTarget)
  );

  return {
    tunnelId,
    expectedTarget,
    checkedAt: new Date().toISOString(),
    items,
    summary: buildPublishStatusSummary(items)
  };
}

async function ensureTunnelDnsRecords(accountId, token, tunnelId, mappings) {
  const expectedTarget = normalizeHostname(`${tunnelId}.cfargotunnel.com`);

  const items = await handleHostnames(accountId, token, mappings, async (hostname, zone, records) => {
    const state = inspectHostnameDnsState(hostname, zone, records, expectedTarget);
    const record = { type: "CNAME", name: hostname, content: expectedTarget, proxied: true, ttl: 1 };
    const published = (action, saved, message) => ({
      status: "published",
      action,
      zoneName: zone.name,
      dnsRecords: normalizeDnsRecords([saved], hostname),
      message
    });

    switch (state.status) {
      case "published":
        return { ...state, action: "unchanged" };
      case "missing_record":
        return published(
          "created",
          await createDnsRecord(zone.id, token, record),
          `已为「${hostname}」创建 CNAME，当前指向这个 Tunnel。`
        );
      case "published_warning":
        return published(
          "updated",
          await updateDnsRecord(zone.id, token, state.dnsRecords[0].id, record),
          `「${hostname}」已更新为指向当前 Tunnel，并启用 Proxied。`
        );
      case "record_mismatch":
        return published(
          "updated",
          await updateDnsRecord(zone.id, token, state.dnsRecords[0].id, record),
          `「${hostname}」原本指向了别的目标，现已更新为当前 Tunnel。`
        );
      default:
        return { ...state, action: "skipped" };
    }
  });

  return {
    tunnelId,
    expectedTarget,
    syncedAt: new Date().toISOString(),
    items,
    summary: buildPublishStatusSummary(items)
  };
}

/** Expiry date and permission names, as far as the token may read them itself. */
async function describeApiToken(token) {
  try {
    const { result } = await requestCloudflare("/user/tokens/verify", { token });
    const details = await requestCloudflare(`/user/tokens/${result.id}`, { token }).catch(() => null);
    const groups = (details?.result?.policies || []).flatMap((policy) => policy.permission_groups || []);
    return { expiresOn: result.expires_on || null, granted: [...new Set(groups.map((group) => group.name))] };
  } catch (_error) {
    return { expiresOn: null, granted: [] }; // Such as a token that belongs to the account, not to a user.
  }
}

/** Being refused says something about the token; a connection problem does not and is passed on. */
function asRefusal(error, explanation) {
  if (error.retryable || !error.status) {
    throw error;
  }
  return { ready: false, issue: `${explanation}（${error.message}）` };
}

async function checkTunnelManagement(accountId, token) {
  try {
    await requestCloudflare(`${tunnelPath(accountId)}?per_page=1`, { token });
  } catch (error) {
    return asRefusal(error, "无法读取 Tunnel 列表，请检查 Account ID 和 Token 的 Cloudflare Tunnel 权限");
  }
  const ready = await probeTunnelWriteCapability(accountId, token);
  if (ready) {
    return { ready };
  }
  return ready === false
    ? { ready, issue: "没有 Cloudflare Tunnel 的编辑权限，不能创建、修改或删除 Tunnel。" }
    : { ready, issue: "没能确认 Cloudflare Tunnel 的编辑权限，请稍后再测一次。" };
}

async function checkDnsPublishing(accountId, token) {
  let zone;
  try {
    [zone] = await listZones(accountId, token);
  } catch (error) {
    return asRefusal(error, "无法读取域名列表，需要 Zone 的读取权限");
  }
  if (!zone) {
    return { ready: false, issue: "这个 Token 看不到任何域名，请在它的 Zone Resources 里加入要使用的域名。" };
  }
  try {
    await listDnsRecords(zone.id, token, zone.name);
  } catch (error) {
    return asRefusal(error, `无法读取 ${zone.name} 的 DNS 记录，需要 DNS 的编辑权限`);
  }
  const ready = await probeDnsWriteCapability(zone.id, zone.name, token);
  if (ready) {
    return { ready };
  }
  return ready === false
    ? { ready, issue: "没有 DNS 的编辑权限，不能自动创建或更新 CNAME 记录。" }
    : { ready, issue: "没能确认 DNS 的编辑权限，请稍后再测一次。" };
}

/**
 * Which accounts a token belongs to, so that nobody has to look up an account ID.
 * Domains come first: reading them is a permission the panel needs anyway, while
 * the account list may take one more.
 */
async function findTokenAccounts(token) {
  const lookups = [
    async () => (await listZones("", token)).map((zone) => zone.account),
    async () => (await requestCloudflare("/accounts?per_page=50", { token })).result
  ];
  const refusals = [];
  for (const lookup of lookups) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const found = (await lookup()) || [];
      const accounts = new Map(found.filter((item) => item?.id).map(({ id, name }) => [id, { id, name: name || id }]));
      if (accounts.size) {
        return { accounts: [...accounts.values()], issue: null };
      }
    } catch (error) {
      refusals.push(asRefusal(error, "Cloudflare 没有接受这个 Token，请检查它是否复制完整、是否过期、有没有 Zone 的读取权限").issue);
    }
  }
  return {
    accounts: [],
    issue: refusals.length === lookups.length
      ? refusals[0]
      : "这个 Token 看不到任何域名，所以查不到它属于哪个账户。请检查它的 Zone 读取权限和域名范围，或者手动填写 Account ID。"
  };
}

function describeReadiness(tunnels, dns) {
  if (tunnels && dns) {
    return "Tunnel 管理和 DNS 发布都可用。";
  }
  if (tunnels) {
    return dns === null ? "可以管理 Tunnel，但没能确认 DNS 的编辑权限。" : "可以管理 Tunnel，但不能自动发布 DNS 记录。";
  }
  return tunnels === null ? "没能确认 Tunnel 的编辑权限，请稍后再测一次。" : "这个 Token 不能管理 Tunnel。";
}

/** What the token is good for, found out by trying: `ready` is true, false or null (unknown). */
async function testCloudflareCredentials({ accountId, apiToken }) {
  const [tunnels, dns, token] = await Promise.all([
    checkTunnelManagement(accountId, apiToken),
    checkDnsPublishing(accountId, apiToken),
    describeApiToken(apiToken)
  ]);
  return {
    valid: tunnels.ready === true && dns.ready === true,
    message: describeReadiness(tunnels.ready, dns.ready),
    ready: { tunnelManagement: tunnels.ready, dnsPublish: dns.ready },
    issues: [tunnels.issue, dns.issue].filter(Boolean),
    ...token
  };
}

module.exports = {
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
};
