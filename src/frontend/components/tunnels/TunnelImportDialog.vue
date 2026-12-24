<template>
  <el-dialog v-model="visible" title="导入 Tunnel 配置" width="600px" class="panel-dialog" append-to-body @closed="reset">
    <p class="dialog-hint">
      选择此前导出的 JSON 文件，或直接粘贴内容。按 ID 或名称匹配：已存在的 Tunnel 会用文件里的路由覆盖现有路由，不存在的自动新建。
    </p>
    <label class="file-pick">
      <input type="file" accept="application/json,.json" @change="readFile" />
      <el-icon><FolderOpened /></el-icon>
      <span>{{ fileName || "选择 JSON 文件" }}</span>
    </label>
    <el-input
      v-model="json"
      type="textarea"
      :rows="viewport.isMobile ? 6 : 10"
      placeholder='{ "tunnels": [ ... ] }'
      class="mono-textarea"
      aria-label="JSON 内容"
      autocapitalize="off"
      autocorrect="off"
      spellcheck="false"
    />
    <div v-if="error" class="panel-note err">{{ error }}</div>
    <div v-if="result" class="panel-note warn">
      新建 {{ result.created }} 个，更新 {{ result.updated }} 个。以下内容没有导入：
      <ul>
        <li v-for="(item, index) in result.errors" :key="index">「{{ item.name }}」{{ item.message }}</li>
        <li v-if="result.skippedRoutes">{{ result.skippedRoutes }} 条缺少域名或服务地址的路由</li>
      </ul>
    </div>
    <template #footer>
      <el-button @click="visible = false">{{ result ? "关闭" : "取消" }}</el-button>
      <el-button type="primary" :loading="importing" :disabled="!json.trim()" @click="submit">导入</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { shallowRef } from "vue";
import { FolderOpened } from "@element-plus/icons-vue";
import { useApi } from "../../composables/useApi.js";
import { useTunnels } from "../../composables/useTunnels.js";
import { useViewport } from "../../composables/useViewport.js";

const visible = defineModel({ type: Boolean, required: true });

const { importTunnels } = useTunnels();
const { notify } = useApi();
const { viewport } = useViewport();

const json = shallowRef("");
const fileName = shallowRef("");
const importing = shallowRef(false);
const error = shallowRef("");
const result = shallowRef(null); // kept on screen when a part of the file was not imported

function reset() {
  json.value = "";
  fileName.value = "";
  error.value = "";
  result.value = null;
}

async function readFile(event) {
  const [file] = event.target.files;
  if (!file) return;
  try {
    json.value = await file.text();
    fileName.value = file.name;
  } catch (_) {
    error.value = "读取文件失败，请重试。";
  }
  event.target.value = ""; // so that choosing the same file again is noticed
}

async function submit() {
  importing.value = true;
  error.value = "";
  result.value = null;
  try {
    const outcome = await importTunnels(json.value);
    if (outcome.errors.length || outcome.skippedRoutes) {
      result.value = outcome;
    } else {
      notify(`导入完成：新建 ${outcome.created} 个，更新 ${outcome.updated} 个`);
      visible.value = false;
    }
  } catch (failure) {
    error.value = failure.message;
  } finally {
    importing.value = false;
  }
}
</script>

<style scoped>
.dialog-hint { margin: 0 0 var(--space-3); font-size: 13px; color: var(--text-2); line-height: 1.6; }
.file-pick {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-bottom: var(--space-3);
  padding: 14px;
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius-md);
  color: var(--accent);
  font-size: 13.5px;
  font-weight: 600;
  cursor: pointer;
}
.file-pick:focus-within { border-color: var(--accent); }
.file-pick input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
.mono-textarea :deep(textarea) { font-family: var(--font-mono) !important; font-size: 12.5px; }
.panel-note ul { margin: 6px 0 0; padding-left: 18px; }
</style>
