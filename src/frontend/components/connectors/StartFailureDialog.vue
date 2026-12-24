<template>
  <el-dialog
    v-model="failure.open"
    :title="`「${failure.tunnelName}」没有启动`"
    width="620px"
    class="panel-dialog"
    append-to-body
  >
    <p class="failure-reason">{{ failure.message }}</p>
    <template v-if="failure.logs.length">
      <div class="failure-logs-head">
        <span>cloudflared 退出前的输出</span>
        <button type="button" class="text-button" @click="copyText(failure.logs.join('\n'), '日志')">
          <el-icon><CopyDocument /></el-icon>复制
        </button>
      </div>
      <div class="log-surface scroll-thin failure-logs"><LogLines :lines="failure.logs" /></div>
    </template>
    <template #footer>
      <el-button @click="failure.open = false">关闭</el-button>
      <el-button type="primary" :loading="retrying" @click="startTunnel(failure.tunnelId)">重试</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed } from "vue";
import { CopyDocument } from "@element-plus/icons-vue";
import { useClipboard } from "../../composables/useClipboard.js";
import { useCloudflared } from "../../composables/useCloudflared.js";
import { useConnectorActions } from "../../composables/useConnectorActions.js";
import LogLines from "./LogLines.vue";

const { failure, startTunnel } = useConnectorActions();
const { state } = useCloudflared();
const { copyText } = useClipboard();

const retrying = computed(() => state.pending[failure.tunnelId] === "start");
</script>

<style scoped>
.failure-reason { margin: 0; line-height: 1.6; overflow-wrap: anywhere; }
.failure-logs-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: var(--space-4) 0 6px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-2);
}
.failure-logs { max-height: min(40vh, 320px); }
</style>
