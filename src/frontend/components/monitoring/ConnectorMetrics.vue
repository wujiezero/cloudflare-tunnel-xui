<template>
  <div class="viewer-controls">
    <slot />
    <div class="viewer-actions">
      <RefreshControl v-model="interval" :spinning="refreshing" @refresh="refresh" />
    </div>
  </div>

  <p v-if="error" class="panel-note err">{{ error }}</p>
  <div class="metric-tiles">
    <div v-for="tile in tiles" :key="tile.label" class="metric-tile">
      <div class="metric-label">{{ tile.label }}</div>
      <div class="metric-value">{{ tile.value }}</div>
      <div v-if="tile.note" class="metric-note" :title="tile.note">{{ tile.note }}</div>
    </div>
  </div>

  <section class="metric-section">
    <h4 class="metric-title">每秒请求数</h4>
    <RequestRateChart v-if="rates.length > 1" :points="rates" />
    <p v-else class="metric-waiting">{{ interval ? "正在采集，几秒后显示曲线。" : "自动刷新已关闭，手动刷新几次后显示曲线。" }}</p>
  </section>

  <section v-if="responses.length" class="metric-section">
    <h4 class="metric-title">响应状态码<span class="metric-note">自连接器启动以来</span></h4>
    <ul class="response-list">
      <li v-for="item in responses" :key="item.code">
        <span class="response-code mono">{{ item.code }}</span>
        <span class="response-track"><span class="response-bar" :style="{ width: `${item.share * 100}%` }"></span></span>
        <span class="response-count mono">{{ formatCount(item.count) }}</span>
        <span class="response-share mono">{{ formatShare(item.share) }}</span>
      </li>
    </ul>
  </section>
</template>

<script setup>
import { computed, defineAsyncComponent, shallowRef } from "vue";
import { useApi } from "../../composables/useApi.js";
import { useAutoRefresh } from "../../composables/useAutoRefresh.js";
import { formatBytes, formatCount } from "../../utils/formatters.js";
import { computeRequestRates, parseMetrics } from "../../utils/metrics.js";
import RefreshControl from "../common/RefreshControl.vue";

// chart.js is only worth loading for someone who looks at a chart.
const RequestRateChart = defineAsyncComponent(() => import("./RequestRateChart.vue"));

const MAX_READINGS = 120;
const MAX_RESPONSES = 6;

const props = defineProps({
  connector: { type: Object, required: true }
});

const { api } = useApi();
const readings = shallowRef([]);
const error = shallowRef("");

const { interval, refreshing, refresh } = useAutoRefresh(async () => {
  try {
    const text = await api(`/api/tunnels/${encodeURIComponent(props.connector.tunnelId)}/metrics`);
    readings.value = [...readings.value, parseMetrics(text)].slice(-MAX_READINGS);
    error.value = "";
  } catch (failure) {
    error.value = failure.message;
  }
}, 3000);

const latest = computed(() => readings.value.at(-1) || {});
const rates = computed(() => computeRequestRates(readings.value));

const tiles = computed(() => {
  const { connections, inFlight, requests, errors, memoryBytes, sentBytes, receivedBytes, locations = [] } = latest.value;
  const rate = rates.value.at(-1)?.value;
  const traffic = [["发送流量", sentBytes], ["接收流量", receivedBytes]].filter(([, bytes]) => Number.isFinite(bytes));
  return [
    { label: "边缘连接", value: formatCount(connections), note: locations.join("、") },
    { label: "每秒请求", value: Number.isFinite(rate) ? formatCount(Math.round(rate * 10) / 10) : "—" },
    { label: "处理中的请求", value: formatCount(inFlight) },
    { label: "累计请求", value: formatCount(requests) },
    { label: "访问源站出错", value: formatCount(errors), note: errors && requests ? `占 ${formatShare(errors / requests)}` : "" },
    { label: "占用内存", value: formatBytes(memoryBytes) },
    ...traffic.map(([label, bytes]) => ({ label, value: formatBytes(bytes) }))
  ];
});

const responses = computed(() => {
  const codes = latest.value.statusCodes || [];
  const total = codes.reduce((sum, item) => sum + item.count, 0);
  const rest = codes.slice(MAX_RESPONSES).reduce((sum, item) => sum + item.count, 0);
  return [...codes.slice(0, MAX_RESPONSES), ...(rest ? [{ code: "其他", count: rest }] : [])].map((item) => ({
    ...item,
    share: item.count / total
  }));
});

function formatShare(share) {
  return share < 0.001 ? "<0.1%" : `${(share * 100).toFixed(1).replace(/\.0$/, "")}%`;
}
</script>

<style scoped>
.metric-tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-3); }
.metric-tile, .metric-section {
  border-radius: var(--radius-md);
  border: 1px solid var(--border);
  background: var(--card-2);
}
.metric-tile { min-width: 0; padding: 12px 14px; }
.metric-label { font-size: 12px; color: var(--text-2); }
.metric-value { margin-top: 2px; font-size: 22px; font-weight: 650; line-height: 1.3; }
.metric-note { font-size: 12px; font-weight: 400; color: var(--text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.metric-section { margin-top: var(--space-3); padding: 14px; }
.metric-title { display: flex; align-items: baseline; gap: 8px; margin: 0 0 10px; font-size: 13px; font-weight: 600; }
.metric-waiting { display: grid; place-items: center; height: 160px; margin: 0; font-size: 13px; color: var(--text-2); }

.response-list { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; font-size: 12.5px; }
.response-list li { display: grid; grid-template-columns: 36px minmax(0, 1fr) auto 48px; align-items: center; gap: 10px; }
.response-track { height: 8px; }
.response-bar { display: block; min-width: 2px; height: 100%; border-radius: 0 4px 4px 0; background: var(--accent); }
.response-count, .response-share { text-align: right; font-variant-numeric: tabular-nums; }
.response-share { color: var(--text-2); }

@media (max-width: 640px) {
  .metric-tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-2); }
  .metric-value { font-size: 20px; }
}
</style>
