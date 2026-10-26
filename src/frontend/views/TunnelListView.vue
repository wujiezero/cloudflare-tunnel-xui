<template>
  <div class="tunnels-page page-shell">
    <header class="page-header">
      <div>
        <div class="page-kicker">控制台</div>
        <h1 class="page-title">Tunnels</h1>
        <p class="page-subtitle">
          <span class="subtitle-text">创建、配置并运行 Cloudflare Tunnel · </span>
          <span v-if="tunnelsState.lastLoadedAt" class="updated-at">{{ updatedLabel }}更新</span>
        </p>
      </div>
      <div class="page-header-actions">
        <button
          type="button"
          class="icon-button"
          :class="{ spinning: tunnelsState.tunnelsLoading }"
          aria-label="刷新列表"
          :disabled="tunnelsState.tunnelsLoading"
          @click="refreshAll"
        >
          <el-icon><Refresh /></el-icon>
        </button>
        <el-button type="primary" :disabled="tunnelsState.configured === false" @click="showCreateModal = true">
          <el-icon class="el-icon--left"><Plus /></el-icon>{{ viewport.isMobile ? "新建" : "新建 Tunnel" }}
        </el-button>
      </div>
    </header>

    <div v-if="tunnelsState.configured === false" class="empty-state surface-card">
      <span class="empty-icon warn"><el-icon><Key /></el-icon></span>
      <div class="empty-title">尚未配置 Cloudflare 凭据</div>
      <div class="empty-desc">填写 Account ID 与 API Token 后，即可在这里管理账户下的所有 Tunnel。</div>
      <el-button type="primary" @click="router.push('/settings')">去配置</el-button>
    </div>

    <template v-else>
      <div class="toolbar">
        <el-input
          v-model="tunnelsState.tunnelSearch"
          placeholder="搜索名称、ID 或域名"
          clearable
          :prefix-icon="Search"
          class="search-input"
          type="search"
          enterkeyhint="search"
          autocapitalize="off"
          autocorrect="off"
          spellcheck="false"
        />
        <div class="toolbar-row">
          <div class="segmented filter-segment" role="tablist" aria-label="状态筛选">
            <button
              v-for="f in statusFilters"
              :key="f.value"
              type="button"
              role="tab"
              class="segmented-btn"
              :class="{ active: tunnelsState.tunnelStatusFilter === f.value }"
              :aria-selected="tunnelsState.tunnelStatusFilter === f.value"
              @click="tunnelsState.tunnelStatusFilter = f.value"
            >
              {{ f.label }}<span class="segmented-count">{{ statusCounts[f.value] }}</span>
            </button>
          </div>
          <div class="sort-group">
            <select v-model="tunnelsState.tunnelSort" class="native-select sort-select" aria-label="排序方式">
              <option v-for="opt in sortOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
            </select>
            <button
              type="button"
              class="icon-button"
              :aria-label="tunnelsState.tunnelSortOrder === 'asc' ? '升序' : '降序'"
              @click="toggleSortOrder"
            >
              <el-icon><component :is="tunnelsState.tunnelSortOrder === 'asc' ? SortUp : SortDown" /></el-icon>
            </button>
          </div>
          <div class="toolbar-trailing">
            <template v-if="!viewport.isMobile">
              <el-checkbox
                class="select-all-check"
                :model-value="allFilteredSelected"
                :indeterminate="someFilteredSelected"
                :disabled="!filteredTunnels.length"
                @change="toggleAllFiltered"
              >全选</el-checkbox>
              <el-button text :loading="exporting" :icon="Download" :disabled="!tunnelsState.tunnels.length" @click="handleExport">导出</el-button>
              <el-button text :icon="Upload" @click="showImport = true">导入</el-button>
            </template>
            <template v-else>
              <button
                v-if="selectMode"
                type="button"
                class="select-toggle"
                @click="exitSelectMode"
              >完成</button>
              <el-dropdown v-else trigger="click" placement="bottom-end" @command="onToolbarCommand">
                <button type="button" class="icon-button" aria-label="更多操作">
                  <el-icon><MoreFilled /></el-icon>
                </button>
                <template #dropdown>
                  <el-dropdown-menu>
                    <el-dropdown-item command="select" :icon="Finished" :disabled="!filteredTunnels.length">选择多个</el-dropdown-item>
                    <el-dropdown-item command="export" :icon="Download" :disabled="!tunnelsState.tunnels.length">导出配置</el-dropdown-item>
                    <el-dropdown-item command="import" :icon="Upload">导入配置</el-dropdown-item>
                  </el-dropdown-menu>
                </template>
              </el-dropdown>
            </template>
          </div>
        </div>
      </div>

      <!-- Desktop batch bar sits above the list; on phones it is a bottom action bar. -->
      <Teleport to="body" :disabled="!viewport.isMobile">
        <transition :name="viewport.isMobile ? 'batch-sheet' : 'batch-bar'">
          <div
            v-if="tunnelsState.tunnelSelection.length || (viewport.isMobile && selectMode)"
            class="batch-bar"
            :class="{ floating: viewport.isMobile }"
          >
            <button v-if="viewport.isMobile" type="button" class="batch-select-all" @click="toggleAllFiltered">
              {{ allFilteredSelected ? "取消全选" : "全选" }}
            </button>
            <span class="batch-count">已选 {{ tunnelsState.tunnelSelection.length }} 项</span>
            <div class="batch-spacer"></div>
            <el-button size="small" :disabled="!tunnelsState.tunnelSelection.length" :loading="batchPending === 'start'" @click="batchStart">启动</el-button>
            <el-button size="small" :disabled="!tunnelsState.tunnelSelection.length" :loading="batchPending === 'stop'" @click="batchStop">停止</el-button>
            <el-button size="small" type="danger" plain :disabled="!tunnelsState.tunnelSelection.length" :loading="batchPending === 'delete'" @click="batchDelete">删除</el-button>
            <el-button v-if="!viewport.isMobile" size="small" text @click="clearTunnelSelection">取消选择</el-button>
          </div>
        </transition>
      </Teleport>

      <div v-if="showSkeleton" class="tunnel-list">
        <div v-for="index in 4" :key="index" class="skeleton-tunnel-card surface-card skeleton-shimmer">
          <div class="skeleton-row">
            <span class="skeleton-block sk-dot"></span>
            <span class="skeleton-block sk-title"></span>
            <span class="skeleton-block sk-pill"></span>
          </div>
          <div class="skeleton-row">
            <span class="skeleton-block sk-tag"></span>
            <span class="skeleton-block sk-tag wide"></span>
          </div>
          <div class="skeleton-row">
            <span class="skeleton-block sk-button"></span>
            <span class="skeleton-block sk-icon"></span>
            <span class="skeleton-block sk-icon"></span>
          </div>
        </div>
      </div>

      <div v-else-if="tunnelsState.loadError && !tunnelsState.tunnels.length" class="empty-state surface-card">
        <span class="empty-icon warn"><el-icon><WarningFilled /></el-icon></span>
        <div class="empty-title">Tunnel 列表加载失败</div>
        <div class="empty-desc">{{ tunnelsState.loadError }}</div>
        <el-button @click="refreshAll">重试</el-button>
      </div>

      <div v-else-if="noResultsAfterFilter" class="empty-state surface-card">
        <span class="empty-icon"><el-icon><Search /></el-icon></span>
        <div class="empty-title">没有找到匹配的 Tunnel</div>
        <div class="empty-desc">换个关键词或筛选条件试试。</div>
        <el-button @click="clearFilters">清除筛选</el-button>
      </div>

      <transition-group v-else-if="filteredTunnels.length" name="list" tag="div" class="tunnel-list">
        <article
          v-for="(t, index) in filteredTunnels"
          :key="t.id"
          class="tunnel-row surface-card stagger-in"
          :style="{ '--i': index }"
          :class="{
            selected: isSelected(t.id),
            'select-mode': showCheckboxes,
            'is-action-running': isTunnelActionPending(t.id)
          }"
        >
          <label v-if="showCheckboxes" class="row-check-hit" :aria-label="`选择 ${t.name}`">
            <input
              type="checkbox"
              class="row-check"
              :checked="isSelected(t.id)"
              @change="toggleTunnelSelection(t.id)"
            />
          </label>

          <button type="button" class="row-identity" @click="onRowClick(t)">
            <span class="row-name-line">
              <span class="status-dot" :class="[health(t).level, { pulse: health(t).online }]"></span>
              <span class="row-name" :title="t.name">{{ t.name }}</span>
              <el-tag :type="health(t).tag" size="small" round>{{ health(t).label }}</el-tag>
            </span>
            <span class="row-meta mono">
              {{ t.connections || 0 }} 连接 · {{ mappingCount(t) }} 路由<template v-if="processFor(t.id)?.running"> · 本机 {{ formatDuration(processFor(t.id).startedAt, now) }}</template>
            </span>
          </button>

          <div class="row-chips" :class="{ 'scroll-x': viewport.isMobile }">
            <button
              v-for="d in chipsFor(t).shown"
              :key="d"
              type="button"
              class="mapping-chip mono"
              :title="`复制 ${d}`"
              @click="copyText(d, '域名')"
            ><el-icon><Link /></el-icon>{{ d }}</button>
            <span v-if="!mappingCount(t)" class="mapping-empty">未配置路由</span>
            <button v-if="chipsFor(t).hasMore" type="button" class="mapping-toggle" @click="toggleDomains(t.id)">
              {{ chipsFor(t).label }}
            </button>
          </div>

          <div v-if="!showCheckboxes || !viewport.isMobile" class="row-actions">
            <el-button
              :size="viewport.isMobile ? undefined : 'small'"
              :type="actionButtonType(t)"
              plain
              class="tunnel-action-button"
              :class="{
                'is-starting': actionState.type === 'start' && actionState.tunnelId === t.id,
                'is-stopping': actionState.type === 'stop' && actionState.tunnelId === t.id
              }"
              :icon="actionType(t) === 'stop' ? VideoPause : VideoPlay"
              :loading="isTunnelActionPending(t.id)"
              :disabled="isTunnelActionPending(t.id)"
              @click="handleTunnelAction(t)"
            >
              <span class="tunnel-action-label">{{ getTunnelActionLabel(t) }}</span>
            </el-button>
            <button type="button" class="icon-button" aria-label="查看日志" title="日志" @click="handleOpenLogs(t)">
              <el-icon><Document /></el-icon>
            </button>
            <button type="button" class="icon-button" aria-label="编辑路由" title="编辑" @click="handleEdit(t.id)">
              <el-icon><Edit /></el-icon>
            </button>
            <el-dropdown trigger="click" placement="bottom-end" @command="(cmd) => onRowCommand(cmd, t)">
              <button type="button" class="icon-button" aria-label="更多" title="更多">
                <el-icon><MoreFilled /></el-icon>
              </button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item command="copy-id" :icon="CopyDocument">复制 Tunnel ID</el-dropdown-item>
                  <el-dropdown-item command="select" :icon="Finished">{{ isSelected(t.id) ? "取消选择" : "选择" }}</el-dropdown-item>
                  <el-dropdown-item
                    command="delete"
                    :icon="Delete"
                    divided
                    class="is-danger"
                    :disabled="Number(t.connections) > 0 || health(t).runningLocally"
                  >{{ Number(t.connections) > 0 || health(t).runningLocally ? "运行中，无法删除" : "删除 Tunnel" }}</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </div>
        </article>
      </transition-group>

      <div v-else-if="!tunnelsState.tunnelsLoading" class="empty-state surface-card">
        <span class="empty-icon"><el-icon><Connection /></el-icon></span>
        <div class="empty-title">还没有 Tunnel</div>
        <div class="empty-desc">创建第一个 Tunnel，开始把本地服务安全地暴露到公网。</div>
        <el-button type="primary" @click="showCreateModal = true">
          <el-icon class="el-icon--left"><Plus /></el-icon>新建 Tunnel
        </el-button>
      </div>
    </template>

    <!-- Import Dialog -->
    <el-dialog v-model="showImport" title="导入 Tunnel 配置" width="600px" class="panel-dialog" append-to-body>
      <p class="dialog-hint">选择此前导出的 JSON 文件，或直接粘贴内容。按 ID / 名称匹配：已存在的更新路由，不存在的自动新建。</p>
      <label class="file-pick">
        <input type="file" accept="application/json,.json" @change="onImportFile" />
        <el-icon><FolderOpened /></el-icon>
        <span>{{ importFileName || "选择 JSON 文件" }}</span>
      </label>
      <el-input
        v-model="importJson"
        type="textarea"
        :rows="viewport.isMobile ? 6 : 10"
        placeholder='{ "tunnels": [ ... ] }'
        class="mono-textarea"
        autocapitalize="off"
        autocorrect="off"
        spellcheck="false"
      />
      <template #footer>
        <el-button @click="showImport = false">取消</el-button>
        <el-button type="primary" :loading="importing" :icon="Upload" :disabled="!importJson.trim()" @click="handleImport">导入</el-button>
      </template>
    </el-dialog>

    <RuntimeViewer v-model="showRuntime" />
    <TunnelEditorDrawer v-model="showEditor" :tunnel-id="editTunnelId" @saved="onEditorSaved" />
    <TunnelCreateModal v-model="showCreateModal" @created="onTunnelCreated" />
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, onBeforeUnmount, watch } from "vue";
import { useRouter, useRoute } from "vue-router";
import { ElMessageBox } from "element-plus";
import {
  Search, SortUp, SortDown, Download, Upload, Refresh, Key, WarningFilled, MoreFilled,
  VideoPlay, VideoPause, Delete, Document, Edit, Plus, Connection, Link, CopyDocument,
  Finished, FolderOpened
} from "@element-plus/icons-vue";
import { useTunnels } from "../composables/useTunnels.js";
import { useCloudflared } from "../composables/useCloudflared.js";
import { useApi } from "../composables/useApi.js";
import { useClipboard } from "../composables/useClipboard.js";
import { useViewport } from "../composables/useViewport.js";
import {
  getDomainChips, getMappingDomains, getTunnelHealth, formatDuration, formatRelativeTime
} from "../utils/formatters.js";
import RuntimeViewer from "../components/monitoring/RuntimeViewer.vue";
import TunnelEditorDrawer from "../components/tunnels/TunnelEditorDrawer.vue";
import TunnelCreateModal from "../components/tunnels/TunnelCreateModal.vue";

const router = useRouter();
const route = useRoute();
const {
  state: tunnelsState, filteredTunnels, statusCounts, loadTunnels, ensureTunnelsLoaded, deleteTunnel,
  toggleTunnelSelection, toggleAllFiltered, clearTunnelSelection, exportTunnels, importTunnels, batchAction
} = useTunnels();
const {
  runningTunnelIds, processFor, startTunnel, stopTunnel, openTunnelLogs, refreshRuntimeStatus
} = useCloudflared();
const { notify } = useApi();
const { copyText } = useClipboard();
const { viewport } = useViewport();

const statusFilters = [
  { value: "all", label: "全部" },
  { value: "online", label: "在线" },
  { value: "offline", label: "离线" }
];
const sortOptions = [
  { value: "name", label: "按名称" },
  { value: "status", label: "按状态" },
  { value: "connections", label: "按连接数" },
  { value: "mappings", label: "按路由数" },
  { value: "createdAt", label: "按创建时间" }
];

const showImport = ref(false);
const importJson = ref("");
const importFileName = ref("");
const importing = ref(false);
const exporting = ref(false);
const showRuntime = ref(false);
const showEditor = ref(false);
const showCreateModal = ref(false);
const editTunnelId = ref("");
const actionState = ref({ tunnelId: null, type: "" });
const batchPending = ref("");
const selectMode = ref(false);

// Ticks once per 30s so "更新于 / 已运行" labels stay current.
const now = ref(Date.now());
const clock = setInterval(() => { now.value = Date.now(); }, 30000);
onBeforeUnmount(() => clearInterval(clock));

const showSkeleton = computed(() => tunnelsState.tunnelsLoading && !tunnelsState.tunnels.length);
const showCheckboxes = computed(() => !viewport.isMobile || selectMode.value);
const updatedLabel = computed(() => formatRelativeTime(tunnelsState.lastLoadedAt, now.value));
const noResultsAfterFilter = computed(
  () => !tunnelsState.tunnelsLoading && tunnelsState.tunnels.length > 0 && filteredTunnels.value.length === 0
);
const selectionSet = computed(() => new Set(tunnelsState.tunnelSelection));
const allFilteredSelected = computed(() =>
  filteredTunnels.value.length > 0 && filteredTunnels.value.every((t) => selectionSet.value.has(t.id))
);
const someFilteredSelected = computed(() =>
  !allFilteredSelected.value && filteredTunnels.value.some((t) => selectionSet.value.has(t.id))
);

function isSelected(id) {
  return selectionSet.value.has(id);
}
function health(t) {
  return getTunnelHealth(t, runningTunnelIds.value);
}
function mappingCount(t) {
  return (t.configuration?.mappings || []).length;
}
const expandedDomains = reactive({});
function toggleDomains(tunnelId) {
  expandedDomains[tunnelId] = !expandedDomains[tunnelId];
}
function chipsFor(t) {
  // Phones scroll the chip row horizontally, so they show everything.
  if (viewport.isMobile) return getDomainChips(getMappingDomains(t), 99, true);
  return getDomainChips(getMappingDomains(t), 3, !!expandedDomains[t.id]);
}

function clearFilters() {
  tunnelsState.tunnelSearch = "";
  tunnelsState.tunnelStatusFilter = "all";
}
function toggleSortOrder() {
  tunnelsState.tunnelSortOrder = tunnelsState.tunnelSortOrder === "asc" ? "desc" : "asc";
}
function exitSelectMode() {
  selectMode.value = false;
  clearTunnelSelection();
}

async function refreshAll() {
  await Promise.all([loadTunnels(), refreshRuntimeStatus()]);
}

function onRowClick(t) {
  if (viewport.isMobile && selectMode.value) {
    toggleTunnelSelection(t.id);
    return;
  }
  handleEdit(t.id);
}

function onToolbarCommand(command) {
  if (command === "select") selectMode.value = true;
  else if (command === "export") handleExport();
  else if (command === "import") showImport.value = true;
}

async function onRowCommand(command, t) {
  if (command === "copy-id") {
    copyText(t.id, "Tunnel ID");
  } else if (command === "select") {
    if (viewport.isMobile) selectMode.value = true;
    toggleTunnelSelection(t.id);
  } else if (command === "delete") {
    await requestDeleteTunnel(t);
  }
}

async function handleExport() {
  exporting.value = true;
  try {
    await exportTunnels();
  } catch (e) {
    notify(e.message, "error");
  } finally {
    exporting.value = false;
  }
}

function onImportFile(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  importFileName.value = file.name;
  const reader = new FileReader();
  reader.onload = () => { importJson.value = String(reader.result || ""); };
  reader.onerror = () => notify("读取文件失败", "error");
  reader.readAsText(file);
  event.target.value = "";
}

async function handleImport() {
  importing.value = true;
  try {
    const result = await importTunnels(importJson.value);
    if (result) {
      showImport.value = false;
      importJson.value = "";
      importFileName.value = "";
    }
  } catch (e) {
    notify(e.message, "error");
  } finally {
    importing.value = false;
  }
}

async function confirmAction({ title, message, confirmButtonText, danger = false }) {
  try {
    await ElMessageBox.confirm(message, title, {
      confirmButtonText,
      cancelButtonText: "取消",
      type: "warning",
      customClass: "panel-confirm",
      confirmButtonType: danger ? "danger" : "primary"
    });
    return true;
  } catch (_) {
    return false;
  }
}

async function runBatch(action) {
  batchPending.value = action;
  try {
    await batchAction(action);
    await refreshRuntimeStatus();
    if (!tunnelsState.tunnelSelection.length) selectMode.value = false;
  } catch (e) {
    notify(e.message, "error");
  } finally {
    batchPending.value = "";
  }
}

async function batchStart() {
  await runBatch("start");
}

async function batchStop() {
  const confirmed = await confirmAction({
    title: "确认批量停止",
    message: `将停止已选择的 ${tunnelsState.tunnelSelection.length} 个 Tunnel 在本机的 cloudflared 进程。`,
    confirmButtonText: "确认停止"
  });
  if (confirmed) await runBatch("stop");
}

async function batchDelete() {
  const confirmed = await confirmAction({
    title: "批量删除 Tunnel",
    message: `确定要删除选中的 ${tunnelsState.tunnelSelection.length} 个 Tunnel 吗？此操作不可撤销。`,
    confirmButtonText: "删除",
    danger: true
  });
  if (confirmed) await runBatch("delete");
}

async function requestDeleteTunnel(tunnel) {
  const confirmed = await confirmAction({
    title: "删除 Tunnel",
    message: `确定要删除「${tunnel.name}」吗？其 ${mappingCount(tunnel)} 条路由配置将一并移除，此操作不可撤销。`,
    confirmButtonText: "删除",
    danger: true
  });
  if (!confirmed) return;
  try {
    await deleteTunnel(tunnel.id);
  } catch (e) {
    notify(e.message, "error");
  }
}

function isTunnelActionPending(tunnelId) {
  return actionState.value.tunnelId === tunnelId;
}

// Stopping only applies to a cloudflared process this host runs; a tunnel
// that is merely healthy elsewhere is "started" (with a takeover prompt).
function actionType(tunnel) {
  return health(tunnel).runningLocally ? "stop" : "start";
}

function actionButtonType(tunnel) {
  if (actionType(tunnel) === "stop") return "danger";
  return health(tunnel).online ? "warning" : "success";
}

function getTunnelActionLabel(tunnel) {
  if (actionState.value.tunnelId === tunnel.id) {
    return actionState.value.type === "start" ? "启动中" : "停止中";
  }
  if (actionType(tunnel) === "stop") return "停止";
  return health(tunnel).online ? "接管" : "启动";
}

async function handleTunnelAction(tunnel) {
  if (isTunnelActionPending(tunnel.id)) return;
  const type = actionType(tunnel);
  if (type === "stop") {
    const confirmed = await confirmAction({
      title: "确认停止 Tunnel",
      message: `将停止 Tunnel「${tunnel.name || tunnel.id}」的本机 cloudflared 进程。`,
      confirmButtonText: "确认停止"
    });
    if (!confirmed) return;
  }
  actionState.value = { tunnelId: tunnel.id, type };
  try {
    if (type === "stop") {
      await stopTunnel(tunnel.id);
    } else {
      await startTunnel(tunnel.id);
    }
  } finally {
    actionState.value = { tunnelId: null, type: "" };
  }
  // Cloudflare's status/connection count lags a few seconds behind.
  setTimeout(() => loadTunnels({ silent: true }), 4000);
}

function handleOpenLogs(tunnel) {
  openTunnelLogs(tunnel);
  showRuntime.value = true;
}

function handleEdit(tunnelId) {
  editTunnelId.value = tunnelId;
  showEditor.value = true;
}

function onTunnelCreated(tunnel) {
  if (tunnel?.id) {
    editTunnelId.value = tunnel.id;
    showEditor.value = true;
  }
}

function onEditorSaved() {
  refreshRuntimeStatus();
}

// Keep the URL clean when the drawer closes; refresh quietly to pick up
// server-side normalization of the just-edited tunnel.
watch(showEditor, (open, wasOpen) => {
  if (!open && wasOpen) {
    editTunnelId.value = "";
    if (route.query.edit) {
      router.replace({ path: "/tunnels", query: {} });
    }
    loadTunnels({ silent: true });
  }
});

watch(() => viewport.isMobile, (mobile) => {
  if (!mobile) selectMode.value = false;
});

onMounted(async () => {
  await ensureTunnelsLoaded();
  const deepLinkId = route.query.edit;
  if (deepLinkId) {
    editTunnelId.value = String(deepLinkId);
    showEditor.value = true;
  } else if (route.query.create) {
    showCreateModal.value = true;
    router.replace({ path: "/tunnels", query: {} });
  }
});

onBeforeUnmount(() => {
  clearTunnelSelection();
});
</script>

<style scoped>
.updated-at { color: var(--text-3); }
.icon-button.spinning .el-icon { animation: spin 0.9s linear infinite; }

/* Toolbar */
.toolbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.search-input { flex: 1 1 240px; max-width: 340px; }
.toolbar-row { display: flex; align-items: center; gap: 10px; flex: 999 1 auto; flex-wrap: wrap; }
.sort-group { display: flex; align-items: center; gap: 6px; }
.sort-select { width: 128px; }
.toolbar-trailing { display: flex; align-items: center; gap: var(--space-2); margin-left: auto; }
.select-all-check { margin-right: 4px; }
.select-toggle {
  height: 40px;
  padding: 0 4px;
  border: none;
  background: transparent;
  color: var(--accent);
  font-size: 16px;
  font-weight: 600;
  cursor: pointer;
}

/* Batch bar */
.batch-bar {
  position: sticky;
  top: 12px;
  z-index: 20;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-wrap: wrap;
  padding: 10px 14px;
  border-radius: var(--radius-md);
  background: var(--card);
  border: 1px solid var(--accent-ring);
  box-shadow: var(--shadow-toast);
}
.batch-count { font-size: 13px; font-weight: 600; color: var(--text); }
.batch-spacer { flex: 1; }
.batch-bar .el-button + .el-button { margin-left: 0; }
.batch-bar-enter-active, .batch-bar-leave-active { transition: opacity var(--motion-fast) var(--motion-ease), transform var(--motion-fast) var(--motion-ease); }
.batch-bar-enter-from, .batch-bar-leave-to { opacity: 0; transform: translateY(-6px); }

.batch-bar.floating {
  position: fixed;
  top: auto;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 60;
  flex-wrap: nowrap;
  gap: 8px;
  padding: 10px calc(12px + var(--safe-right)) calc(10px + var(--safe-bottom)) calc(12px + var(--safe-left));
  border-radius: 0;
  border: none;
  border-top: 0.5px solid var(--hairline);
  background: var(--chrome);
  -webkit-backdrop-filter: saturate(180%) blur(20px);
  backdrop-filter: saturate(180%) blur(20px);
  box-shadow: none;
}
.batch-bar.floating .batch-count { font-size: 12px; color: var(--text-2); white-space: nowrap; }
.batch-select-all {
  border: none;
  background: transparent;
  padding: 0 4px 0 0;
  color: var(--accent);
  font-size: 15px;
  font-weight: 600;
  white-space: nowrap;
}
.batch-sheet-enter-active, .batch-sheet-leave-active { transition: transform var(--motion-slow) var(--sheet-ease); }
.batch-sheet-enter-from, .batch-sheet-leave-to { transform: translateY(100%); }

/* List */
.tunnel-list { display: flex; flex-direction: column; gap: 12px; }

/* Skeleton */
.skeleton-tunnel-card { display: grid; gap: 12px; padding: var(--space-4); }
.skeleton-row { display: flex; align-items: center; gap: 10px; }
.skeleton-block { display: inline-block; }
.sk-dot { width: 8px; height: 8px; }
.sk-title { width: 160px; height: 16px; }
.sk-pill { width: 44px; height: 20px; }
.sk-tag { width: 120px; height: 24px; border-radius: var(--radius-xs); }
.sk-tag.wide { width: 170px; }
.sk-button { width: 84px; height: 30px; border-radius: var(--radius-sm); }
.sk-icon { width: 34px; height: 30px; border-radius: var(--radius-sm); }

/* Tunnel row */
.tunnel-row {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  padding: 14px 16px;
  transition: border-color var(--motion-fast) var(--motion-ease), background-color var(--motion-fast) var(--motion-ease);
}
.tunnel-row.is-action-running { border-color: var(--accent-ring); }
.tunnel-row.selected { border-color: var(--accent); background: color-mix(in oklab, var(--card) 92%, var(--accent)); }

.row-check-hit {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  margin: -6px -6px -6px -8px;
  flex-shrink: 0;
  cursor: pointer;
}
.row-check { width: 17px; height: 17px; margin: 0; accent-color: var(--accent); cursor: pointer; }

.row-identity {
  min-width: 170px;
  flex: 1 1 200px;
  display: grid;
  gap: 4px;
  padding: 4px 0;
  border: none;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.row-name-line { display: flex; align-items: center; gap: 8px; min-width: 0; }
.row-name { font-weight: 650; font-size: 14.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text); }
@media (hover: hover) {
  .row-identity:hover .row-name { color: var(--accent); }
}
.row-meta { font-size: 12px; color: var(--text-2); }

.row-chips { display: flex; flex-wrap: wrap; gap: 6px; flex: 2 1 260px; min-width: 0; }
.mapping-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  padding: 4px 9px;
  border-radius: var(--radius-xs);
  background: var(--card-2);
  border: 1px solid var(--border);
  font-size: 11.5px;
  color: var(--text-2);
  max-width: 260px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
  transition: border-color var(--motion-fast) var(--motion-ease), color var(--motion-fast) var(--motion-ease), transform var(--motion-fast) var(--spring);
}
.mapping-chip .el-icon { font-size: 10px; color: var(--text-3); flex-shrink: 0; }
.mapping-chip:active { transform: scale(0.96); }
@media (hover: hover) {
  .mapping-chip:hover { border-color: var(--accent); color: var(--accent); }
}
.mapping-empty { font-size: var(--fs-xs); color: var(--text-3); font-style: italic; align-self: center; }
.mapping-toggle {
  padding: 4px 9px;
  border-radius: var(--radius-xs);
  background: transparent;
  border: 1px solid var(--border);
  font-size: 11.5px;
  color: var(--accent);
  cursor: pointer;
}

.row-actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; margin-left: auto; }
.tunnel-action-button { position: relative; overflow: hidden; min-width: 84px; }
.tunnel-action-button.is-starting::after,
.tunnel-action-button.is-stopping::after {
  content: "";
  position: absolute;
  inset: -1px;
  border-radius: inherit;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.32), transparent);
  transform: translateX(-110%);
  animation: tunnel-action-sweep 1.05s ease-in-out infinite;
}
.tunnel-action-label { position: relative; z-index: 1; }

.dialog-hint { margin: 0 0 var(--space-3); font-size: var(--fs-sm); color: var(--text-2); line-height: var(--lh-base); }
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
.file-pick input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
.mono-textarea :deep(textarea) { font-family: var(--font-mono) !important; font-size: 12.5px; }

.list-enter-active, .list-leave-active { transition: opacity 200ms ease, transform 200ms ease; }
.list-enter-from, .list-leave-to { opacity: 0; transform: translateY(6px); }
.list-move { transition: transform 260ms var(--motion-ease); }

@keyframes tunnel-action-sweep { 100% { transform: translateX(110%); } }

/* ── Phones ─────────────────────────────── */
@media (max-width: 760px) {
  .page-header { flex-wrap: nowrap; align-items: flex-end; }
  .subtitle-text { display: none; }
  .toolbar { gap: 10px; }
  .search-input { max-width: none; flex-basis: 100%; }
  .toolbar-row { gap: 8px; flex-wrap: nowrap; width: 100%; }
  .filter-segment { flex: 1; min-width: 0; }
  .filter-segment .segmented-btn { padding: 0 6px; font-size: 13px; }
  .sort-select { width: 104px; }

  .tunnel-list { gap: 10px; }
  .tunnel-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
    padding: 14px;
    border-radius: 16px;
  }
  .tunnel-row.select-mode { grid-template-columns: auto minmax(0, 1fr); align-items: center; column-gap: 12px; }
  .tunnel-row.select-mode .row-chips { grid-column: 2; }
  .row-check-hit { margin: 0; width: 32px; height: 32px; grid-row: span 2; }
  .row-check { width: 22px; height: 22px; }
  .row-identity { min-width: 0; padding: 0; }
  .row-name { font-size: 16px; }
  .row-chips { flex-wrap: nowrap; margin: 0 -14px; padding: 0 14px; scroll-padding: 0 14px; }
  .row-actions { width: 100%; margin-left: 0; gap: 8px; }
  .tunnel-action-button { flex: 1; height: 40px; }
}

@media (prefers-reduced-motion: reduce) {
  .tunnel-action-button::after, .list-enter-active, .list-leave-active, .list-move,
  .batch-bar-enter-active, .batch-bar-leave-active, .batch-sheet-enter-active, .batch-sheet-leave-active { animation: none; transition: none; }
}
</style>
