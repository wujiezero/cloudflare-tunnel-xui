import { computed, reactive, watch } from "vue";
import { useApi } from "./useApi.js";
import { useCloudflared } from "./useCloudflared.js";
import { getTunnelHealth } from "../utils/connectors.js";

// The tunnels of the Cloudflare account with their routes, and how the list of
// them is searched, filtered, sorted and selected.

const PREFS_KEY = "cf_tunnel_xui.tunnelListPrefs";
const DNS_TIMEOUT_MS = 60000; // one lookup per hostname
const BATCH_TIMEOUT_MS = 120000;

const { api, notify } = useApi();
const { connectorFor } = useCloudflared();

function readPrefs() {
  try {
    return JSON.parse(localStorage.getItem(PREFS_KEY) || "{}") || {};
  } catch (_) {
    return {};
  }
}

const prefs = readPrefs();

const state = reactive({
  tunnels: [],
  tunnelsLoading: false,
  // null = unknown yet, false = Cloudflare credentials missing.
  configured: null,
  loadError: "",
  lastLoadedAt: 0,
  tunnelSearch: "",
  tunnelStatusFilter: ["all", "online", "offline"].includes(prefs.filter) ? prefs.filter : "all",
  tunnelSort: prefs.sort || "name",
  tunnelSortOrder: prefs.order === "desc" ? "desc" : "asc",
  tunnelSelection: []
});

// Remember sort/filter between visits (per browser only).
watch(
  () => [state.tunnelStatusFilter, state.tunnelSort, state.tunnelSortOrder],
  ([filter, sort, order]) => {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify({ filter, sort, order })); } catch (_) {}
  }
);

const healthById = computed(
  () => new Map(state.tunnels.map((tunnel) => [tunnel.id, getTunnelHealth(tunnel, connectorFor(tunnel.id))]))
);
const onlineCount = computed(() => [...healthById.value.values()].filter((health) => health.online).length);

function healthOf(tunnelId) {
  return healthById.value.get(tunnelId) || getTunnelHealth(null, connectorFor(tunnelId));
}

const SORT_FIELDS = {
  name: (tunnel) => (tunnel.name || "").toLowerCase(),
  status: (tunnel) => healthOf(tunnel.id).rank,
  connections: (tunnel) => healthOf(tunnel.id).connections,
  mappings: (tunnel) => tunnel.configuration?.mappings?.length || 0,
  createdAt: (tunnel) => tunnel.createdAt || ""
};

const searchedTunnels = computed(() => {
  const query = state.tunnelSearch.trim().toLowerCase();
  if (!query) return state.tunnels;
  return state.tunnels.filter((tunnel) => {
    const routes = (tunnel.configuration?.mappings || []).flatMap((mapping) => [mapping.hostname, mapping.service]);
    return [tunnel.name, tunnel.id, ...routes].some((text) => (text || "").toLowerCase().includes(query));
  });
});

const statusCounts = computed(() => {
  const all = searchedTunnels.value.length;
  const online = searchedTunnels.value.filter((tunnel) => healthOf(tunnel.id).online).length;
  return { all, online, offline: all - online };
});

const filteredTunnels = computed(() => {
  const wanted = { online: true, offline: false }[state.tunnelStatusFilter];
  const read = SORT_FIELDS[state.tunnelSort] || SORT_FIELDS.name;
  const direction = state.tunnelSortOrder === "asc" ? 1 : -1;
  return searchedTunnels.value
    .filter((tunnel) => wanted === undefined || healthOf(tunnel.id).online === wanted)
    .sort((a, b) => {
      const [left, right] = [read(a), read(b)];
      if (left === right) return SORT_FIELDS.name(a).localeCompare(SORT_FIELDS.name(b));
      return left < right ? -direction : direction;
    });
});

// ------------------------------------------------------------------- loading

let loadInFlight = null;

/**
 * Loads the tunnel list. Concurrent callers share one request.
 * `silent` (background refresh) keeps the current list on failure and
 * never toggles the skeleton.
 */
function loadTunnels({ silent = false } = {}) {
  if (loadInFlight) return loadInFlight;
  if (!silent) state.tunnelsLoading = true;
  loadInFlight = (async () => {
    try {
      const payload = await api("/api/tunnels");
      state.configured = payload.configured !== false;
      // Existing objects are updated in place: the list keeps its rows, an open editor its tunnel.
      const known = new Map(state.tunnels.map((tunnel) => [tunnel.id, tunnel]));
      state.tunnels = (payload.items || []).map((item) =>
        known.has(item.id) ? Object.assign(known.get(item.id), item) : item
      );
      const ids = new Set(state.tunnels.map((tunnel) => tunnel.id));
      state.tunnelSelection = state.tunnelSelection.filter((id) => ids.has(id));
      state.loadError = "";
      state.lastLoadedAt = Date.now();
    } catch (error) {
      if (error.status === 401) return;
      state.loadError = error.message || "Tunnel 列表加载失败";
      if (!silent) {
        notify(state.loadError, "error");
      }
    } finally {
      state.tunnelsLoading = false;
      loadInFlight = null;
    }
  })();
  return loadInFlight;
}

/** For view mounts: reuse a list fetched moments ago (e.g. by app hydration). */
function ensureTunnelsLoaded(maxAgeMs = 15000) {
  if (state.lastLoadedAt && Date.now() - state.lastLoadedAt < maxAgeMs) {
    return Promise.resolve();
  }
  return loadTunnels();
}

function findTunnel(tunnelId) {
  return state.tunnels.find((tunnel) => tunnel.id === tunnelId) || null;
}

function tunnelUrl(tunnelId, suffix = "") {
  return `/api/tunnels/${encodeURIComponent(tunnelId)}${suffix}`;
}

// ------------------------------------------------------------------- changes

async function createTunnel({ name, tunnelSecret }) {
  const tunnel = await api("/api/tunnels", {
    method: "POST",
    body: JSON.stringify({ name, tunnelSecret: tunnelSecret || undefined })
  });
  await loadTunnels({ silent: true });
  notify("Tunnel 创建成功");
  return tunnel;
}

async function renameTunnel(tunnelId, name) {
  await api(tunnelUrl(tunnelId), { method: "PUT", body: JSON.stringify({ name }) });
  const tunnel = findTunnel(tunnelId);
  if (tunnel) tunnel.name = name;
}

async function deleteTunnel(tunnelId) {
  await api(tunnelUrl(tunnelId), { method: "DELETE" });
  state.tunnels = state.tunnels.filter((tunnel) => tunnel.id !== tunnelId);
  state.tunnelSelection = state.tunnelSelection.filter((id) => id !== tunnelId);
}

/** Returns { configuration, dnsSync } as saved by Cloudflare. */
async function saveMappings(tunnelId, mappings) {
  const result = await api(tunnelUrl(tunnelId, "/configuration"), {
    method: "PUT",
    body: JSON.stringify({ mappings }),
    timeout: DNS_TIMEOUT_MS
  });
  const tunnel = findTunnel(tunnelId);
  if (tunnel) tunnel.configuration = result.configuration;
  return result;
}

function checkPublishStatus(tunnelId) {
  return api(tunnelUrl(tunnelId, "/publish-status"), { timeout: DNS_TIMEOUT_MS });
}

function syncDns(tunnelId) {
  return api(tunnelUrl(tunnelId, "/dns-sync"), { method: "POST", timeout: DNS_TIMEOUT_MS });
}

function testOrigin(tunnelId, { service, originRequest }) {
  return api(tunnelUrl(tunnelId, "/origin-test"), {
    method: "POST",
    body: JSON.stringify({ service, originRequest })
  });
}

/** Does one thing for several tunnels. Returns a result per tunnel; failed ones stay selected. */
async function batchAction(action, ids, { force = false } = {}) {
  const { results } = await api("/api/tunnels/batch", {
    method: "POST",
    body: JSON.stringify({ action, tunnelIds: ids, force }),
    timeout: BATCH_TIMEOUT_MS
  });
  await loadTunnels({ silent: true });
  state.tunnelSelection = results.filter((item) => !item.success).map((item) => item.tunnelId);
  return results;
}

// ---------------------------------------------------------- export and import

async function exportTunnels() {
  const response = await fetch("/api/tunnels/export", { credentials: "same-origin" });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(payload?.message || "导出失败");
  }
  const disposition = response.headers.get("content-disposition") || "";
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = /filename="?([^";]+)"?/.exec(disposition)?.[1] || "cloudflare-tunnels-export.json";
  document.body.append(link);
  link.click();
  link.remove();
  // iOS Safari reads the blob asynchronously; revoking immediately can
  // cancel the download sheet.
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/** Returns { created, updated, skippedRoutes, errors: [{ name, message }] }. */
async function importTunnels(json) {
  let data;
  try {
    data = JSON.parse(json);
  } catch (_) {
    throw new Error("内容不是有效的 JSON，请检查后再试。");
  }
  const result = await api("/api/tunnels/import", {
    method: "POST",
    body: JSON.stringify(data),
    timeout: BATCH_TIMEOUT_MS
  });
  await loadTunnels({ silent: true });
  return result;
}

// ----------------------------------------------------------------- selection

function toggleTunnelSelection(tunnelId) {
  state.tunnelSelection = state.tunnelSelection.includes(tunnelId)
    ? state.tunnelSelection.filter((id) => id !== tunnelId)
    : [...state.tunnelSelection, tunnelId];
}

function toggleAllFiltered() {
  const shown = filteredTunnels.value.map((tunnel) => tunnel.id);
  const others = state.tunnelSelection.filter((id) => !shown.includes(id));
  const allSelected = shown.every((id) => state.tunnelSelection.includes(id));
  state.tunnelSelection = allSelected ? others : [...others, ...shown];
}

function clearTunnelSelection() {
  state.tunnelSelection = [];
}

export function useTunnels() {
  return {
    state,
    filteredTunnels,
    statusCounts,
    onlineCount,
    healthOf,
    findTunnel,
    loadTunnels,
    ensureTunnelsLoaded,
    createTunnel,
    renameTunnel,
    deleteTunnel,
    saveMappings,
    checkPublishStatus,
    syncDns,
    testOrigin,
    batchAction,
    exportTunnels,
    importTunnels,
    toggleTunnelSelection,
    toggleAllFiltered,
    clearTunnelSelection
  };
}
