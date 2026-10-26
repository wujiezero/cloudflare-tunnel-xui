import { reactive, computed, watch } from "vue";
import { useApi } from "./useApi.js";
import { useCloudflared } from "./useCloudflared.js";
import { getMappingsSignature, getTunnelHealth } from "../utils/formatters.js";

const PREFS_KEY = "cf_tunnel_xui.tunnelListPrefs";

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
  tunnelSelection: [],
  batchActionLoading: false
});

// Remember sort/filter between visits (per browser only).
watch(
  () => [state.tunnelStatusFilter, state.tunnelSort, state.tunnelSortOrder],
  ([filter, sort, order]) => {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify({ filter, sort, order })); } catch (_) {}
  }
);

const SORT_FIELDS = {
  name: (t) => (t.name || "").toLowerCase(),
  status: (t) => getTunnelHealth(t, runningIds()).rank,
  connections: (t) => Number(t.connections || 0),
  mappings: (t) => t.configuration?.mappings?.length || 0,
  createdAt: (t) => t.createdAt || ""
};

function runningIds() {
  return useCloudflared().runningTunnelIds.value;
}

function tunnelMatchesQuery(tunnel, q) {
  if (!q) return true;
  if ((tunnel.name || "").toLowerCase().includes(q)) return true;
  if ((tunnel.id || "").toLowerCase().includes(q)) return true;
  // The search box promises "名称或域名": also match route hostnames/services.
  return (tunnel.configuration?.mappings || []).some((m) =>
    (m.hostname || "").toLowerCase().includes(q) || (m.service || "").toLowerCase().includes(q)
  );
}

const searchedTunnels = computed(() => {
  const q = state.tunnelSearch.trim().toLowerCase();
  return state.tunnels.filter((t) => tunnelMatchesQuery(t, q));
});

const statusCounts = computed(() => {
  const running = runningIds();
  let online = 0;
  for (const t of searchedTunnels.value) {
    if (getTunnelHealth(t, running).online) online += 1;
  }
  return { all: searchedTunnels.value.length, online, offline: searchedTunnels.value.length - online };
});

const filteredTunnels = computed(() => {
  const running = runningIds();
  let list = searchedTunnels.value;

  if (state.tunnelStatusFilter === "online") {
    list = list.filter((t) => getTunnelHealth(t, running).online);
  } else if (state.tunnelStatusFilter === "offline") {
    list = list.filter((t) => !getTunnelHealth(t, running).online);
  }

  const read = SORT_FIELDS[state.tunnelSort] || SORT_FIELDS.name;
  const dir = state.tunnelSortOrder === "asc" ? 1 : -1;
  return [...list].sort((a, b) => {
    const va = read(a);
    const vb = read(b);
    if (va < vb) return -1 * dir;
    if (va > vb) return 1 * dir;
    return 0;
  });
});

let loadInFlight = null;

export function useTunnels() {
  const { api, notify } = useApi();

  function ensureTunnelUi(tunnel) {
    if (!tunnel.ui) {
      tunnel.ui = {
        mappingDirty: false,
        originTests: {},
        mappingSignature: "",
        publishStatus: null,
        publishStatusLoading: false,
        publishStatusError: ""
      };
    }
    if (!tunnel.ui.originTests) tunnel.ui.originTests = {};

    if (Array.isArray(tunnel.configuration?.mappings)) {
      tunnel.configuration.mappings = tunnel.configuration.mappings.map((m) => ({
        ...m,
        originRequest: {
          noTLSVerify: Boolean(m?.originRequest?.noTLSVerify),
          disableChunkedEncoding: Boolean(m?.originRequest?.disableChunkedEncoding),
          http2Origin: Boolean(m?.originRequest?.http2Origin)
        }
      }));
    }
    return tunnel;
  }

  // Update existing tunnel objects in place so background refreshes keep
  // object identity (list animations, open editor drawer) and never clobber
  // routes that are being edited (`ui.editing` is set by the drawer).
  function mergeTunnels(items) {
    const byId = new Map(state.tunnels.map((t) => [t.id, t]));
    return items.map((item) => {
      const current = byId.get(item.id);
      if (!current) return ensureTunnelUi(item);
      const { configuration, ...rest } = item;
      Object.assign(current, rest);
      if (!current.ui?.editing) {
        current.configuration = configuration;
        ensureTunnelUi(current);
      }
      return current;
    });
  }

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
        state.tunnels = mergeTunnels(payload.items || []);
        state.loadError = "";
        state.lastLoadedAt = Date.now();
        const known = new Set(state.tunnels.map((t) => t.id));
        state.tunnelSelection = state.tunnelSelection.filter((id) => known.has(id));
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

  async function createTunnel(form) {
    const payload = await api("/api/tunnels", {
      method: "POST",
      body: JSON.stringify({ name: form.name, tunnelSecret: form.tunnelSecret || undefined })
    });
    await loadTunnels({ silent: true });
    notify("Tunnel 创建成功");
    return payload;
  }

  async function deleteTunnel(tunnelId) {
    await api(`/api/tunnels/${encodeURIComponent(tunnelId)}`, {
      method: "DELETE"
    });
    const idx = state.tunnels.findIndex((t) => t.id === tunnelId);
    if (idx !== -1) state.tunnels.splice(idx, 1);
    const selIdx = state.tunnelSelection.indexOf(tunnelId);
    if (selIdx !== -1) state.tunnelSelection.splice(selIdx, 1);
    notify("Tunnel 已删除", "info");
  }

  async function exportTunnels() {
    const response = await fetch("/api/tunnels/export", {
      credentials: "same-origin"
    });
    if (!response.ok) {
      const err = await response.json().catch(() => ({ message: "导出失败" }));
      throw new Error(err.message);
    }
    const blob = await response.blob();
    const disposition = response.headers.get("content-disposition") || "";
    const filename = /filename="?([^";]+)"?/.exec(disposition)?.[1] || "cloudflare-tunnels-export.json";
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    // iOS Safari reads the blob asynchronously; revoking immediately can
    // cancel the download sheet.
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    notify("Tunnel 配置已导出");
  }

  async function importTunnels(jsonStr) {
    if (!jsonStr.trim()) {
      notify("请粘贴或选择要导入的 JSON 数据。", "warning");
      return null;
    }
    let importData;
    try {
      importData = JSON.parse(jsonStr);
    } catch (_) {
      notify("JSON 格式无效，请检查后再试。", "error");
      return null;
    }
    const result = await api("/api/tunnels/import", {
      method: "POST",
      body: JSON.stringify(importData),
      timeout: 120000
    });
    const msg = `导入完成：新建 ${result.created || 0} 个，更新 ${result.updated || 0} 个` +
      (result.errors?.length ? `，${result.errors.length} 个失败` : "");
    notify(msg, result.errors?.length ? "warning" : "success");
    await loadTunnels({ silent: true });
    return result;
  }

  async function batchAction(action, ids = [...state.tunnelSelection]) {
    if (!ids.length) return null;
    state.batchActionLoading = true;
    try {
      const result = await api("/api/tunnels/batch", {
        method: "POST",
        body: JSON.stringify({ action, tunnelIds: ids }),
        timeout: 120000
      });
      const failures = (result.results || []).filter((item) => !item.success);
      const failedText = failures.length
        ? `，${failures.length} 个失败（${failures[0].error}${failures.length > 1 ? " 等" : ""}）`
        : "";
      notify(`批量操作完成：${result.success || 0} 个成功${failedText}`, failures.length ? "warning" : "success");
      await loadTunnels({ silent: true });
      state.tunnelSelection = failures.map((item) => item.tunnelId);
      return result;
    } finally {
      state.batchActionLoading = false;
    }
  }

  function toggleTunnelSelection(tunnelId) {
    const idx = state.tunnelSelection.indexOf(tunnelId);
    if (idx === -1) {
      state.tunnelSelection.push(tunnelId);
    } else {
      state.tunnelSelection.splice(idx, 1);
    }
  }

  function toggleAllFiltered() {
    const allIds = filteredTunnels.value.map((t) => t.id);
    const allSelected = allIds.every((id) => state.tunnelSelection.includes(id));
    if (allSelected) {
      state.tunnelSelection = state.tunnelSelection.filter((id) => !allIds.includes(id));
    } else {
      const existing = new Set(state.tunnelSelection);
      for (const id of allIds) {
        if (!existing.has(id)) state.tunnelSelection.push(id);
      }
    }
  }

  function clearTunnelSelection() {
    state.tunnelSelection = [];
  }

  async function saveMappings(tunnel, mappings) {
    const payload = await api(`/api/tunnels/${encodeURIComponent(tunnel.id)}/configuration`, {
      method: "PUT",
      body: JSON.stringify({ mappings }),
      timeout: 60000
    });
    const configuration = payload.configuration || payload;
    tunnel.configuration = configuration;
    ensureTunnelUi(tunnel);
    tunnel.ui.mappingDirty = false;
    tunnel.ui.originTests = {};
    tunnel.ui.mappingSignature = getMappingsSignature(configuration.mappings || []);
    return payload.dnsSync || null;
  }

  async function checkPublishStatus(tunnelId) {
    return api(`/api/tunnels/${encodeURIComponent(tunnelId)}/publish-status`, { timeout: 60000 });
  }

  async function syncDns(tunnelId) {
    return api(`/api/tunnels/${encodeURIComponent(tunnelId)}/dns-sync`, { method: "POST", timeout: 60000 });
  }

  async function testOrigin(tunnelId, service, originRequest) {
    return api(`/api/tunnels/${encodeURIComponent(tunnelId)}/origin-test`, {
      method: "POST",
      body: JSON.stringify({ service, originRequest })
    });
  }

  return {
    state,
    filteredTunnels,
    statusCounts,
    loadTunnels,
    ensureTunnelsLoaded,
    createTunnel,
    deleteTunnel,
    exportTunnels,
    importTunnels,
    batchAction,
    toggleTunnelSelection,
    toggleAllFiltered,
    clearTunnelSelection,
    ensureTunnelUi,
    saveMappings,
    checkPublishStatus,
    syncDns,
    testOrigin
  };
}
