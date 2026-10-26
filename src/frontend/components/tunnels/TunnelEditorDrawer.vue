<template>
  <el-drawer
    v-model="visible"
    direction="rtl"
    :size="drawerSize"
    :show-close="false"
    :before-close="handleBeforeClose"
    aria-label="编辑 Tunnel"
    class="panel-drawer"
    destroy-on-close
    append-to-body
    @closed="onClosed"
  >
    <div v-if="!tunnel" class="editor-loading" v-loading="true" element-loading-text="加载 Tunnel 配置中…"></div>

    <template v-else>
      <div class="drawer-header">
        <div class="header-nav">
          <button v-if="viewport.isMobile" type="button" class="back-btn" @click="requestClose">
            <el-icon><ArrowLeft /></el-icon>Tunnels
          </button>
          <div v-else class="header-kicker">编辑 TUNNEL</div>
          <div class="header-trailing">
            <button
              type="button"
              class="status-toggle-btn"
              :class="isRunningLocally ? 'danger' : healthInfo.online ? 'warning' : 'success'"
              :disabled="togglingStatus"
              @click="toggleTunnelStatus"
            >
              <el-icon v-if="togglingStatus" class="spin-icon"><Loading /></el-icon>
              <el-icon v-else><component :is="isRunningLocally ? 'VideoPause' : 'VideoPlay'" /></el-icon>
              {{ isRunningLocally ? "停止" : healthInfo.online ? "接管" : "启动" }}
            </button>
            <button v-if="!viewport.isMobile" type="button" class="icon-button" aria-label="关闭" @click="requestClose">
              <el-icon><Close /></el-icon>
            </button>
          </div>
        </div>

        <div v-if="!nameEditing" class="name-display">
          <h1 class="drawer-title" :title="tunnel.name">{{ tunnel.name }}</h1>
          <button type="button" class="icon-button borderless" aria-label="重命名" @click="startRename"><el-icon><EditPen /></el-icon></button>
          <el-tag :type="healthInfo.tag" size="small" round>{{ healthInfo.label }}</el-tag>
        </div>
        <div v-else class="name-edit-row">
          <el-input
            ref="nameInputRef"
            v-model="nameDraft"
            class="name-draft-input"
            maxlength="64"
            autocapitalize="off"
            autocorrect="off"
            spellcheck="false"
            enterkeyhint="done"
            @keyup.enter="commitRename"
            @keyup.esc="cancelRename"
          />
          <button type="button" class="icon-button solid" aria-label="保存名称" :disabled="renaming" @click="commitRename">
            <el-icon v-if="renaming" class="spin-icon"><Loading /></el-icon>
            <el-icon v-else><Check /></el-icon>
          </button>
          <button type="button" class="icon-button" aria-label="取消" @click="cancelRename"><el-icon><Close /></el-icon></button>
        </div>
        <div class="header-meta mono">
          <span>{{ tunnel.connections || 0 }} 连接</span>
          <span>{{ mappingCount }} 路由</span>
          <span>{{ tunnel.createdAt ? formatDateTime(tunnel.createdAt) : "—" }}</span>
          <button type="button" class="id-chip" :title="`复制 Tunnel ID：${tunnel.id}`" @click="copyText(tunnel.id, 'Tunnel ID')">
            <el-icon><CopyDocument /></el-icon>{{ tunnel.id.slice(0, 8) }}
          </button>
        </div>
      </div>

      <div class="drawer-body scroll-thin">
        <div class="body-section-head">
          <h3 class="section-title"><el-icon><Guide /></el-icon>路由映射</h3>
          <el-button size="small" :icon="Plus" @click="addMapping">添加路由</el-button>
        </div>

        <transition-group v-if="mappingCount" name="mapping" tag="div" class="mappings-list">
          <div
            v-for="(mapping, idx) in tunnel.configuration?.mappings"
            :key="mapping._key"
            class="mapping-row surface-card"
            :class="{ invalid: errors[mapping._key] }"
          >
            <div class="mapping-head">
              <span class="mapping-index">{{ idx + 1 }}</span>
              <span class="mapping-head-label">公网域名</span>
              <a
                v-if="isPublishedHostname(mapping)"
                class="open-link"
                :href="`https://${mapping.hostname}${linkPath(mapping)}`"
                target="_blank"
                rel="noopener"
              >访问<el-icon><TopRight /></el-icon></a>
            </div>
            <div class="input-group">
              <el-icon class="input-group-icon"><Link /></el-icon>
              <input
                v-model.trim="mapping.hostname"
                class="bare-input mono"
                placeholder="sub.example.com"
                inputmode="url"
                autocapitalize="off"
                autocorrect="off"
                autocomplete="off"
                spellcheck="false"
                enterkeyhint="next"
                aria-label="公网域名"
              />
            </div>

            <div class="mapping-head">
              <span class="target-arrow"><el-icon><Bottom /></el-icon></span>
              <span class="mapping-head-label">本地服务</span>
            </div>
            <div v-if="isSplittableService(mapping.service)" class="proto-host-group">
              <button
                v-for="proto in ['http', 'https']"
                :key="proto"
                type="button"
                class="proto-btn"
                :class="{ active: splitService(mapping.service).proto === proto }"
                @click="setProto(mapping, proto)"
              >{{ proto }}</button>
              <span class="proto-sep">://</span>
              <input
                class="bare-input mono"
                :value="splitService(mapping.service).host"
                placeholder="localhost:8080"
                inputmode="url"
                autocapitalize="off"
                autocorrect="off"
                autocomplete="off"
                spellcheck="false"
                aria-label="本地服务地址"
                @input="setHost(mapping, $event.target.value)"
              />
              <button type="button" class="proto-other" title="使用 tcp/ssh/unix 等其他协议" @click="mapping.service = 'tcp://'">其他</button>
            </div>
            <div v-else class="input-group">
              <el-icon class="input-group-icon"><Monitor /></el-icon>
              <input
                v-model.trim="mapping.service"
                class="bare-input mono"
                placeholder="tcp://localhost:2222"
                inputmode="url"
                autocapitalize="off"
                autocorrect="off"
                autocomplete="off"
                spellcheck="false"
                aria-label="本地服务地址"
              />
              <button type="button" class="proto-other" @click="mapping.service = 'http://'">HTTP</button>
            </div>

            <div class="mapping-path-row">
              <input
                v-model.trim="mapping.path"
                class="bare-input path-input mono"
                placeholder="路径（可选，如 /api/*）"
                autocapitalize="off"
                autocorrect="off"
                autocomplete="off"
                spellcheck="false"
                aria-label="路径"
              />
              <div class="mapping-icon-actions">
                <el-icon v-if="mapping._testing" class="spin-icon test-spinner"><Loading /></el-icon>
                <el-tooltip
                  v-else-if="mapping._originTest"
                  :content="originTestDetail(mapping._originTest)"
                  placement="top"
                  :disabled="viewport.isTouch"
                >
                  <span class="origin-badge mono" :class="mapping._originTest.ok ? 'ok' : 'err'">
                    {{ mapping._originTest.ok ? `可达 ${mapping._originTest.status || ""}` : "不可达" }}
                  </span>
                </el-tooltip>
                <button type="button" class="icon-button" aria-label="测试源站连通性" title="测试源站" @click="handleTestOrigin(mapping)">
                  <el-icon><Aim /></el-icon>
                </button>
                <button
                  type="button"
                  class="icon-button"
                  :class="{ 'has-flags': hasAdvFlags(mapping) }"
                  :aria-expanded="Boolean(mapping._showAdvanced)"
                  aria-label="高级选项"
                  title="高级选项"
                  @click="mapping._showAdvanced = !mapping._showAdvanced"
                >
                  <el-icon><Operation /></el-icon>
                </button>
                <button type="button" class="icon-button danger" aria-label="删除路由" title="删除路由" @click="removeMapping(idx)">
                  <el-icon><Delete /></el-icon>
                </button>
              </div>
            </div>
            <p v-if="!mapping._originTest?.ok && mapping._originTest?.message" class="mapping-note err">{{ mapping._originTest.message }}</p>
            <p v-if="errors[mapping._key]" class="mapping-note err"><el-icon><WarningFilled /></el-icon>{{ errors[mapping._key] }}</p>

            <transition name="collapse-fade">
              <div v-if="mapping._showAdvanced" class="advanced-options">
                <label class="adv-check">
                  <input v-model="mapping.originRequest.noTLSVerify" type="checkbox" class="adv-checkbox" />
                  <span><span class="adv-title">跳过源站 TLS 校验</span><span class="adv-desc">noTLSVerify · 用于自签名证书的源站</span></span>
                </label>
                <label class="adv-check">
                  <input v-model="mapping.originRequest.disableChunkedEncoding" type="checkbox" class="adv-checkbox" />
                  <span><span class="adv-title">禁用分块传输编码</span><span class="adv-desc">disableChunkedEncoding · 兼容旧版 Web 服务器</span></span>
                </label>
                <label class="adv-check">
                  <input v-model="mapping.originRequest.http2Origin" type="checkbox" class="adv-checkbox" />
                  <span><span class="adv-title">使用 HTTP/2 连接源站</span><span class="adv-desc">http2Origin · 源站需支持 H2</span></span>
                </label>
              </div>
            </transition>
          </div>
        </transition-group>
        <div v-else class="mappings-empty">
          <span class="empty-icon"><el-icon><Guide /></el-icon></span>
          <div class="mappings-empty-text">还没有路由映射。添加一条，把公网域名指向本地服务。</div>
          <el-button type="primary" :icon="Plus" @click="addMapping">添加路由</el-button>
        </div>

        <div v-if="publishStatus" class="publish-section surface-card">
          <div class="publish-head">
            <h3 class="section-title"><el-icon><Promotion /></el-icon>DNS 发布状态</h3>
            <button type="button" class="icon-button borderless" aria-label="收起" @click="publishStatus = null"><el-icon><Close /></el-icon></button>
          </div>
          <div v-if="publishStatus.summary" class="publish-summary">
            <el-tag size="small" type="success" round>{{ publishStatus.summary.published }} 已发布</el-tag>
            <el-tag v-if="publishStatus.summary.warnings" size="small" type="warning" round>{{ publishStatus.summary.warnings }} 警告</el-tag>
            <el-tag v-if="publishStatus.summary.unpublished" size="small" type="danger" round>{{ publishStatus.summary.unpublished }} 未发布</el-tag>
          </div>
          <div class="publish-list">
            <div v-for="item in publishStatus.items || []" :key="item.hostname" class="publish-item">
              <div class="publish-item-head">
                <span class="publish-host mono">{{ item.hostname || "（未填写域名）" }}</span>
                <el-tag :type="publishTag(item.status)" size="small" round>{{ publishLabel(item.status) }}</el-tag>
              </div>
              <p v-if="item.message && item.status !== 'published'" class="publish-message">{{ item.message }}</p>
            </div>
          </div>
        </div>
      </div>

      <div class="drawer-footer">
        <transition name="collapse-fade">
          <span v-if="isDirty" class="dirty-hint">
            <el-icon><WarningFilled /></el-icon>{{ viewport.isMobile ? "未保存" : "有未保存的改动" }}
          </span>
        </transition>
        <div class="footer-spacer"></div>
        <template v-if="!viewport.isMobile">
          <el-button :loading="syncingDns" @click="handleSyncDns">同步 DNS</el-button>
          <el-button :loading="checkingPublish" @click="handleCheckPublish">检查发布状态</el-button>
        </template>
        <el-dropdown v-else trigger="click" placement="top-end" @command="onFooterCommand">
          <el-button :loading="syncingDns || checkingPublish" :icon="Promotion" aria-label="DNS 操作">DNS</el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="check" :icon="Search">检查发布状态</el-dropdown-item>
              <el-dropdown-item command="sync" :icon="Refresh">同步 DNS 记录</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
        <el-button type="primary" class="save-btn" :loading="saving" :disabled="!mappingsDirty" @click="handleSaveMappings">
          保存路由
        </el-button>
      </div>
    </template>
  </el-drawer>
</template>

<script setup>
import { ref, reactive, computed, nextTick, onBeforeUnmount, watch } from "vue";
import { ElMessageBox } from "element-plus";
import {
  Check, Plus, Delete, Link, Monitor, Bottom, Aim, EditPen, Close, ArrowLeft, CopyDocument, TopRight,
  Loading, Operation, Promotion, Guide, WarningFilled, Search, Refresh
} from "@element-plus/icons-vue";
import { useTunnels } from "../../composables/useTunnels.js";
import { useCloudflared } from "../../composables/useCloudflared.js";
import { useApi } from "../../composables/useApi.js";
import { useToast } from "../../composables/useToast.js";
import { useClipboard } from "../../composables/useClipboard.js";
import { useViewport } from "../../composables/useViewport.js";
import { formatDateTime, getTunnelHealth } from "../../utils/formatters.js";

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  tunnelId: { type: String, default: "" }
});
const emit = defineEmits(["update:modelValue", "saved"]);

const { state: tunnelsState, loadTunnels, saveMappings, checkPublishStatus, syncDns, testOrigin } = useTunnels();
const { runningTunnelIds, startTunnel, stopTunnel } = useCloudflared();
const { api, notify } = useApi();
const { pushToast } = useToast();
const { copyText } = useClipboard();
const { viewport } = useViewport();

const visible = computed({
  get: () => props.modelValue,
  set: (val) => emit("update:modelValue", val)
});

const tunnel = ref(null);
const saving = ref(false);
const checkingPublish = ref(false);
const syncingDns = ref(false);
const publishStatus = ref(null);
const togglingStatus = ref(false);
const errors = reactive({});

const nameEditing = ref(false);
const nameDraft = ref("");
const renaming = ref(false);
const nameInputRef = ref(null);

let keySeed = 0;
const nextKey = () => `m${Date.now().toString(36)}${(keySeed++).toString(36)}`;

const mappingCount = computed(() => tunnel.value?.configuration?.mappings?.length || 0);
const healthInfo = computed(() => getTunnelHealth(tunnel.value, runningTunnelIds.value));
const isRunningLocally = computed(() => healthInfo.value.runningLocally);

const HTTP_SERVICE_RE = /^(https?):\/\/(.*)$/i;
function isSplittableService(service) {
  return !service || HTTP_SERVICE_RE.test(service);
}
function splitService(service) {
  const m = HTTP_SERVICE_RE.exec(service || "");
  if (m) return { proto: m[1].toLowerCase(), host: m[2] };
  return { proto: "http", host: "" };
}
function setProto(mapping, proto) {
  const { host } = splitService(mapping.service);
  mapping.service = `${proto}://${host}`;
}
function setHost(mapping, host) {
  const { proto } = splitService(mapping.service);
  // Users often paste a full URL into the host box; keep only one scheme.
  const pasted = HTTP_SERVICE_RE.exec(host.trim());
  mapping.service = pasted ? `${pasted[1].toLowerCase()}://${pasted[2]}` : `${proto}://${host.trim()}`;
}
function hasAdvFlags(mapping) {
  return !!(mapping.originRequest?.noTLSVerify || mapping.originRequest?.disableChunkedEncoding || mapping.originRequest?.http2Origin);
}
function linkPath(mapping) {
  const path = (mapping.path || "").replace(/[*$^].*$/, "");
  return path.startsWith("/") ? path : "";
}

const windowWidth = ref(typeof window !== "undefined" ? window.innerWidth : 1280);
const drawerSize = computed(() => {
  const w = windowWidth.value;
  if (w <= 760) return "100%";
  if (w <= 1024) return "78%";
  // Cap the width on large/ultrawide screens for a readable editing column.
  return `${Math.min(Math.round(w * 0.6), 720)}px`;
});

// Baseline snapshot of the last saved name + mappings, used to detect unsaved edits.
const savedState = ref({ name: "", mappings: "[]" });

function snapshotMappings() {
  const mappings = tunnel.value?.configuration?.mappings || [];
  return JSON.stringify(
    mappings.map((m) => ({
      hostname: (m.hostname || "").trim(),
      service: (m.service || "").trim(),
      path: (m.path || "").trim(),
      originRequest: {
        noTLSVerify: Boolean(m.originRequest?.noTLSVerify),
        disableChunkedEncoding: Boolean(m.originRequest?.disableChunkedEncoding),
        http2Origin: Boolean(m.originRequest?.http2Origin)
      }
    }))
  );
}

const savedHostnames = computed(() => new Set(
  JSON.parse(savedState.value.mappings).map((m) => m.hostname).filter(Boolean)
));
const mappingsDirty = computed(() => Boolean(tunnel.value) && snapshotMappings() !== savedState.value.mappings);
const isDirty = computed(() => mappingsDirty.value);

function isPublishedHostname(mapping) {
  return Boolean(mapping.hostname) && savedHostnames.value.has(mapping.hostname.trim());
}

function prepareMapping(m) {
  if (!m._key) m._key = nextKey();
  if (m._showAdvanced === undefined) m._showAdvanced = false;
  if (!m.originRequest) m.originRequest = { noTLSVerify: false, disableChunkedEncoding: false, http2Origin: false };
  return m;
}

async function openTunnel(id) {
  publishStatus.value = null;
  tunnel.value = null;
  nameEditing.value = false;
  Object.keys(errors).forEach((key) => delete errors[key]);
  if (!id) return;
  let t = tunnelsState.tunnels.find((item) => item.id === id);
  if (!t) {
    await loadTunnels();
    t = tunnelsState.tunnels.find((item) => item.id === id);
  }
  if (!t) {
    notify("未找到该 Tunnel，可能已被删除", "warning");
    visible.value = false;
    return;
  }
  t.configuration = t.configuration || { mappings: [], catchAll: { service: "http_status:404" } };
  t.configuration.mappings = (t.configuration.mappings || []).map(prepareMapping);
  if (t.ui) t.ui.editing = true;
  tunnel.value = t;
  savedState.value = { name: t.name || "", mappings: snapshotMappings() };
}

// The drawer mutates the shared tunnel object directly, so discarding must
// restore the last saved snapshot to avoid leaking edits back into the list.
function revertToBaseline() {
  if (!tunnel.value) return;
  try {
    const baseMappings = JSON.parse(savedState.value.mappings);
    tunnel.value.configuration.mappings = baseMappings.map((m) => prepareMapping({
      hostname: m.hostname,
      service: m.service,
      path: m.path,
      originRequest: { ...m.originRequest }
    }));
  } catch (_) { /* keep current mappings if the snapshot can't be parsed */ }
}

async function handleBeforeClose(done) {
  if (!isDirty.value) {
    done();
    return;
  }
  try {
    await ElMessageBox.confirm("当前 Tunnel 有未保存的路由改动，确定要关闭吗？", "未保存的改动", {
      confirmButtonText: "放弃改动",
      cancelButtonText: "继续编辑",
      type: "warning",
      customClass: "panel-confirm",
      confirmButtonType: "danger"
    });
    revertToBaseline();
    done();
  } catch (_) { /* stay open */ }
}

function requestClose() {
  handleBeforeClose(() => { visible.value = false; });
}

function onClosed() {
  if (tunnel.value?.ui) tunnel.value.ui.editing = false;
}

function handleBeforeUnload(event) {
  if (!visible.value || !isDirty.value) return;
  event.preventDefault();
  event.returnValue = "";
}

function handleResize() {
  windowWidth.value = window.innerWidth;
}

watch(
  () => [props.modelValue, props.tunnelId],
  ([open, id], oldValue) => {
    const wasOpen = oldValue?.[0];
    const oldId = oldValue?.[1];
    if (open && (!wasOpen || id !== oldId)) {
      openTunnel(id);
    }
  },
  { immediate: true }
);

window.addEventListener("beforeunload", handleBeforeUnload);
window.addEventListener("resize", handleResize);
onBeforeUnmount(() => {
  window.removeEventListener("beforeunload", handleBeforeUnload);
  window.removeEventListener("resize", handleResize);
  if (tunnel.value?.ui) tunnel.value.ui.editing = false;
});

function addMapping() {
  if (!tunnel.value) return;
  tunnel.value.configuration.mappings.push(prepareMapping({
    hostname: "", service: "http://", path: "",
    originRequest: { noTLSVerify: false, disableChunkedEncoding: false, http2Origin: false }
  }));
  // Focus the new hostname field so the keyboard comes up right away.
  nextTick(() => {
    const inputs = document.querySelectorAll(".panel-drawer .mapping-row input[aria-label='公网域名']");
    const last = inputs[inputs.length - 1];
    last?.focus({ preventScroll: true });
    last?.scrollIntoView({ block: "center", behavior: "smooth" });
  });
}

function removeMapping(idx) {
  const mappings = tunnel.value?.configuration?.mappings;
  if (!mappings?.length) return;
  const [removed] = mappings.splice(idx, 1);
  delete errors[removed._key];
  pushToast(`已删除路由 ${removed.hostname || "(未命名)"}`, "warning", {
    actionLabel: "撤销",
    sticky: true,
    onAction: () => {
      if (tunnel.value?.configuration?.mappings && !tunnel.value.configuration.mappings.includes(removed)) {
        tunnel.value.configuration.mappings.splice(Math.min(idx, tunnel.value.configuration.mappings.length), 0, removed);
      }
    }
  });
}

function startRename() {
  nameDraft.value = tunnel.value.name;
  nameEditing.value = true;
  nextTick(() => nameInputRef.value?.focus());
}
function cancelRename() {
  nameEditing.value = false;
}
async function commitRename() {
  const val = (nameDraft.value || "").trim();
  if (!val || val === tunnel.value.name) {
    nameEditing.value = false;
    return;
  }
  renaming.value = true;
  try {
    await api(`/api/tunnels/${encodeURIComponent(tunnel.value.id)}`, {
      method: "PUT",
      body: JSON.stringify({ name: val })
    });
    tunnel.value.name = val;
    savedState.value = { ...savedState.value, name: val };
    nameEditing.value = false;
    notify("已更新 Tunnel 名称");
    emit("saved");
  } catch (e) {
    notify(e.message, "error");
  } finally {
    renaming.value = false;
  }
}

async function toggleTunnelStatus() {
  if (!tunnel.value || togglingStatus.value) return;
  const stopping = isRunningLocally.value;
  if (stopping) {
    try {
      await ElMessageBox.confirm(
        `将停止 Tunnel「${tunnel.value.name}」的本机 cloudflared 进程。`,
        "确认停止 Tunnel",
        { confirmButtonText: "确认停止", cancelButtonText: "取消", type: "warning", customClass: "panel-confirm" }
      );
    } catch (_) {
      return;
    }
  } else if (mappingsDirty.value) {
    notify("启动会使用已保存的路由，当前未保存的改动不会生效。", "warning");
  }
  togglingStatus.value = true;
  try {
    if (stopping) {
      await stopTunnel(tunnel.value.id);
    } else {
      await startTunnel(tunnel.value.id);
    }
  } finally {
    togglingStatus.value = false;
  }
}

const HOSTNAME_RE = /^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const SERVICE_RE = /^(https?|tcp|ssh|rdp|smb|unix|unix\+tls|http_status):\S+$/i;

// The server silently drops half-filled rows, so validate here first and
// tell the user exactly which row is wrong instead of losing it.
function validateMappings() {
  Object.keys(errors).forEach((key) => delete errors[key]);
  const seen = new Map();
  const mappings = tunnel.value.configuration.mappings;
  for (const m of mappings) {
    const hostname = (m.hostname || "").trim();
    const service = (m.service || "").trim();
    const emptyService = !service || /^(https?|tcp):\/\/$/i.test(service);
    if (!hostname && emptyService) continue; // blank row: dropped on save
    if (!hostname) errors[m._key] = "请填写公网域名";
    else if (!HOSTNAME_RE.test(hostname)) errors[m._key] = "域名格式不正确，例如 app.example.com";
    else if (emptyService) errors[m._key] = "请填写本地服务地址";
    else if (!SERVICE_RE.test(service)) errors[m._key] = "服务地址需包含协议，例如 http://localhost:8080";
    else {
      const key = `${hostname.toLowerCase()}|${(m.path || "").trim()}`;
      if (seen.has(key)) errors[m._key] = "与上方的路由重复（相同域名与路径）";
      seen.set(key, true);
    }
  }
  return Object.keys(errors).length === 0;
}

async function handleSaveMappings() {
  if (!validateMappings()) {
    notify("请先修正标红的路由", "warning");
    document.querySelector(".panel-drawer .mapping-row.invalid")?.scrollIntoView({ block: "center", behavior: "smooth" });
    return;
  }
  saving.value = true;
  try {
    const kept = tunnel.value.configuration.mappings.filter((m) => (m.hostname || "").trim());
    const mappings = kept.map((m) => ({
      hostname: m.hostname.trim(), service: m.service.trim(), path: (m.path || "").trim(),
      originRequest: m.originRequest
    }));
    const dnsSync = await saveMappings(tunnel.value, mappings);
    // Server returns fresh objects in the same order: keep row keys stable so
    // the list does not re-animate after every save.
    tunnel.value.configuration.mappings.forEach((m, i) => {
      m._key = kept[i]?._key;
      prepareMapping(m);
    });
    savedState.value = { ...savedState.value, mappings: snapshotMappings() };
    if (dnsSync?.items?.length) publishStatus.value = dnsSync;
    notify("路由已保存");
    emit("saved");
  } catch (e) {
    notify(e.message, "error");
  } finally {
    saving.value = false;
  }
}

const PUBLISH_LABELS = {
  published: "已发布",
  published_warning: "未开启代理",
  missing_record: "缺少记录",
  record_conflict: "记录冲突",
  record_mismatch: "指向其他目标",
  missing_hostname: "未填写域名",
  zone_not_found: "未找到 Zone"
};
function publishLabel(status) {
  return PUBLISH_LABELS[status] || status;
}
function publishTag(status) {
  if (status === "published") return "success";
  if (status === "published_warning") return "warning";
  return "danger";
}

function onFooterCommand(command) {
  if (command === "check") handleCheckPublish();
  else if (command === "sync") handleSyncDns();
}

async function handleCheckPublish() {
  checkingPublish.value = true;
  try {
    publishStatus.value = await checkPublishStatus(tunnel.value.id);
  } catch (e) {
    notify(e.message, "error");
  } finally {
    checkingPublish.value = false;
  }
}

async function handleSyncDns() {
  syncingDns.value = true;
  try {
    publishStatus.value = await syncDns(tunnel.value.id);
    notify("DNS 同步完成");
  } catch (e) {
    notify(e.message, "error");
  } finally {
    syncingDns.value = false;
  }
}

function originTestDetail(result) {
  if (result.ok) return `HTTP ${result.status} ${result.statusText || ""}`.trim();
  return result.message || "源站无法访问";
}

async function handleTestOrigin(mapping) {
  if (!mapping?.service || /^(https?):\/\/$/i.test(mapping.service)) {
    notify("请先填写服务地址", "warning");
    return;
  }
  mapping._testing = true;
  try {
    mapping._originTest = await testOrigin(
      tunnel.value.id, mapping.service,
      mapping.originRequest || { noTLSVerify: false, disableChunkedEncoding: false, http2Origin: false }
    );
  } catch (e) {
    notify(e.message, "error");
  } finally {
    mapping._testing = false;
  }
}
</script>

<style scoped>
.editor-loading { min-height: 320px; }

/* Header */
.drawer-header {
  flex-shrink: 0;
  display: grid;
  gap: 8px;
  padding: 18px 24px 16px;
  border-bottom: 1px solid var(--border);
  background: var(--card);
}
.header-nav { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 34px; }
.header-kicker { font-size: var(--fs-xs); letter-spacing: 0.08em; text-transform: uppercase; color: var(--text-3); font-weight: 600; }
.back-btn {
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
.back-btn .el-icon { font-size: 22px; }
.name-display { display: flex; align-items: center; gap: 6px; min-width: 0; }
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
.name-edit-row { display: flex; align-items: center; gap: 8px; }
.name-draft-input { max-width: 360px; }
.header-meta { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; font-size: 12px; color: var(--text-2); }
.id-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--border);
  background: var(--card-2);
  color: var(--text-2);
  font: inherit;
  cursor: pointer;
}
.id-chip:hover { color: var(--accent); border-color: var(--accent); }

.icon-button.solid { background: var(--accent); border-color: transparent; color: #fff; }
.icon-button.danger { color: var(--danger); }
@media (hover: hover) {
  .icon-button.danger:hover { border-color: var(--danger); color: var(--danger); }
}
.icon-button.has-flags { position: relative; color: var(--accent); }
.icon-button.has-flags::after {
  content: ""; position: absolute; top: 3px; right: 3px; width: 6px; height: 6px;
  border-radius: 50%; background: var(--accent);
}

.header-trailing { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
.status-toggle-btn {
  display: flex; align-items: center; gap: 5px;
  height: 32px;
  padding: 0 12px; border-radius: var(--radius-pill);
  background: transparent; font-size: 12.5px; font-weight: 600; cursor: pointer;
  white-space: nowrap;
  transition: transform var(--motion-fast) var(--spring);
}
.status-toggle-btn:active { transform: scale(0.95); }
.status-toggle-btn.danger { border: 1px solid var(--danger); color: var(--danger); background: var(--danger-soft); }
.status-toggle-btn.success { border: 1px solid var(--success); color: var(--success); background: var(--success-soft); }
.status-toggle-btn.warning { border: 1px solid var(--warning); color: var(--warning); background: var(--warning-soft); }
.status-toggle-btn:disabled { opacity: 0.6; cursor: not-allowed; }

/* Body */
.drawer-body {
  flex: 1;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  padding: 20px 24px 28px;
  display: grid;
  gap: 16px;
  align-content: start;
}
.body-section-head { display: flex; align-items: center; justify-content: space-between; }

.mappings-list { display: flex; flex-direction: column; gap: 12px; }
.mapping-row { padding: 14px 16px 16px; display: grid; gap: 8px; transition: border-color var(--motion-fast) var(--motion-ease); }
.mapping-row.invalid { border-color: var(--danger); }
.mapping-head { display: flex; align-items: center; gap: 8px; }
.mapping-head-label { font-size: 11.5px; font-weight: 600; color: var(--text-3); letter-spacing: 0.02em; }
.mapping-index, .target-arrow {
  flex-shrink: 0; width: 20px; height: 20px; display: grid; place-items: center;
  border-radius: 50%; background: var(--card-2); color: var(--text-2); font-size: 10.5px; font-weight: 700;
}
.target-arrow { border: 1px solid var(--border); font-size: 11px; }
.open-link {
  display: inline-flex; align-items: center; gap: 2px; margin-left: auto;
  font-size: 12px; font-weight: 600;
}
.open-link:hover { text-decoration: none; }

.input-group {
  min-width: 0; display: flex; align-items: center; gap: 7px;
  background: var(--input-bg); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 0 4px 0 10px;
  transition: border-color var(--motion-fast) var(--motion-ease), box-shadow var(--motion-fast) var(--motion-ease);
}
.input-group:focus-within, .proto-host-group:focus-within, .path-input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}
.input-group-icon { color: var(--text-3); font-size: 13px; flex-shrink: 0; }
.bare-input {
  flex: 1; min-width: 0; padding: 9px 0; border: none; background: transparent;
  color: var(--text); font-size: 13px; outline: none;
}
.bare-input.mono { font-family: var(--font-mono); }
.proto-host-group {
  min-width: 0; display: flex; align-items: center;
  background: var(--input-bg); border: 1px solid var(--border); border-radius: var(--radius-sm); overflow: hidden;
  transition: border-color var(--motion-fast) var(--motion-ease), box-shadow var(--motion-fast) var(--motion-ease);
}
.proto-btn {
  flex-shrink: 0; align-self: stretch; padding: 0 10px; border: none; background: transparent;
  color: var(--text-3); font-size: 11.5px; font-weight: 600; cursor: pointer; font-family: var(--font-mono);
  border-right: 1px solid var(--border);
}
.proto-btn.active { background: var(--accent-soft); color: var(--accent); }
.proto-sep { padding-left: 8px; color: var(--text-3); font-size: 12px; flex-shrink: 0; font-family: var(--font-mono); }
.proto-host-group .bare-input { padding: 9px 4px; }
.proto-other {
  flex-shrink: 0; align-self: stretch; padding: 0 10px; border: none; border-left: 1px solid var(--border);
  background: transparent; color: var(--text-3); font-size: 11px; font-weight: 600; cursor: pointer;
}
.proto-other:hover { color: var(--accent); }
.input-group .proto-other { margin-right: -4px; align-self: stretch; }

.mapping-path-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 2px; }
.path-input {
  flex: 1; min-width: 140px; border: 1px solid var(--border); border-radius: var(--radius-sm);
  padding: 8px 10px; font-size: 12.5px; background: var(--input-bg);
}
.mapping-icon-actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; margin-left: auto; }
.test-spinner { color: var(--accent); margin: 0 6px; }
.origin-badge { padding: 5px 9px; border-radius: 7px; font-size: 11.5px; font-weight: 600; white-space: nowrap; }
.origin-badge.ok { background: var(--success-soft); color: var(--success); }
.origin-badge.err { background: var(--danger-soft); color: var(--danger); }
.mapping-note { display: flex; align-items: center; gap: 5px; margin: 0; font-size: 12px; line-height: 1.45; }
.mapping-note.err { color: var(--danger); }

.advanced-options {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px;
  margin-top: 4px; padding-top: 14px; border-top: 1px solid var(--border);
}
.adv-check { display: flex; gap: 10px; cursor: pointer; }
.adv-checkbox { width: 18px; height: 18px; margin-top: 1px; flex-shrink: 0; accent-color: var(--accent); cursor: pointer; }
.adv-title { display: block; font-size: 13px; font-weight: 500; color: var(--text); }
.adv-desc { display: block; font-size: 11.5px; color: var(--text-2); margin-top: 2px; }

.mappings-empty {
  display: grid; justify-items: center; gap: 12px;
  text-align: center; padding: 40px 20px; color: var(--text-2);
  background: var(--card); border: 1px dashed var(--border-strong); border-radius: var(--radius-lg);
}
.mappings-empty .empty-icon {
  display: grid; place-items: center; width: 48px; height: 48px; border-radius: var(--radius-md);
  background: var(--accent-soft); color: var(--accent); font-size: 22px;
}
.mappings-empty-text { font-size: 13px; max-width: 280px; line-height: 1.5; }

.publish-section { padding: var(--space-4) var(--space-5) var(--space-5); display: grid; gap: var(--space-3); animation: rise-in var(--motion-slow) var(--motion-ease); }
.publish-head { display: flex; align-items: center; justify-content: space-between; }
.publish-summary { display: flex; gap: var(--space-2); flex-wrap: wrap; }
.publish-list { display: grid; gap: var(--space-2); }
.publish-item { padding: var(--space-2) var(--space-3); border-radius: var(--radius-sm); background: var(--card-2); font-size: var(--fs-sm); }
.publish-item-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
.publish-host { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.publish-message { margin: 6px 0 0; font-size: 12px; color: var(--text-2); line-height: 1.5; }

/* Footer */
.drawer-footer {
  flex-shrink: 0; padding: 12px 24px; border-top: 1px solid var(--border-strong);
  display: flex; align-items: center; gap: 10px; background: var(--card);
}
.drawer-footer .el-button + .el-button { margin-left: 0; }
.footer-spacer { flex: 1; }
.dirty-hint { display: inline-flex; align-items: center; gap: 5px; font-size: var(--fs-xs); font-weight: 600; color: var(--warning); white-space: nowrap; }
.dirty-hint .el-icon { font-size: 14px; }

.mapping-enter-active { transition: opacity 220ms ease, transform 260ms var(--motion-ease); }
.mapping-leave-active { transition: opacity 160ms ease, transform 160ms ease; }
.mapping-enter-from { opacity: 0; transform: translateY(-8px) scale(0.98); }
.mapping-leave-to { opacity: 0; transform: translateX(24px); }
.mapping-move { transition: transform 240ms var(--motion-ease); }

/* ── Phones: full-screen push view with iOS nav bar + safe areas ── */
@media (max-width: 760px) {
  .drawer-header {
    padding: calc(4px + var(--safe-top)) calc(16px + var(--safe-right)) 14px calc(16px + var(--safe-left));
    background: var(--chrome);
    -webkit-backdrop-filter: saturate(180%) blur(20px);
    backdrop-filter: saturate(180%) blur(20px);
  }
  .drawer-title { font-size: 24px; }
  .drawer-body { padding: 16px calc(16px + var(--safe-right)) 24px calc(16px + var(--safe-left)); }
  .mapping-row { padding: 14px; border-radius: 16px; }
  .bare-input { padding: 10px 0; }
  .path-input { padding: 9px 10px; min-width: 0; flex-basis: 100%; }
  .mapping-icon-actions { width: 100%; justify-content: flex-end; }
  .drawer-footer {
    padding: 10px calc(16px + var(--safe-right)) calc(10px + var(--safe-bottom)) calc(16px + var(--safe-left));
    background: var(--chrome);
    -webkit-backdrop-filter: saturate(180%) blur(20px);
    backdrop-filter: saturate(180%) blur(20px);
  }
  .save-btn { flex: 1.4; height: 44px; }
  .drawer-footer :deep(.el-dropdown) .el-button { height: 44px; }
}
@media (prefers-reduced-motion: reduce) {
  .mapping-enter-active, .mapping-leave-active, .mapping-move { transition: none; }
}
</style>
