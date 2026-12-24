<template>
  <div class="connector-row">
    <span class="status-dot" :class="[status.level, { pulse: active }]"></span>
    <div class="connector-main">
      <div class="connector-title">
        <span class="connector-name" :title="connector.tunnelName">{{ connector.tunnelName }}</span>
        <el-tag :type="status.tag" size="small" round>{{ status.label }}</el-tag>
        <el-tag v-if="connector.source === 'external'" type="info" size="small" round>外部进程</el-tag>
      </div>
      <div v-if="facts.length" class="connector-facts mono">
        <span v-for="fact in facts" :key="fact">{{ fact }}</span>
      </div>
      <p v-if="problem" class="connector-problem" :class="status.level">
        <el-icon><WarningFilled /></el-icon><span>{{ problem }}</span>
      </p>
    </div>
    <div class="connector-actions">
      <el-icon v-if="pending" class="spin-icon connector-spinner" :aria-label="pendingLabel"><Loading /></el-icon>
      <template v-else-if="connector.manageable">
        <button v-if="canStart" type="button" class="icon-button" :title="startLabel" :aria-label="startLabel" @click="$emit('start')">
          <el-icon><VideoPlay /></el-icon>
        </button>
        <button v-if="connector.running" type="button" class="icon-button" title="重启" aria-label="重启" @click="$emit('restart')">
          <el-icon><RefreshRight /></el-icon>
        </button>
      </template>
      <button type="button" class="icon-button" title="日志与指标" aria-label="日志与指标" @click="$emit('inspect')">
        <el-icon><Document /></el-icon>
      </button>
      <template v-if="connector.manageable && !pending">
        <button v-if="active" type="button" class="icon-button danger" title="停止" aria-label="停止" @click="$emit('stop')">
          <el-icon><VideoPause /></el-icon>
        </button>
        <button v-else type="button" class="icon-button" title="移除记录" aria-label="移除记录" @click="$emit('dismiss')">
          <el-icon><Close /></el-icon>
        </button>
      </template>
    </div>
  </div>
</template>

<script setup>
import { computed } from "vue";
import {
  Close, Document, Loading, RefreshRight, VideoPause, VideoPlay, WarningFilled
} from "@element-plus/icons-vue";
import { useNow } from "../../composables/useNow.js";
import { describeConnector, describeProblem, isActive } from "../../utils/connectors.js";
import { formatDuration } from "../../utils/formatters.js";

const props = defineProps({
  connector: { type: Object, required: true },
  // "start" | "stop" | "restart" while the user's request is being carried out.
  pending: { type: String, default: "" },
  // Version of the installed cloudflared, to point out processes that still run another one.
  binaryVersion: { type: String, default: "" }
});
defineEmits(["start", "stop", "restart", "inspect", "dismiss"]);

const now = useNow();
const status = computed(() => describeConnector(props.connector));
const active = computed(() => isActive(props.connector));
const problem = computed(() => describeProblem(props.connector, now.value));
const canStart = computed(() => ["stopped", "failed", "restarting"].includes(props.connector.state));
const startLabel = computed(() => (props.connector.state === "restarting" ? "立即重试" : "启动"));
const pendingLabel = computed(() => ({ start: "启动中", stop: "停止中", restart: "重启中" })[props.pending]);

const facts = computed(() => {
  const { running, state, readyConnections, startedAt, mappingCount, pid, version, source } = props.connector;
  const outdated = version && props.binaryVersion && version !== props.binaryVersion;
  return [
    running && state !== "running" && `${readyConnections} 条边缘连接`,
    running && startedAt && `已运行 ${formatDuration(startedAt, now.value)}`,
    mappingCount && source === "managed" && `${mappingCount} 条路由`,
    running && `PID ${pid}`,
    version && (outdated ? `仍在用旧版本 ${version}` : version)
  ].filter(Boolean);
});
</script>

<style scoped>
.connector-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
}
.connector-row > .status-dot { align-self: start; margin-top: 8px; }
.connector-main { display: grid; gap: 3px; min-width: 0; }
.connector-title { display: flex; align-items: center; gap: 8px; min-width: 0; }
.connector-name { font-size: 14px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.connector-title .el-tag { flex-shrink: 0; }
.connector-facts { display: flex; flex-wrap: wrap; gap: 0 14px; font-size: 12px; color: var(--text-2); }
.connector-problem {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 2px 0 0;
  font-size: 12.5px;
  line-height: var(--lh-base);
  color: var(--warning);
  overflow-wrap: anywhere;
}
.connector-problem.err { color: var(--danger); }
.connector-problem .el-icon { flex-shrink: 0; margin-top: 2px; font-size: 14px; }
.connector-actions { display: flex; align-items: center; gap: 6px; }
.connector-spinner { margin: 0 8px; font-size: 18px; color: var(--accent); }

/* Phones: name and buttons share the first line, the details get the full width below. */
@media (max-width: 760px) {
  .connector-row { gap: 6px 10px; padding: 12px 14px; }
  .connector-row > .status-dot { align-self: center; margin-top: 0; }
  .connector-main { display: contents; }
  .connector-title { flex-wrap: wrap; row-gap: 2px; }
  .connector-actions { grid-area: 1 / 3; }
  .connector-facts, .connector-problem { grid-column: 2 / -1; }
}
</style>
