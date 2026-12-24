<template>
  <el-drawer
    v-model="visible"
    direction="rtl"
    :size="drawerSize"
    :show-close="false"
    :before-close="confirmClose"
    aria-label="编辑 Tunnel"
    class="panel-drawer"
    destroy-on-close
    append-to-body
  >
    <div v-if="!tunnel" class="editor-loading">
      <el-icon class="spin-icon"><Loading /></el-icon>正在加载…
    </div>

    <template v-else>
      <header class="drawer-header">
        <div class="header-nav">
          <button v-if="viewport.isMobile" type="button" class="back-button" @click="requestClose">
            <el-icon><ArrowLeft /></el-icon>Tunnels
          </button>
          <div v-else class="header-kicker">编辑 Tunnel</div>
          <div class="header-trailing">
            <el-button size="small" plain :type="main.type" :icon="main.action === 'stop' ? VideoPause : VideoPlay" :loading="Boolean(pending)" @click="toggleConnector">{{ main.label }}</el-button>
            <button v-if="!viewport.isMobile" type="button" class="icon-button" title="关闭" aria-label="关闭" @click="requestClose">
              <el-icon><Close /></el-icon>
            </button>
          </div>
        </div>

        <form v-if="renaming" class="name-form" @submit.prevent="rename" @keyup.esc.stop="renaming = false">
          <el-input
            ref="nameInput"
            v-model="nameDraft"
            aria-label="Tunnel 名称"
            maxlength="64"
            autocapitalize="off"
            autocorrect="off"
            autocomplete="off"
            spellcheck="false"
            enterkeyhint="done"
          />
          <el-button type="primary" native-type="submit" :loading="savingName" :disabled="!nameDraft.trim()">保存</el-button>
          <el-button @click="renaming = false">取消</el-button>
        </form>
        <div v-else class="name-line">
          <h2 class="drawer-title" :title="tunnel.name">{{ tunnel.name }}</h2>
          <button type="button" class="icon-button borderless" title="重命名" aria-label="重命名" @click="startRename">
            <el-icon><EditPen /></el-icon>
          </button>
          <el-tag :type="health.tag" size="small" round>{{ health.label }}</el-tag>
        </div>
        <div class="header-meta mono">
          <span>{{ health.connections }} 连接</span>
          <span v-if="!tunnel.configuration?.error">{{ tunnel.configuration?.mappings?.length || 0 }} 路由</span>
          <span>创建于 {{ formatDateTime(tunnel.createdAt) }}</span>
          <button type="button" class="id-chip" :title="`复制 Tunnel ID：${tunnel.id}`" @click="copyText(tunnel.id, 'Tunnel ID')">
            <el-icon><CopyDocument /></el-icon>{{ tunnel.id.slice(0, 8) }}
          </button>
        </div>
      </header>

      <div class="drawer-body scroll-thin">
        <!-- Unknown routes must not be edited: saving would replace them. -->
        <div v-if="tunnel.configuration?.error" class="empty-state surface-card">
          <span class="empty-icon warn"><el-icon><WarningFilled /></el-icon></span>
          <div class="empty-title">没能读取这条 Tunnel 的路由</div>
          <div class="empty-desc">{{ tunnel.configuration.error }}</div>
          <el-button :loading="reloading" @click="reloadTunnel">重新读取</el-button>
        </div>

        <template v-else>
          <div class="section-head">
            <h3 class="section-title"><el-icon><Guide /></el-icon>路由映射</h3>
            <el-button size="small" :icon="Plus" @click="addRow">添加路由</el-button>
          </div>

          <p v-if="conflicting" class="panel-note warn">
            这条 Tunnel 的路由刚在别处被改过，现在保存会覆盖那些改动。
            <button type="button" class="text-button" @click="reload">放弃我的改动，载入最新的</button>
          </p>

          <transition-group v-if="rows.length" name="mapping" tag="div" class="mappings-list">
            <MappingRow
              v-for="(row, index) in rows"
              :key="row.key"
              v-model="rows[index]"
              :tunnel-id="tunnel.id"
              :index="index"
              :error="showErrors ? problems[index].error : ''"
              :shadowed-by="problems[index].shadowedBy"
              :published="savedHostnames.has(row.hostname.trim())"
              :autofocus="row.key === addedKey"
              @remove="removeRow(index)"
              @move="(target) => move(index, target)"
            />
          </transition-group>
          <div v-else class="empty-state mappings-empty">
            <span class="empty-icon"><el-icon><Guide /></el-icon></span>
            <div class="empty-desc">还没有路由。添加一条，把公网域名指向本地服务。</div>
            <el-button type="primary" :icon="Plus" @click="addRow">添加路由</el-button>
          </div>

          <p v-if="hiddenRules" class="panel-note">
            另有 {{ hiddenRules }} 条没有域名的规则是用其他工具创建的，这里不显示，保存时会原样保留。
          </p>
          <div ref="reportAnchor">
            <PublishReport v-if="report" :report="report" @close="report = null" />
          </div>
        </template>
      </div>

      <footer v-if="!tunnel.configuration?.error" class="drawer-footer">
        <span v-if="dirty" class="dirty-hint"><el-icon><WarningFilled /></el-icon>{{ viewport.isMobile ? "未保存" : "有未保存的改动" }}</span>
        <div class="footer-spacer"></div>
        <template v-if="!viewport.isMobile">
          <el-button :loading="dnsTask === 'check'" :disabled="Boolean(dnsTask)" @click="runDnsTask('check')">检查发布状态</el-button>
          <el-button :loading="dnsTask === 'sync'" :disabled="Boolean(dnsTask)" @click="runDnsTask('sync')">同步 DNS</el-button>
        </template>
        <el-dropdown v-else trigger="click" placement="top-end" @command="runDnsTask">
          <el-button :loading="Boolean(dnsTask)" :icon="Promotion">DNS</el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="check" :icon="Search">检查发布状态</el-dropdown-item>
              <el-dropdown-item command="sync" :icon="Refresh">同步 DNS 记录</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
        <el-button type="primary" class="save-button" :loading="saving" :disabled="!dirty" @click="save">保存路由</el-button>
      </footer>
    </template>
  </el-drawer>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch } from "vue";
import { onBeforeRouteLeave, onBeforeRouteUpdate } from "vue-router";
import {
  ArrowLeft, Close, CopyDocument, EditPen, Guide, Loading, Plus, Promotion, Refresh, Search, VideoPause, VideoPlay, WarningFilled
} from "@element-plus/icons-vue";
import { useApi } from "../../composables/useApi.js";
import { useClipboard } from "../../composables/useClipboard.js";
import { useCloudflared } from "../../composables/useCloudflared.js";
import { confirmAction } from "../../composables/useConfirm.js";
import { useConnectorActions } from "../../composables/useConnectorActions.js";
import { useRouteDraft } from "../../composables/useRouteDraft.js";
import { useToast } from "../../composables/useToast.js";
import { useTunnels } from "../../composables/useTunnels.js";
import { useViewport } from "../../composables/useViewport.js";
import { describeAction } from "../../utils/connectors.js";
import { formatDateTime } from "../../utils/formatters.js";
import MappingRow from "./MappingRow.vue";
import PublishReport from "./PublishReport.vue";

const visible = defineModel({ type: Boolean, required: true });
const props = defineProps({
  tunnelId: { type: String, default: "" }
});

const { findTunnel, healthOf, loadTunnels, renameTunnel, saveMappings, checkPublishStatus, syncDns } = useTunnels();
const { state: cfState } = useCloudflared();
const { startTunnel, stopTunnel } = useConnectorActions();
const { notify } = useApi();
const { pushToast } = useToast();
const { copyText } = useClipboard();
const { viewport } = useViewport();

// The tunnel being shown. The prop is already empty while the drawer slides out.
const currentId = shallowRef("");
const tunnel = computed(() => findTunnel(currentId.value));
const health = computed(() => healthOf(currentId.value));
const pending = computed(() => cfState.pending[currentId.value] || "");
const main = computed(() => describeAction(health.value, pending.value));
const hiddenRules = computed(() => tunnel.value?.configuration?.hiddenRules?.length || 0);
const savedHostnames = computed(
  () => new Set((tunnel.value?.configuration?.mappings || []).map((mapping) => mapping.hostname))
);

const { rows, dirty, problems, isValid, conflicting, reload, add, remove, insert, move, prepareSave } = useRouteDraft(tunnel);
const showErrors = shallowRef(false); // from the first attempt to save on
const addedKey = shallowRef(null);
const saving = shallowRef(false);
const reloading = shallowRef(false);

const report = shallowRef(null);
const reportAnchor = useTemplateRef("reportAnchor");
const dnsTask = shallowRef(""); // "check" | "sync" while it runs

const renaming = shallowRef(false);
const savingName = shallowRef(false);
const nameDraft = shallowRef("");
const nameInput = useTemplateRef("nameInput");

const windowWidth = shallowRef(window.innerWidth);
const drawerSize = computed(() => {
  if (viewport.isMobile) return "100%";
  // Capped on large screens for a readable editing column.
  return windowWidth.value <= 1024 ? "78%" : `${Math.min(Math.round(windowWidth.value * 0.6), 720)}px`;
});

// ------------------------------------------------------------ open and close

async function open(tunnelId) {
  currentId.value = tunnelId;
  reload();
  showErrors.value = false;
  addedKey.value = null;
  report.value = null;
  renaming.value = false;
  if (!tunnel.value) {
    await loadTunnels();
    if (!tunnel.value && visible.value && props.tunnelId === tunnelId) {
      notify("没有找到这条 Tunnel，它可能已被删除", "warning");
      visible.value = false;
    }
  }
}

watch(() => [visible.value, props.tunnelId], ([isOpen, tunnelId]) => {
  if (isOpen && tunnelId) open(tunnelId);
}, { immediate: true });

/** Resolves to whether the editor may be left, after dropping the changes if the user says so. */
async function canLeave() {
  if (!visible.value || !dirty.value) return true;
  const confirmed = await confirmAction({
    title: "未保存的改动",
    message: "路由有未保存的改动，确定要关闭吗？",
    confirmText: "放弃改动",
    cancelText: "继续编辑",
    danger: true
  });
  if (confirmed) reload();
  return confirmed;
}

async function confirmClose(done) {
  if (await canLeave()) done();
}

function requestClose() {
  confirmClose(() => { visible.value = false; });
}

// The browser's own ways out: Back, a swipe on a phone, reload, closing the tab.
onBeforeRouteUpdate(canLeave);
onBeforeRouteLeave(canLeave);

function warnBeforeUnload(event) {
  if (visible.value && dirty.value) event.preventDefault();
}

function trackWidth() {
  windowWidth.value = window.innerWidth;
}

onMounted(() => {
  window.addEventListener("beforeunload", warnBeforeUnload);
  window.addEventListener("resize", trackWidth);
});
onBeforeUnmount(() => {
  window.removeEventListener("beforeunload", warnBeforeUnload);
  window.removeEventListener("resize", trackWidth);
});

async function reloadTunnel() {
  reloading.value = true;
  await loadTunnels();
  reload();
  reloading.value = false;
}

// -------------------------------------------------------------------- header

async function startRename() {
  nameDraft.value = tunnel.value.name;
  renaming.value = true;
  await nextTick();
  nameInput.value?.focus();
}

async function rename() {
  const name = nameDraft.value.trim();
  if (name === tunnel.value.name) {
    renaming.value = false;
    return;
  }
  savingName.value = true;
  try {
    await renameTunnel(currentId.value, name);
    renaming.value = false;
    notify("名称已保存");
  } catch (error) {
    notify(error.message, "error");
  } finally {
    savingName.value = false;
  }
}

function toggleConnector() {
  if (main.value.action === "stop") {
    stopTunnel(currentId.value);
    return;
  }
  if (dirty.value) notify("启动时使用的是已保存的路由，未保存的改动还不会生效", "warning");
  startTunnel(currentId.value);
}

// -------------------------------------------------------------------- routes

function addRow() {
  addedKey.value = add();
}

function removeRow(index) {
  const tunnelId = currentId.value;
  const removed = remove(index);
  if (!removed.hostname) return;
  pushToast(`已删除路由 ${removed.hostname}，保存后生效`, "warning", {
    actionLabel: "撤销",
    sticky: true,
    onAction: () => {
      if (visible.value && currentId.value === tunnelId) insert(Math.min(index, rows.value.length), removed);
    }
  });
}

async function showReport(result) {
  report.value = result;
  await nextTick();
  reportAnchor.value?.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

async function save() {
  if (!isValid.value) {
    showErrors.value = true;
    notify("请先修正标红的路由", "warning");
    await nextTick();
    document.querySelector(".panel-drawer .mapping-row.invalid")?.scrollIntoView({ block: "center", behavior: "smooth" });
    return;
  }
  saving.value = true;
  try {
    const { mappings, onSaved } = prepareSave();
    const { configuration, dnsSync } = await saveMappings(currentId.value, mappings);
    onSaved(configuration.mappings);
    showErrors.value = false;
    const unpublished = dnsSync.summary?.unpublished || 0;
    if (dnsSync.error) {
      report.value = null;
      notify(`路由已保存，但 DNS 没有同步：${dnsSync.error}`, "warning");
    } else if (unpublished) {
      notify(`路由已保存，但有 ${unpublished} 个域名没有发布成功`, "warning");
      await showReport(dnsSync);
    } else {
      report.value = dnsSync.items.length ? dnsSync : null;
      notify("路由已保存");
    }
  } catch (error) {
    notify(error.message, "error");
  } finally {
    saving.value = false;
  }
}

async function runDnsTask(task) {
  dnsTask.value = task;
  try {
    await showReport(await (task === "sync" ? syncDns : checkPublishStatus)(currentId.value));
    if (task === "sync" && !report.value.summary.unpublished) notify("DNS 已同步");
  } catch (error) {
    notify(error.message, "error");
  } finally {
    dnsTask.value = "";
  }
}
</script>

<style scoped>
.editor-loading { display: flex; align-items: center; justify-content: center; gap: 8px; min-height: 320px; color: var(--text-2); }

.drawer-header {
  flex-shrink: 0;
  display: grid;
  gap: 8px;
  padding: 18px 24px 16px;
  border-bottom: 1px solid var(--border);
  background: var(--card);
}
.header-nav { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 34px; }
.header-kicker { font-size: 12px; font-weight: 600; color: var(--text-3); }
.header-trailing { display: flex; align-items: center; gap: 8px; }
.back-button {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  height: var(--touch);
  margin-left: -8px;
  padding: 0 8px 0 2px;
  border: none;
  background: transparent;
  color: var(--accent);
  font-size: 17px;
  cursor: pointer;
}
.back-button .el-icon { font-size: 22px; }
.name-line { display: flex; align-items: center; gap: 6px; min-width: 0; min-height: 34px; }
.name-line .el-tag { flex-shrink: 0; }
.drawer-title {
  margin: 0;
  min-width: 0;
  font-size: var(--fs-lg);
  font-weight: 700;
  letter-spacing: -0.01em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.name-form { display: flex; align-items: center; gap: 8px; }
.name-form .el-input { max-width: 360px; }
.name-form .el-button { margin: 0; }
.header-meta { display: flex; align-items: center; gap: 6px 14px; flex-wrap: wrap; font-size: 12px; color: var(--text-2); }
.id-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-pill);
  background: var(--card-2);
  color: var(--text-2);
  font: inherit;
  cursor: pointer;
}
.id-chip:hover { border-color: var(--accent); color: var(--accent); }

.drawer-body {
  flex: 1;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  gap: 16px;
  padding: 20px 24px 28px;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.section-head { display: flex; align-items: center; justify-content: space-between; }
.mappings-list { position: relative; display: grid; gap: 12px; }
.mappings-empty { border: 1px dashed var(--border-strong); border-radius: var(--radius-lg); background: var(--card); }

.drawer-footer {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 24px;
  border-top: 1px solid var(--border-strong);
  background: var(--card);
}
.drawer-footer .el-button { margin: 0; }
.footer-spacer { flex: 1; }
.dirty-hint { display: inline-flex; align-items: center; gap: 5px; font-size: 12.5px; font-weight: 600; color: var(--warning); white-space: nowrap; }
.dirty-hint .el-icon { font-size: 14px; }

.mapping-enter-active { transition: opacity 220ms ease, transform 260ms var(--motion-ease); }
.mapping-leave-active { position: absolute; left: 0; right: 0; transition: opacity 160ms ease, transform 160ms ease; }
.mapping-enter-from { opacity: 0; transform: translateY(-8px) scale(0.98); }
.mapping-leave-to { opacity: 0; transform: translateX(24px); }
.mapping-move { transition: transform 240ms var(--motion-ease); }

/* ── Phones: full-screen push view with iOS nav bar + safe areas ── */
@media (max-width: 760px) {
  .drawer-header {
    padding: calc(4px + var(--safe-top)) calc(16px + var(--safe-right)) 14px calc(16px + var(--safe-left));
  }
  .drawer-title { font-size: 24px; }
  .drawer-body { padding: 16px calc(16px + var(--safe-right)) 24px calc(16px + var(--safe-left)); }
  .drawer-footer {
    padding: 10px calc(16px + var(--safe-right)) calc(10px + var(--safe-bottom)) calc(16px + var(--safe-left));
  }
  .drawer-footer .el-button { height: 44px; }
  .save-button { flex: 1; }
}
@media (prefers-reduced-motion: reduce) {
  .mapping-enter-active, .mapping-leave-active, .mapping-move { transition: none; }
}
</style>
