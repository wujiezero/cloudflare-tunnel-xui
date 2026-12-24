// Routes ("mappings") as the editor handles them.
// Pure and without imports, so that the unit tests can load this file directly.

/** origin settings with a switch in the editor; everything else is kept as it is. */
const EDITOR_SWITCHES = ["noTLSVerify", "disableChunkedEncoding", "http2Origin"];

const HOSTNAME = /^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,63}|xn--[a-z0-9-]{1,59})$/i;
const SERVICE = /^(https?|tcp|ssh|rdp|smb|unix|unix\+tls|http_status):\S+$|^(hello_world|hello-world|bastion|socks-proxy)$/i;
const EMPTY_SERVICE = /^((https?|tcp):\/\/)?$/i;

export function normalizeMapping(mapping) {
  const originRequest = { ...mapping?.originRequest };
  for (const name of EDITOR_SWITCHES) {
    originRequest[name] = Boolean(originRequest[name]);
  }
  return {
    hostname: String(mapping?.hostname || "").trim(),
    service: String(mapping?.service || "").trim(),
    path: String(mapping?.path || "").trim(),
    originRequest
  };
}

/** A row that was added but not filled in yet. */
function isBlank(row) {
  return !row.hostname && !row.path && EMPTY_SERVICE.test(row.service);
}

/** What gets saved: cleaned rows, without those that are still blank. */
export function cleanMappings(mappings) {
  return (mappings || []).map(normalizeMapping).filter((row) => !isBlank(row));
}

/** Comparable text form, to find out whether anything was edited. */
export function serializeMappings(mappings) {
  return JSON.stringify(cleanMappings(mappings));
}

/** Names of origin settings the editor has no control for. */
export function listOtherSettings(mapping) {
  return Object.keys(mapping?.originRequest || {}).filter((name) => !EDITOR_SWITCHES.includes(name));
}

function covers(earlier, later) {
  if (earlier.path && earlier.path !== later.path) {
    return false;
  }
  const [a, b] = [earlier.hostname.toLowerCase(), later.hostname.toLowerCase()];
  return a === b || (a.startsWith("*.") && b.endsWith(a.slice(1)));
}

/**
 * Problems per row, by index: `error` prevents saving, `shadowedBy` is the index
 * of an earlier route that already matches everything this one would.
 */
export function checkMappings(mappings) {
  const rows = (mappings || []).map(normalizeMapping);
  return rows.map((row, index) => {
    if (isBlank(row)) {
      return {};
    }
    if (!row.hostname) {
      return { error: "请填写公网域名" };
    }
    if (!HOSTNAME.test(row.hostname)) {
      return { error: "域名格式不正确，例如 app.example.com" };
    }
    if (EMPTY_SERVICE.test(row.service)) {
      return { error: "请填写本地服务地址" };
    }
    if (!SERVICE.test(row.service)) {
      return { error: "服务地址需包含协议，例如 http://localhost:8080" };
    }
    const shadowedBy = rows.slice(0, index).findIndex((earlier) => earlier.hostname && covers(earlier, row));
    if (shadowedBy < 0) {
      return {};
    }
    const { hostname, path } = rows[shadowedBy];
    return hostname.toLowerCase() === row.hostname.toLowerCase() && path === row.path
      ? { error: "与上方的路由重复（相同域名与路径）" }
      : { shadowedBy };
  });
}
