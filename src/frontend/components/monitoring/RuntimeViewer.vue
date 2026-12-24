<template>
  <el-dialog
    v-model="viewer.open"
    :title="title"
    width="860px"
    align-center
    append-to-body
    destroy-on-close
    class="panel-dialog runtime-dialog"
  >
    <template v-if="connector">
      <div v-if="state.connectors.length > 1" class="connector-tabs scroll-x" role="tablist" aria-label="连接器">
        <button
          v-for="item in state.connectors"
          :key="item.tunnelId"
          type="button"
          role="tab"
          class="connector-tab"
          :class="{ active: item === connector }"
          :aria-selected="item === connector"
          @click="viewer.tunnelId = item.tunnelId"
        >
          <span class="status-dot" :class="describeConnector(item).level"></span>{{ item.tunnelName }}
        </button>
      </div>

      <div class="runtime-summary">
        <el-tag :type="status.tag" size="small" round>{{ status.label }}</el-tag>
        <span v-for="fact in facts" :key="fact" class="mono">{{ fact }}</span>
        <div v-if="connector.manageable" class="runtime-actions">
          <el-button size="small" :icon="RefreshRight" :loading="pending === 'restart'" :disabled="!connector.running || Boolean(pending)" @click="restartTunnel(connector.tunnelId)">重启</el-button>
          <el-button size="small" type="danger" plain :icon="VideoPause" :loading="pending === 'stop'" :disabled="!isActive(connector) || Boolean(pending)" @click="stopTunnel(connector.tunnelId)">停止</el-button>
        </div>
      </div>
      <p v-if="problem" class="panel-note" :class="status.level">{{ problem }}</p>

      <component :is="viewer.mode === 'metrics' ? ConnectorMetrics : ConnectorLogs" :key="connector.tunnelId" :connector="connector">
        <div class="segmented" role="tablist" aria-label="查看内容">
          <button
            v-for="mode in MODES"
            :key="mode.value"
            type="button"
            role="tab"
            class="segmented-btn"
            :class="{ active: viewer.mode === mode.value }"
            :aria-selected="viewer.mode === mode.value"
            @click="viewer.mode = mode.value"
          ><el-icon><component :is="mode.icon" /></el-icon>{{ mode.label }}</button>
        </div>
      </component>
    </template>

    <div v-else class="empty-state">
      <span class="empty-icon"><el-icon><VideoPause /></el-icon></span>
      <div class="empty-title">这条 Tunnel 没有在本机运行</div>
      <div class="empty-desc">启动之后，这里会显示它的日志和指标。</div>
    </div>

    <template #footer>
      <el-button @click="viewer.open = false">关闭</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed } from "vue";
import { Document, RefreshRight, TrendCharts, VideoPause } from "@element-plus/icons-vue";
import { useCloudflared } from "../../composables/useCloudflared.js";
import { useConnectorActions } from "../../composables/useConnectorActions.js";
import { useNow } from "../../composables/useNow.js";
import { useRuntimeViewer } from "../../composables/useRuntimeViewer.js";
import { describeConnector, describeProblem, isActive } from "../../utils/connectors.js";
import { formatDuration } from "../../utils/formatters.js";
import ConnectorLogs from "./ConnectorLogs.vue";
import ConnectorMetrics from "./ConnectorMetrics.vue";

const MODES = [
  { value: "logs", label: "日志", icon: Document },
  { value: "metrics", label: "指标", icon: TrendCharts }
];

const { viewer } = useRuntimeViewer();
const { state, connectorFor } = useCloudflared();
const { stopTunnel, restartTunnel } = useConnectorActions();
const now = useNow();

const connector = computed(() => connectorFor(viewer.tunnelId));
/** With several connectors, the tabs already name the one being shown. */
const title = computed(() =>
  connector.value && state.connectors.length === 1 ? `「${connector.value.tunnelName}」的日志与指标` : "日志与指标"
);
const status = computed(() => describeConnector(connector.value));
const pending = computed(() => state.pending[viewer.tunnelId] || "");
const problem = computed(() => describeProblem(connector.value, now.value));
const facts = computed(() => {
  const { running, pid, version, startedAt, readyConnections } = connector.value;
  return running
    ? [
        readyConnections && `${readyConnections} 条边缘连接`,
        startedAt && `已运行 ${formatDuration(startedAt, now.value)}`,
        `PID ${pid}`,
        version
      ].filter(Boolean)
    : [];
});
</script>

<style scoped>
.connector-tabs { gap: var(--space-2); margin: 0 -24px var(--space-3); padding: 2px 24px; }
.connector-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  height: 32px;
  padding: 0 var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--text-2);
  font-size: 12.5px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}
.connector-tab.active { border-color: var(--accent); background: var(--accent-soft); color: var(--text); }
@media (hover: hover) {
  .connector-tab:not(.active):hover { border-color: var(--border-strong); color: var(--text); }
}

.runtime-summary {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 14px;
  margin-bottom: var(--space-3);
  font-size: 12px;
  color: var(--text-2);
}
.runtime-actions { display: flex; gap: 8px; margin-left: auto; }
.runtime-actions .el-button { margin: 0; }

@media (max-width: 640px) {
  .connector-tabs { margin: 0 -20px var(--space-3); padding: 2px 20px; }
  .runtime-actions { width: 100%; }
  .runtime-actions .el-button { flex: 1; }
}
</style>
