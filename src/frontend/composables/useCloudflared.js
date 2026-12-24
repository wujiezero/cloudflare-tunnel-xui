import { computed, reactive, watch } from "vue";
import { useApi } from "./useApi.js";
import { isActive, isSettling } from "../utils/connectors.js";

// What runs on this host, as the panel's backend sees it: the cloudflared
// executable, an upgrade in progress, and one connector per tunnel.

const IDLE_POLL_MS = 5000;
const BUSY_POLL_MS = 1200;

const { api, notify } = useApi();

const state = reactive({
  loaded: false,
  failedPolls: 0,
  binary: {
    state: "unknown", // unknown | ready | missing | broken
    version: "",
    error: "",
    download: null,
    latestVersion: "",
    latestCheckedAt: null,
    updateAvailable: false
  },
  upgrade: null,
  connectors: [],
  // What the user asked for and is still being done: { [tunnelId]: "start" | "stop" | "restart" }
  pending: {}
});

const connectorsById = computed(() => new Map(state.connectors.map((item) => [item.tunnelId, item])));
const activeConnectors = computed(() => state.connectors.filter(isActive));
const connectedCount = computed(
  () => state.connectors.filter((item) => ["connected", "running"].includes(item.state)).length
);
/** All connectors in one dot and a few words, for the sidebar and the top bar. */
const connectorSummary = computed(() => {
  const active = activeConnectors.value.length;
  const connected = connectedCount.value;
  if (!active) return { level: "idle", text: "未运行", connected };
  return connected === active
    ? { level: "ok", text: `${active} 个已连接`, connected }
    : { level: "warn", text: `${connected} / ${active} 个已连接`, connected };
});
/** Something will change within seconds, so look more often. */
const busy = computed(
  () =>
    Boolean(state.upgrade?.active || state.binary.download) ||
    Object.keys(state.pending).length > 0 ||
    state.connectors.some(isSettling)
);

let refreshInFlight = null;

async function loadStatus() {
  try {
    const { binary, upgrade, processes } = await api("/api/cloudflared/status");
    Object.assign(state, { binary, upgrade, connectors: processes, loaded: true, failedPolls: 0 });
  } catch (error) {
    if (error.status === 401) return;
    state.failedPolls += 1;
    if (state.failedPolls === 3) {
      notify("连续几次没有取到运行状态，请检查面板服务是否正常", "warning");
    }
  } finally {
    refreshInFlight = null;
  }
}

/** Callers share a request that is under way; `fresh` asks for one that starts now. */
async function refreshStatus({ fresh = false } = {}) {
  if (fresh) await refreshInFlight;
  refreshInFlight ??= loadStatus();
  return refreshInFlight;
}

// Chained timeouts instead of setInterval: a slow response must never overlap the next one.
let polling = false;
let pollTimer = null;

function schedulePoll() {
  clearTimeout(pollTimer);
  if (!polling) return;
  // Back off while the server cannot be reached instead of hammering it.
  const delay = state.failedPolls
    ? IDLE_POLL_MS * Math.min(1 + state.failedPolls, 6)
    : busy.value ? BUSY_POLL_MS : IDLE_POLL_MS;
  pollTimer = setTimeout(async () => {
    await refreshStatus();
    schedulePoll();
  }, delay);
}

function startPolling() {
  if (polling) return;
  polling = true;
  schedulePoll();
}

function stopPolling() {
  polling = false;
  clearTimeout(pollTimer);
}

// Do not sit out the rest of a long interval when something starts to happen.
watch(busy, schedulePoll);

function connectorFor(tunnelId) {
  return connectorsById.value.get(tunnelId) || null;
}

export function useCloudflared() {
  return {
    state,
    activeConnectors,
    connectedCount,
    connectorSummary,
    connectorFor,
    refreshStatus,
    startPolling,
    stopPolling
  };
}
