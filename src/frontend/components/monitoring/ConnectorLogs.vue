<template>
  <div class="viewer-controls">
    <slot />
    <div class="viewer-actions">
      <select v-model="minimumLevel" class="native-select" aria-label="日志级别">
        <option value="DBG">全部级别</option>
        <option value="WRN">警告及以上</option>
        <option value="ERR">仅错误</option>
      </select>
      <RefreshControl v-model="interval" :spinning="refreshing" @refresh="refresh" />
      <button
        type="button"
        class="icon-button"
        :class="{ active: following }"
        :aria-pressed="following"
        :title="following ? '正在跟随最新日志，点击暂停' : '已暂停跟随，点击继续'"
        aria-label="跟随最新日志"
        @click="toggleFollowing"
      >
        <el-icon><Bottom /></el-icon>
      </button>
      <button type="button" class="icon-button" title="复制日志" aria-label="复制日志" :disabled="!lines.length" @click="copyText(lines.join('\n'), '日志')">
        <el-icon><CopyDocument /></el-icon>
      </button>
      <button
        v-if="connector.manageable"
        type="button"
        class="icon-button"
        title="清空日志"
        aria-label="清空日志"
        :disabled="!lines.length"
        @click="clear"
      >
        <el-icon><Delete /></el-icon>
      </button>
    </div>
  </div>

  <p v-if="error" class="panel-note err">{{ error }}</p>
  <div ref="surface" class="log-surface scroll-thin runtime-logs" @scroll.passive="onScroll">
    <LogLines :lines="lines" :minimum-level="minimumLevel">{{ emptyText }}</LogLines>
    <button v-if="!following" type="button" class="jump-to-end" @click="toggleFollowing">
      <el-icon><Bottom /></el-icon>最新
    </button>
  </div>
</template>

<script setup>
import { computed, shallowRef, useTemplateRef, watch } from "vue";
import { Bottom, CopyDocument, Delete } from "@element-plus/icons-vue";
import { useApi } from "../../composables/useApi.js";
import { useAutoRefresh } from "../../composables/useAutoRefresh.js";
import { useClipboard } from "../../composables/useClipboard.js";
import RefreshControl from "../common/RefreshControl.vue";
import LogLines from "../connectors/LogLines.vue";

const props = defineProps({
  connector: { type: Object, required: true }
});

const { api, notify } = useApi();
const { copyText } = useClipboard();

const lines = shallowRef([]);
const loaded = shallowRef(false);
const error = shallowRef("");
const minimumLevel = shallowRef("DBG");
const url = `/api/tunnels/${encodeURIComponent(props.connector.tunnelId)}/logs`;

const emptyText = computed(() => {
  if (!loaded.value) return "正在读取日志…";
  if (lines.value.length) return "没有这个级别的日志。";
  return props.connector.source === "external"
    ? "这是在面板之外启动的 cloudflared，没有找到它的日志文件。"
    : "还没有日志。";
});

const { interval, refreshing, refresh } = useAutoRefresh(async () => {
  try {
    const { recentLogs } = await api(url);
    const unchanged = recentLogs.length === lines.value.length && recentLogs.at(-1) === lines.value.at(-1);
    if (!unchanged) lines.value = recentLogs;
    loaded.value = true;
    error.value = "";
  } catch (failure) {
    error.value = failure.message;
  }
});

async function clear() {
  try {
    await api(`${url}/clear`, { method: "POST" });
    lines.value = [];
  } catch (failure) {
    notify(failure.message, "error");
  }
}

// Scrolling up pauses following, scrolling back to the end resumes it.
const surface = useTemplateRef("surface");
const following = shallowRef(true);

function scrollToEnd() {
  if (surface.value) surface.value.scrollTop = surface.value.scrollHeight;
}

// Not through the template ref: a queued scroll event can arrive after the viewer was closed.
function onScroll({ currentTarget: { scrollHeight, scrollTop, clientHeight } }) {
  following.value = scrollHeight - scrollTop - clientHeight < 40;
}

function toggleFollowing() {
  following.value = !following.value;
  if (following.value) scrollToEnd();
}

watch([lines, minimumLevel], () => {
  if (following.value) scrollToEnd();
}, { flush: "post" });
</script>

<style scoped>
.runtime-logs { height: min(46vh, 440px); }
.jump-to-end {
  position: sticky;
  bottom: 0;
  display: flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
  padding: 6px 12px;
  border: none;
  border-radius: var(--radius-pill);
  background: var(--accent-solid);
  color: #fff;
  font-family: var(--font-ui);
  font-size: 12px;
  font-weight: 600;
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.35);
  cursor: pointer;
}
</style>
