import { computed, reactive } from "vue";
import { ElMessageBox } from "element-plus";
import { useApi } from "./useApi.js";
import { parseMetricsText, mergeLineSnapshots } from "../utils/formatters.js";

const POLL_INTERVAL_MS = 5000;
const METRICS_HISTORY_LIMIT = 30;

const state = reactive({
  cloudflared: {
    binaryPath: "",
    binaryExists: false,
    binaryVersion: "",
    processCount: 0,
    runningCount: 0,
    processes: [],
    statusHint: ""
  },
  statusLoaded: false,
  selectedRuntimeTunnelId: null,
  runtimeLogDisplay: "等待状态刷新...",
  runtimeViewerMode: "logs",
  runtimeViewerTunnelId: null,
  runtimeLogLines: [],
  runtimeMetricsHistory: [],
  runtimeMetricsLastPayload: "",
  lastRuntimeRefreshAt: null,
  pollFailCount: 0
});

const runningTunnelIds = computed(() => new Set(
  (state.cloudflared.processes || []).filter((p) => p.running).map((p) => p.tunnelId)
));

// Chained timeouts instead of setInterval: /status shells out to `ps` for
// external process discovery, so a slow response must never overlap the next.
let pollTimer = null;
let polling = false;
let refreshInFlight = null;

export function useCloudflared() {
  const { api, notify } = useApi();

  function ensureSelectedProcess() {
    if (!state.cloudflared.processes.length) {
      state.selectedRuntimeTunnelId = null;
      state.runtimeLogDisplay = state.cloudflared.statusHint || "等待状态刷新...";
      return;
    }
    const exists = state.cloudflared.processes.find(
      (p) => p.tunnelId === state.selectedRuntimeTunnelId
    );
    if (!exists) {
      const running = state.cloudflared.processes.find((p) => p.running);
      state.selectedRuntimeTunnelId = running?.tunnelId || state.cloudflared.processes[0].tunnelId;
    }
    syncRuntimeLogDisplay();
  }

  function syncRuntimeLogDisplay() {
    const proc = state.cloudflared.processes.find(
      (p) => p.tunnelId === state.selectedRuntimeTunnelId
    );
    if (proc?.running) {
      state.runtimeLogDisplay = state.runtimeLogLines.length ? "" : "等待日志输出...";
    } else if (proc && !proc.running) {
      state.runtimeLogDisplay = state.runtimeLogLines.length ? "" : "当前进程已停止，历史日志已清除。";
    } else {
      state.runtimeLogDisplay = state.cloudflared.statusHint || "等待状态刷新...";
    }
  }

  function resetRuntimeViewer({ tunnelId, mode } = {}) {
    state.runtimeViewerTunnelId = tunnelId || null;
    state.runtimeViewerMode = mode || "logs";
    state.runtimeLogLines = [];
    state.runtimeMetricsHistory = [];
    state.runtimeMetricsLastPayload = "";
    state.runtimeLogDisplay = "等待状态刷新...";
  }

  function refreshRuntimeStatus() {
    if (refreshInFlight) return refreshInFlight;
    refreshInFlight = (async () => {
      try {
        state.cloudflared = await api("/api/cloudflared/status");
        state.lastRuntimeRefreshAt = new Date().toISOString();
        state.statusLoaded = true;
        state.pollFailCount = 0;
        ensureSelectedProcess();
      } catch (error) {
        if (error.status === 401) return;
        state.pollFailCount += 1;
        if (state.pollFailCount === 3) {
          notify("状态轮询连续失败，请检查服务连接是否正常", "warning");
        }
      } finally {
        refreshInFlight = null;
      }
    })();
    return refreshInFlight;
  }

  function scheduleNextPoll() {
    clearTimeout(pollTimer);
    if (!polling) return;
    // Back off while the server is unreachable instead of hammering it.
    const delay = POLL_INTERVAL_MS * Math.min(1 + state.pollFailCount, 6);
    pollTimer = setTimeout(async () => {
      await refreshRuntimeStatus();
      scheduleNextPoll();
    }, delay);
  }

  function startPolling() {
    if (polling) return;
    polling = true;
    scheduleNextPoll();
  }

  function stopPolling() {
    polling = false;
    clearTimeout(pollTimer);
    pollTimer = null;
  }

  async function refreshCurrentRuntimeViewer(options = {}) {
    if (state.runtimeViewerMode === "metrics") {
      return refreshSelectedMetrics(options);
    }
    return refreshSelectedLogs(options);
  }

  async function refreshSelectedLogs(options = {}) {
    const activeTunnelId = state.selectedRuntimeTunnelId;
    if (!activeTunnelId) {
      state.runtimeLogDisplay = state.cloudflared.statusHint || "等待状态刷新...";
      return;
    }

    if (!options.silent) syncRuntimeLogDisplay();

    try {
      const payload = await api(`/api/tunnels/${encodeURIComponent(activeTunnelId)}/logs`);
      if (state.selectedRuntimeTunnelId !== activeTunnelId || state.runtimeViewerMode !== "logs") return;

      const nextLines = Array.isArray(payload.recentLogs) ? payload.recentLogs : [];
      state.runtimeLogLines = mergeLineSnapshots(state.runtimeLogLines, nextLines);
      state.runtimeLogDisplay = state.runtimeLogLines.length ? "" : "当前进程暂时没有日志输出。";
    } catch (error) {
      if (state.selectedRuntimeTunnelId === activeTunnelId && state.runtimeViewerMode === "logs") {
        state.runtimeLogDisplay = error.message;
      }
    }
  }

  async function refreshSelectedMetrics() {
    const activeTunnelId = state.selectedRuntimeTunnelId;
    if (!activeTunnelId) return;

    try {
      const payload = await api(`/api/tunnels/${encodeURIComponent(activeTunnelId)}/metrics`);
      if (state.selectedRuntimeTunnelId !== activeTunnelId || state.runtimeViewerMode !== "metrics") return;

      const metricsText = typeof payload === "string" ? payload : JSON.stringify(payload);
      if (metricsText && metricsText !== state.runtimeMetricsLastPayload) {
        state.runtimeMetricsLastPayload = metricsText;
        state.runtimeMetricsHistory = [
          ...state.runtimeMetricsHistory,
          { time: Date.now(), tunnelId: activeTunnelId, parsed: parseMetricsText(metricsText) }
        ].slice(-METRICS_HISTORY_LIMIT);
      }
      state.runtimeLogDisplay = "";
    } catch (error) {
      if (state.selectedRuntimeTunnelId === activeTunnelId && state.runtimeViewerMode === "metrics") {
        state.runtimeLogDisplay = `无法获取 Metrics: ${error.message}`;
      }
    }
  }

  async function startTunnel(tunnelId, { force = false } = {}) {
    try {
      await api(`/api/tunnels/${encodeURIComponent(tunnelId)}/start${force ? "?force=true" : ""}`, {
        method: "POST",
        // Start waits for cloudflared to boot and fetches the run token.
        timeout: 60000
      });
      state.selectedRuntimeTunnelId = tunnelId;
      await refreshRuntimeStatus();
      notify("Tunnel 已启动");
      return true;
    } catch (error) {
      if (error.status === 409) {
        try {
          await ElMessageBox.confirm(error.message, "确认接管 Tunnel", {
            confirmButtonText: "确认接管",
            cancelButtonText: "取消",
            type: "warning",
            customClass: "panel-confirm"
          });
        } catch (_) {
          return false; // user cancelled
        }
        return startTunnel(tunnelId, { force: true });
      }
      notify(error.message, "error");
      return false;
    }
  }

  async function stopTunnel(tunnelId) {
    try {
      await api(`/api/tunnels/${encodeURIComponent(tunnelId)}/stop`, { method: "POST" });
      if (state.selectedRuntimeTunnelId === tunnelId) {
        state.selectedRuntimeTunnelId = null;
      }
      await refreshRuntimeStatus();
      notify("Tunnel 已停止", "info");
      return true;
    } catch (error) {
      notify(error.message, "error");
      return false;
    }
  }

  function openTunnelLogs(tunnel) {
    if (state.runtimeViewerTunnelId !== tunnel.id) {
      resetRuntimeViewer({ tunnelId: tunnel.id, mode: "logs" });
    } else {
      state.runtimeViewerMode = "logs";
    }
    state.selectedRuntimeTunnelId = tunnel.id;
    syncRuntimeLogDisplay();
  }

  function processFor(tunnelId) {
    return (state.cloudflared.processes || []).find((p) => p.tunnelId === tunnelId) || null;
  }

  return {
    state,
    runningTunnelIds,
    processFor,
    refreshRuntimeStatus,
    startPolling,
    stopPolling,
    refreshCurrentRuntimeViewer,
    refreshSelectedLogs,
    refreshSelectedMetrics,
    startTunnel,
    stopTunnel,
    openTunnelLogs,
    resetRuntimeViewer
  };
}
