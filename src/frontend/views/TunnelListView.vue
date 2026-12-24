<template>
  <div class="tunnels-page page-shell">
    <header class="page-header">
      <div>
        <div class="page-kicker">控制台</div>
        <h1 class="page-title">Tunnels</h1>
        <p class="page-subtitle">
          <span class="subtitle-text">创建、配置并运行 Cloudflare Tunnel · </span>
          <span v-if="tunnelsState.lastLoadedAt">{{ updatedLabel }}更新</span>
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
              v-if="!viewport.isMobile"
              type="button"
              class="icon-button"
              :title="otherOrder.label"
              :aria-label="otherOrder.label"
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
                    <el-dropdown-item command="order" :icon="otherOrder.icon">{{ otherOrder.label }}</el-dropdown-item>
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
            <el-button size="small" :disabled="!tunnelsState.tunnelSelection.length" :loading="batchPending === 'start'" @click="runBatch('start', startTunnels)">启动</el-button>
            <el-button size="small" :disabled="!tunnelsState.tunnelSelection.length" :loading="batchPending === 'stop'" @click="runBatch('stop', stopTunnels)">停止</el-button>
            <el-button size="small" type="danger" plain :disabled="!tunnelsState.tunnelSelection.length" :loading="batchPending === 'delete'" @click="runBatch('delete', deleteTunnels)">删除</el-button>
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
        <TunnelRow
          v-for="(t, index) in filteredTunnels"
          :key="t.id"
          class="stagger-in"
          :style="{ '--i': index }"
          :tunnel="t"
          :health="healthOf(t.id)"
          :connector="connectorFor(t.id)"
          :pending="cfState.pending[t.id]"
          :selectable="showCheckboxes"
          :selected="selection.has(t.id)"
          @select="toggleRow(t.id)"
          @edit="openEditor(t.id)"
          @inspect="openRuntime(t.id)"
          @start="startTunnel(t.id)"
          @stop="stopTunnel(t.id)"
          @restart="restartTunnel(t.id)"
          @copy-id="copyText(t.id, 'Tunnel ID')"
          @delete="requestDelete(t)"
        />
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

    <TunnelImportDialog v-model="showImport" />
    <TunnelEditorDrawer v-model="showEditor" :tunnel-id="editTunnelId" />
    <TunnelCreateModal v-model="showCreateModal" @created="(tunnel) => openEditor(tunnel.id)" />
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, shallowRef, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  Connection, Download, Finished, Key, MoreFilled, Plus, Refresh, Search, SortDown, SortUp, Upload, WarningFilled
} from "@element-plus/icons-vue";
import { useApi } from "../composables/useApi.js";
import { useClipboard } from "../composables/useClipboard.js";
import { useCloudflared } from "../composables/useCloudflared.js";
import { confirmAction } from "../composables/useConfirm.js";
import { useConnectorActions } from "../composables/useConnectorActions.js";
import { useNow } from "../composables/useNow.js";
import { useRuntimeViewer } from "../composables/useRuntimeViewer.js";
import { useTunnels } from "../composables/useTunnels.js";
import { useViewport } from "../composables/useViewport.js";
import { formatRelativeTime } from "../utils/formatters.js";
import TunnelCreateModal from "../components/tunnels/TunnelCreateModal.vue";
import TunnelEditorDrawer from "../components/tunnels/TunnelEditorDrawer.vue";
import TunnelImportDialog from "../components/tunnels/TunnelImportDialog.vue";
import TunnelRow from "../components/tunnels/TunnelRow.vue";

const router = useRouter();
const route = useRoute();
const {
  state: tunnelsState, filteredTunnels, statusCounts, healthOf, loadTunnels, ensureTunnelsLoaded, deleteTunnel,
  toggleTunnelSelection, toggleAllFiltered, clearTunnelSelection, exportTunnels
} = useTunnels();
const { state: cfState, connectorFor, refreshStatus } = useCloudflared();
const { startTunnel, stopTunnel, restartTunnel, startTunnels, stopTunnels, deleteTunnels } = useConnectorActions();
const { openRuntime } = useRuntimeViewer();
const { notify } = useApi();
const { copyText } = useClipboard();
const { viewport } = useViewport();
const now = useNow();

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

/** What the sort direction button changes to. */
const otherOrder = computed(() =>
  tunnelsState.tunnelSortOrder === "asc" ? { label: "改为降序", icon: SortDown } : { label: "改为升序", icon: SortUp }
);

const showImport = shallowRef(false);
const showCreateModal = shallowRef(false);
const exporting = shallowRef(false);
const batchPending = shallowRef("");
// Phones only show checkboxes after the user asked for them.
const selectMode = shallowRef(false);

// The editor is part of the URL, so Back closes it, also with a swipe on a phone.
const editTunnelId = computed(() => String(route.query.edit || ""));
const showEditor = computed({
  get: () => Boolean(editTunnelId.value),
  set: (open) => { if (!open) closeEditor(); }
});

const updatedLabel = computed(() => formatRelativeTime(tunnelsState.lastLoadedAt, now.value));
const showSkeleton = computed(() => tunnelsState.tunnelsLoading && !tunnelsState.tunnels.length);
const showCheckboxes = computed(() => !viewport.isMobile || selectMode.value);
const noResultsAfterFilter = computed(
  () => !tunnelsState.tunnelsLoading && tunnelsState.tunnels.length > 0 && filteredTunnels.value.length === 0
);
const selection = computed(() => new Set(tunnelsState.tunnelSelection));
const allFilteredSelected = computed(
  () => filteredTunnels.value.length > 0 && filteredTunnels.value.every((t) => selection.value.has(t.id))
);
const someFilteredSelected = computed(
  () => !allFilteredSelected.value && filteredTunnels.value.some((t) => selection.value.has(t.id))
);

function clearFilters() {
  tunnelsState.tunnelSearch = "";
  tunnelsState.tunnelStatusFilter = "all";
}

function toggleSortOrder() {
  tunnelsState.tunnelSortOrder = tunnelsState.tunnelSortOrder === "asc" ? "desc" : "asc";
}

function toggleRow(tunnelId) {
  if (viewport.isMobile) selectMode.value = true;
  toggleTunnelSelection(tunnelId);
}

function exitSelectMode() {
  selectMode.value = false;
  clearTunnelSelection();
}

function refreshAll() {
  return Promise.all([loadTunnels(), refreshStatus()]);
}

function onToolbarCommand(command) {
  if (command === "select") selectMode.value = true;
  else if (command === "order") toggleSortOrder();
  else if (command === "export") handleExport();
  else if (command === "import") showImport.value = true;
}

async function handleExport() {
  exporting.value = true;
  try {
    await exportTunnels();
    notify("Tunnel 配置已导出");
  } catch (error) {
    notify(error.message, "error");
  } finally {
    exporting.value = false;
  }
}

async function runBatch(action, task) {
  batchPending.value = action;
  try {
    await task([...tunnelsState.tunnelSelection]);
    if (!tunnelsState.tunnelSelection.length) selectMode.value = false;
  } catch (error) {
    notify(error.message, "error");
  } finally {
    batchPending.value = "";
  }
}

async function requestDelete(tunnel) {
  const routes = tunnel.configuration?.mappings?.length || 0;
  const confirmed = await confirmAction({
    title: "删除 Tunnel",
    message:
      `确定要删除「${tunnel.name}」吗？${routes ? `它的 ${routes} 条路由会一并删除，` : ""}无法恢复。` +
      (routes ? "Cloudflare DNS 里指向它的 CNAME 记录会留下，需要到 Cloudflare 控制台清理。" : ""),
    confirmText: "删除",
    danger: true
  });
  if (!confirmed) return;
  try {
    await deleteTunnel(tunnel.id);
    notify(`「${tunnel.name}」已删除`, "info");
  } catch (error) {
    notify(error.message, "error");
  }
}

function openEditor(tunnelId) {
  router.push({ path: "/tunnels", query: { edit: tunnelId } });
}

function closeEditor() {
  // Going back where that leads to the list keeps the next Back from opening the editor again.
  if (window.history.state?.back === "/tunnels") router.back();
  else router.replace("/tunnels");
}

watch(() => viewport.isMobile, () => {
  selectMode.value = false;
});

onMounted(async () => {
  await ensureTunnelsLoaded();
  if (route.query.create) {
    showCreateModal.value = true;
    router.replace("/tunnels");
  }
});

onBeforeUnmount(clearTunnelSelection);
</script>

<style scoped>

/* Toolbar */
.toolbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.search-input { flex: 1 1 240px; max-width: 340px; }
.toolbar-row { display: flex; align-items: center; gap: 10px; flex: 999 1 auto; flex-wrap: wrap; }
.sort-group { display: flex; align-items: center; gap: 6px; }
.sort-select { width: 128px; }
.toolbar-trailing { display: flex; align-items: center; gap: var(--space-2); margin-left: auto; }
.toolbar-trailing .el-button { margin: 0; }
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
  min-height: calc(var(--tabbar-h) + var(--safe-bottom) + 1px); /* takes the place of the tab bar */
  padding: 7px calc(12px + var(--safe-right)) calc(7px + var(--safe-bottom)) calc(12px + var(--safe-left));
  border-radius: 0;
  border: none;
  border-top: 0.5px solid var(--hairline);
  background: var(--card);
  box-shadow: none;
}
.batch-bar.floating .el-button { height: 38px; padding: 0 14px; font-size: 14px; }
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

.list-enter-active, .list-leave-active { transition: opacity 200ms ease, transform 200ms ease; }
.list-enter-from, .list-leave-to { opacity: 0; transform: translateY(6px); }
.list-move { transition: transform 260ms var(--motion-ease); }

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
}

@media (prefers-reduced-motion: reduce) {
  .list-enter-active, .list-leave-active, .list-move,
  .batch-bar-enter-active, .batch-bar-leave-active, .batch-sheet-enter-active, .batch-sheet-leave-active { transition: none; }
}
</style>
