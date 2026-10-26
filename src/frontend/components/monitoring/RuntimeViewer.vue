<template>
  <el-dialog
    v-model="visible"
    title="运行时监控"
    width="820px"
    append-to-body
    destroy-on-close
    class="panel-dialog runtime-dialog"
  >
    <template v-if="cfState.selectedRuntimeTunnelId && selectedProcess">
      <!-- Process selection tabs -->
      <div class="process-tabs scroll-x" role="tablist" aria-label="连接器进程">
        <button
          v-for="p in cfState.cloudflared.processes"
          :key="p.tunnelId"
          type="button"
          role="tab"
          class="process-tab"
          :class="{ active: p.tunnelId === cfState.selectedRuntimeTunnelId }"
          :aria-selected="p.tunnelId === cfState.selectedRuntimeTunnelId"
          @click="selectProcess(p.tunnelId)"
        >
          <span class="status-dot" :class="p.running ? 'ok' : 'idle'"></span>
          {{ p.tunnelName || p.tunnelId?.slice(0, 8) }}
          <span v-if="p.source === 'external'" class="process-tag">外部</span>
        </button>
      </div>

      <div class="process-summary mono">
        <span>{{ selectedProcess.running ? `PID ${selectedProcess.pid}` : "未运行" }}</span>
        <span v-if="selectedProcess.startedAt && selectedProcess.running">已运行 {{ formatDuration(selectedProcess.startedAt, now) }}</span>
        <span v-if="selectedProcess.hostnames?.length">{{ selectedProcess.hostnames.length }} 个域名</span>
      </div>

      <!-- Mode switch + controls -->
      <div class="viewer-controls">
        <div class="segmented mode-switch" role="tablist">
          <button
            type="button"
            role="tab"
            class="segmented-btn"
            :class="{ active: cfState.runtimeViewerMode === 'logs' }"
            @click="cfState.runtimeViewerMode = 'logs'"
          ><el-icon><Document /></el-icon>日志</button>
          <button
            type="button"
            role="tab"
            class="segmented-btn"
            :class="{ active: cfState.runtimeViewerMode === 'metrics' }"
            @click="cfState.runtimeViewerMode = 'metrics'"
          ><el-icon><TrendCharts /></el-icon>指标</button>
        </div>

        <div class="viewer-actions">
          <template v-if="cfState.runtimeViewerMode === 'logs'">
            <select v-model="levelFilter" class="native-select level-select" aria-label="日志级别">
              <option value="all">全部级别</option>
              <option value="warn">警告及以上</option>
              <option value="err">仅错误</option>
            </select>
            <select
              v-model.number="logRefreshInterval"
              class="native-select runtime-refresh-select"
              aria-label="日志刷新间隔"
              @change="handleLogRefreshIntervalChange"
            >
              <option v-for="option in LOG_REFRESH_OPTIONS" :key="option.value" :value="option.value">
                {{ option.value ? `每 ${option.label}` : option.label }}
              </option>
            </select>
            <button
              type="button"
              class="icon-button runtime-log-autoscroll"
              :class="{ active: logAutoScroll }"
              :aria-pressed="logAutoScroll"
              :title="logAutoScroll ? '跟随底部（点击暂停）' : '已暂停滚动（点击跟随）'"
              @click="toggleAutoScroll"
            >
              <el-icon><component :is="logAutoScroll ? 'Bottom' : 'VideoPause'" /></el-icon>
            </button>
            <button type="button" class="icon-button" title="复制日志" aria-label="复制日志" @click="copyLogs">
              <el-icon><CopyDocument /></el-icon>
            </button>
            <button type="button" class="icon-button" title="清除日志" aria-label="清除日志" :disabled="!canManage" @click="handleClearLogs">
              <el-icon><Delete /></el-icon>
            </button>
          </template>
          <template v-else>
            <select
              v-model.number="metricsRefreshInterval"
              class="native-select runtime-refresh-select"
              aria-label="指标刷新间隔"
              @change="handleMetricsRefreshIntervalChange"
            >
              <option v-for="option in METRICS_REFRESH_OPTIONS" :key="option.value" :value="option.value">
                {{ option.value ? `每 ${option.label}` : option.label }}
              </option>
            </select>
          </template>
          <button type="button" class="icon-button" title="刷新" aria-label="刷新" :class="{ spinning: refreshing }" @click="handleRefresh">
            <el-icon><Refresh /></el-icon>
          </button>
          <el-button
            size="small"
            type="danger"
            plain
            :icon="VideoPause"
            :disabled="!selectedProcess.running || !canManage"
            @click="handleStop"
          >停止</el-button>
        </div>
      </div>

      <!-- Content area -->
      <div
        v-if="cfState.runtimeViewerMode === 'logs'"
        ref="logViewerRef"
        class="log-viewer scroll-thin"
        @scroll.passive="handleLogScroll"
      >
        <template v-if="visibleLogLines.length">
          <div v-for="(line, i) in visibleLogLines" :key="i" class="log-line">
            <span v-if="line.time" class="log-time">{{ line.time }}</span>
            <span class="log-level" :class="line.level.toLowerCase()">{{ line.level }}</span>
            <span class="log-text">{{ line.text }}</span>
          </div>
        </template>
        <div v-else class="log-fallback">
          {{ cfState.runtimeLogLines.length ? "当前级别下没有日志。" : cfState.runtimeLogDisplay || "暂无日志。" }}
        </div>
        <button v-if="!logAutoScroll && visibleLogLines.length" type="button" class="jump-bottom" @click="toggleAutoScroll">
          <el-icon><Bottom /></el-icon>最新
        </button>
      </div>

      <div v-else class="metrics-grid">
        <div v-for="m in metricsCards" :key="m.label" class="metric-card">
          <span class="metric-icon"><el-icon><component :is="m.icon" /></el-icon></span>
          <div class="metric-value mono">{{ m.value }}</div>
          <div class="metric-label">{{ m.label }}</div>
        </div>
        <p v-if="cfState.runtimeLogDisplay && !cfState.runtimeMetricsHistory.length" class="metrics-hint">{{ cfState.runtimeLogDisplay }}</p>
        <div v-if="cfState.runtimeMetricsHistory.length > 1" class="metric-chart-section">
          <h4 class="metric-chart-title"><el-icon><Share /></el-icon>活动连接</h4>
          <MetricsChart :history="cfState.runtimeMetricsHistory" data-key="activeConnections" label="连接数" color="--accent" :height="150" />
          <h4 class="metric-chart-title"><el-icon><Upload /></el-icon>流量</h4>
          <MetricsChart :history="cfState.runtimeMetricsHistory" data-key="bytesUp" label="上行" color="--success" unit="bytes" :height="150" />
          <MetricsChart :history="cfState.runtimeMetricsHistory" data-key="bytesDown" label="下行" color="--warning" unit="bytes" :height="150" />
        </div>
        <p v-else-if="cfState.runtimeMetricsHistory.length" class="metrics-hint">再采集一次即可显示趋势图，可设置自动刷新间隔。</p>
      </div>
    </template>
    <div v-else class="empty-state">
      <span class="empty-icon"><el-icon><VideoPause /></el-icon></span>
      <div class="empty-title">该 Tunnel 没有本机进程</div>
      <div class="empty-desc">在 Tunnel 列表点击「启动」后，这里会显示实时日志与指标。</div>
    </div>

    <template #footer>
      <div class="runtime-dialog-footer">
        <span class="auto-refresh-label">
          {{ cfState.runtimeViewerMode === 'metrics' ? `指标刷新: ${selectedMetricsRefreshLabel}` : `日志刷新: ${selectedLogRefreshLabel} · ${logAutoScroll ? '跟随底部' : '滚动暂停'}` }}
        </span>
        <el-button class="runtime-close-button" @click="visible = false">关闭</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { ElMessageBox } from "element-plus";
import { Refresh, Delete, VideoPause, Document, TrendCharts, Share, Upload, CopyDocument, Bottom } from "@element-plus/icons-vue";
import { useCloudflared } from "../../composables/useCloudflared.js";
import { useApi } from "../../composables/useApi.js";
import { useClipboard } from "../../composables/useClipboard.js";
import { formatDuration, formatLogTime } from "../../utils/formatters.js";
const MetricsChart = defineAsyncComponent(() => import("./MetricsChart.vue"));

const METRICS_REFRESH_OPTIONS = [
  { value: 0, label: "手动" },
  { value: 1000, label: "1s" },
  { value: 3000, label: "3s" },
  { value: 5000, label: "5s" },
  { value: 10000, label: "10s" },
  { value: 30000, label: "30s" },
  { value: 60000, label: "60s" }
];
const LOG_REFRESH_OPTIONS = [
  { value: 0, label: "手动" },
  { value: 1000, label: "1s" },
  { value: 3000, label: "3s" },
  { value: 5000, label: "5s" },
  { value: 10000, label: "10s" },
  { value: 30000, label: "30s" },
  { value: 60000, label: "60s" }
];

const props = defineProps({
  modelValue: Boolean
});
const emit = defineEmits(["update:modelValue"]);

const { state: cfState, processFor, refreshCurrentRuntimeViewer, refreshSelectedLogs, refreshSelectedMetrics,
        stopTunnel } = useCloudflared();
const { api, notify } = useApi();
const { copyText } = useClipboard();

const visible = computed({
  get: () => props.modelValue,
  set: (val) => emit("update:modelValue", val)
});

const metricsRefreshInterval = ref(5000);
const metricsRefreshTimer = ref(null);
const logRefreshInterval = ref(5000);
const logRefreshTimer = ref(null);
const logAutoScroll = ref(true);
const logViewerRef = ref(null);
const levelFilter = ref("all");
const refreshing = ref(false);
const now = ref(Date.now());
let clock = null;

const selectedProcess = computed(() => processFor(cfState.selectedRuntimeTunnelId));
const canManage = computed(() => selectedProcess.value?.manageable !== false);
const selectedMetricsRefreshLabel = computed(() => (
  METRICS_REFRESH_OPTIONS.find((option) => option.value === metricsRefreshInterval.value)?.label || "手动"
));
const selectedLogRefreshLabel = computed(() => (
  LOG_REFRESH_OPTIONS.find((option) => option.value === logRefreshInterval.value)?.label || "手动"
));

// The server prefixes each line with its source tag ("[log] "); strip it.
const LOG_SOURCE_RE = /^\[[\w-]+\]\s+/;
const LOG_LINE_RE = /^(\S+)\s+(INF|WRN|ERR|DBG|WARN|ERROR|INFO|DEBUG)\s+(.*)$/;
function parseLogLine(rawLine) {
  const line = rawLine.replace(LOG_SOURCE_RE, "");
  const m = LOG_LINE_RE.exec(line);
  if (!m) return { time: "", level: "INF", text: line };
  const raw = m[2].toUpperCase();
  let level = "INF";
  if (raw.startsWith("W")) level = "WRN";
  else if (raw.startsWith("E")) level = "ERR";
  else if (raw.startsWith("D")) level = "DBG";
  return { time: formatLogTime(m[1]), level, text: m[3] };
}
const parsedLogLines = computed(() => cfState.runtimeLogLines.map(parseLogLine));
const visibleLogLines = computed(() => {
  if (levelFilter.value === "err") return parsedLogLines.value.filter((l) => l.level === "ERR");
  if (levelFilter.value === "warn") return parsedLogLines.value.filter((l) => l.level === "ERR" || l.level === "WRN");
  return parsedLogLines.value;
});

const METRIC_META = [
  { key: "activeConnections", label: "活动连接", icon: "Share" },
  { key: "totalRequests", label: "总请求", icon: "DataLine" },
  { key: "bytesUp", label: "上行流量", icon: "Top" },
  { key: "bytesDown", label: "下行流量", icon: "Bottom" },
  { key: "errors", label: "错误", icon: "WarningFilled" },
  { key: "uptime", label: "运行时长", icon: "Timer" }
];

const metricsCards = computed(() => {
  const last = cfState.runtimeMetricsHistory?.[cfState.runtimeMetricsHistory.length - 1]?.parsed;
  return METRIC_META.map((m) => ({
    label: m.label,
    icon: m.icon,
    value: last ? last[m.key] : "—"
  }));
});

function selectProcess(tunnelId) {
  if (cfState.selectedRuntimeTunnelId === tunnelId) return;
  cfState.selectedRuntimeTunnelId = tunnelId;
  cfState.runtimeViewerTunnelId = tunnelId;
  cfState.runtimeLogLines = [];
  cfState.runtimeMetricsHistory = [];
  cfState.runtimeMetricsLastPayload = "";
}

async function handleStop() {
  if (!cfState.selectedRuntimeTunnelId) return;
  try {
    await ElMessageBox.confirm("将停止当前 Tunnel 的本机 cloudflared 进程。", "确认停止 Tunnel", {
      confirmButtonText: "确认停止",
      cancelButtonText: "取消",
      type: "warning",
      customClass: "panel-confirm"
    });
  } catch (_) {
    return;
  }
  await stopTunnel(cfState.selectedRuntimeTunnelId);
}

async function handleClearLogs() {
  if (!cfState.selectedRuntimeTunnelId) return;
  try {
    await api(`/api/tunnels/${encodeURIComponent(cfState.selectedRuntimeTunnelId)}/logs/clear`, {
      method: "POST"
    });
    cfState.runtimeLogLines = [];
    cfState.runtimeLogDisplay = "日志已清除。";
  } catch (error) {
    notify(error.message, "error");
  }
}

function copyLogs() {
  copyText(cfState.runtimeLogLines.join("\n"), "日志");
}

async function handleRefresh() {
  refreshing.value = true;
  try {
    if (cfState.runtimeViewerMode === "metrics") {
      await refreshSelectedMetrics();
    } else {
      await refreshSelectedLogs();
    }
  } finally {
    refreshing.value = false;
  }
}

function clearMetricsRefreshTimer() {
  if (metricsRefreshTimer.value) {
    clearInterval(metricsRefreshTimer.value);
    metricsRefreshTimer.value = null;
  }
}

function clearLogRefreshTimer() {
  if (logRefreshTimer.value) {
    clearInterval(logRefreshTimer.value);
    logRefreshTimer.value = null;
  }
}

function shouldAutoRefreshMetrics() {
  return visible.value &&
    cfState.runtimeViewerMode === "metrics" &&
    Boolean(cfState.selectedRuntimeTunnelId) &&
    metricsRefreshInterval.value > 0;
}

function shouldAutoRefreshLogs() {
  return visible.value &&
    cfState.runtimeViewerMode === "logs" &&
    Boolean(cfState.selectedRuntimeTunnelId) &&
    logRefreshInterval.value > 0;
}

// Timers skip ticks while the page is hidden (locked phone / background tab).
function startMetricsRefreshTimer() {
  clearMetricsRefreshTimer();
  if (!shouldAutoRefreshMetrics()) return;
  metricsRefreshTimer.value = setInterval(() => {
    if (!document.hidden) refreshSelectedMetrics({ silent: true });
  }, metricsRefreshInterval.value);
}

function startLogRefreshTimer() {
  clearLogRefreshTimer();
  if (!shouldAutoRefreshLogs()) return;
  logRefreshTimer.value = setInterval(() => {
    if (!document.hidden) refreshSelectedLogs({ silent: true });
  }, logRefreshInterval.value);
}

function restartTimers() {
  startMetricsRefreshTimer();
  startLogRefreshTimer();
}

function handleMetricsRefreshIntervalChange() {
  startMetricsRefreshTimer();
  if (shouldAutoRefreshMetrics()) {
    refreshSelectedMetrics({ silent: true });
  }
}

function handleLogRefreshIntervalChange() {
  startLogRefreshTimer();
  if (shouldAutoRefreshLogs()) {
    refreshSelectedLogs({ silent: true });
  }
}

async function scrollLogToBottom({ smooth = false } = {}) {
  if (!logAutoScroll.value || cfState.runtimeViewerMode !== "logs") return;
  await nextTick();
  const el = logViewerRef.value;
  if (!el) return;
  el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
}

let programmaticScrollUntil = 0;
function handleLogScroll() {
  const el = logViewerRef.value;
  if (!el || Date.now() < programmaticScrollUntil) return;
  const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
  // Scrolling up pauses following; scrolling back to the bottom resumes it.
  logAutoScroll.value = distanceToBottom <= 48;
}

function toggleAutoScroll() {
  logAutoScroll.value = !logAutoScroll.value;
  if (logAutoScroll.value) {
    programmaticScrollUntil = Date.now() + 600;
    scrollLogToBottom({ smooth: true });
  }
}

watch(visible, (val) => {
  if (!val) {
    clearMetricsRefreshTimer();
    clearLogRefreshTimer();
    clearInterval(clock);
    return;
  }
  logAutoScroll.value = true;
  now.value = Date.now();
  clock = setInterval(() => { now.value = Date.now(); }, 15000);
  if (cfState.selectedRuntimeTunnelId) {
    refreshCurrentRuntimeViewer();
  }
  restartTimers();
});

watch(() => [cfState.runtimeViewerMode, cfState.selectedRuntimeTunnelId], () => {
  if (visible.value && cfState.selectedRuntimeTunnelId) {
    refreshCurrentRuntimeViewer();
  }
  restartTimers();
});

watch(() => [cfState.runtimeLogLines, levelFilter.value], () => {
  programmaticScrollUntil = Date.now() + 200;
  scrollLogToBottom();
}, { flush: "post" });

onBeforeUnmount(() => {
  clearMetricsRefreshTimer();
  clearLogRefreshTimer();
  clearInterval(clock);
});
</script>

<style scoped>
.process-tabs { gap: var(--space-2); margin: 0 -24px var(--space-2); padding: 2px 24px; }
.process-tab {
  display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0;
  height: 32px; padding: 0 var(--space-3);
  border-radius: var(--radius-pill);
  border: 1px solid var(--border-strong);
  background: var(--card-2);
  color: var(--text-2);
  font-size: 12.5px; font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color var(--motion-fast) var(--motion-ease), color var(--motion-fast) var(--motion-ease), border-color var(--motion-fast) var(--motion-ease);
}
.process-tab:hover { border-color: var(--accent); color: var(--accent); }
.process-tab.active { background: var(--accent); border-color: var(--accent); color: #fff; }
.process-tab.active .status-dot.ok { background: #fff; }
.process-tab.active .status-dot.idle { background: rgba(255,255,255,0.6); }
.process-tag { padding: 0 6px; border-radius: var(--radius-pill); background: rgba(127, 127, 127, 0.18); font-size: 10.5px; }

.process-summary { display: flex; gap: 14px; flex-wrap: wrap; margin-bottom: var(--space-3); font-size: 12px; color: var(--text-2); }

.viewer-controls {
  display: flex; align-items: center; justify-content: space-between; gap: var(--space-3);
  margin-bottom: var(--space-3); flex-wrap: wrap;
}
.viewer-actions { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; align-items: center; }
.runtime-refresh-select { width: 96px; }
.level-select { width: 118px; }
.icon-button.active { color: var(--accent); border-color: var(--accent-ring); background: var(--accent-soft); }
.icon-button.spinning .el-icon { animation: spin 0.9s linear infinite; }

.log-viewer {
  position: relative;
  height: 420px;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  background: #05070a;
  border-radius: var(--radius-md);
  padding: 12px 14px;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.65;
}
.log-line { display: flex; gap: 10px; color: #8892a0; }
.log-time { flex-shrink: 0; color: #5b6472; }
.log-level { flex-shrink: 0; font-weight: 600; }
.log-level.inf { color: #4f9bff; }
.log-level.wrn { color: #e0b23e; }
.log-level.err { color: #e5676a; }
.log-level.dbg { color: #8892a0; }
.log-text { min-width: 0; white-space: pre-wrap; overflow-wrap: anywhere; color: #c4cad4; }
.log-fallback { color: #8892a0; font-size: 13px; white-space: pre-wrap; }
.jump-bottom {
  position: sticky;
  bottom: 0;
  left: 100%;
  display: flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
  padding: 6px 12px;
  border: none;
  border-radius: var(--radius-pill);
  background: var(--accent);
  color: #fff;
  font-size: 12px;
  font-weight: 600;
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.35);
  cursor: pointer;
  animation: rise-in var(--motion-normal) var(--motion-ease);
}

.metrics-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--space-3);
}
.metric-card {
  position: relative;
  padding: var(--space-4);
  text-align: center;
  border-radius: var(--radius-md);
  background: var(--card-2);
  border: 1px solid var(--border);
}
.metric-icon {
  display: inline-grid; place-items: center;
  width: 30px; height: 30px; margin-bottom: var(--space-2);
  border-radius: var(--radius-sm);
  background: var(--accent-soft); color: var(--accent); font-size: 15px;
}
.metric-value { font-size: 22px; font-weight: 700; color: var(--text); line-height: 1.15; word-break: break-word; font-variant-numeric: tabular-nums; }
.metric-label { font-size: var(--fs-xs); color: var(--text-2); margin-top: 4px; font-weight: 600; }
.metrics-hint { grid-column: 1 / -1; margin: 0; font-size: 12.5px; color: var(--text-2); text-align: center; }
.metric-chart-section {
  grid-column: 1 / -1;
  padding: var(--space-4);
  border-radius: var(--radius-md);
  background: var(--card-2);
  border: 1px solid var(--border);
}
.metric-chart-title { display: flex; align-items: center; gap: 6px; margin: 0 0 var(--space-2); font-size: var(--fs-sm); font-weight: 700; }
.metric-chart-title .el-icon { color: var(--accent); }
.metric-chart-title:not(:first-child) { margin-top: var(--space-4); }

.runtime-dialog-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 14px;
  width: 100%;
  min-height: 40px;
}
.auto-refresh-label {
  flex: 0 1 auto;
  min-width: 0;
  font-size: 12px;
  color: var(--text-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.runtime-close-button { flex: 0 0 auto; }

@media (max-width: 640px) {
  .process-tabs { margin: 0 -20px var(--space-2); padding: 2px 20px; }
  .viewer-controls { gap: var(--space-2); }
  .mode-switch { width: 100%; }
  .viewer-actions { width: 100%; justify-content: flex-start; }
  .viewer-actions .el-button { margin-left: auto; }
  .runtime-refresh-select { width: 92px; }
  .level-select { width: 112px; }
  .log-viewer { height: min(52dvh, 460px); padding: 10px 12px; font-size: 11.5px; }
  .log-line { gap: 8px; }
  .metrics-grid { grid-template-columns: repeat(2, 1fr); gap: var(--space-2); }
  .metric-card { padding: var(--space-3); }
  .metric-value { font-size: 19px; }
  .runtime-dialog-footer { justify-content: space-between; }
  .runtime-dialog-footer .runtime-close-button { flex: 0 0 auto; }
}
</style>
