<template>
  <div class="dashboard-page page-shell">
    <header class="page-header">
      <div>
        <div class="page-kicker">控制台</div>
        <h1 class="page-title">首页</h1>
        <p class="page-subtitle">Tunnel 与连接器运行总览</p>
      </div>
      <div class="page-header-actions">
        <button
          type="button"
          class="icon-button"
          :class="{ spinning: refreshing }"
          aria-label="刷新"
          :disabled="refreshing"
          @click="refresh"
        >
          <el-icon><Refresh /></el-icon>
        </button>
      </div>
    </header>

    <router-link v-if="tunnelsState.configured === false" to="/settings" class="setup-banner surface-card">
      <span class="setup-icon"><el-icon><Key /></el-icon></span>
      <span class="setup-copy">
        <strong>完成 Cloudflare 凭据配置</strong>
        <span>填写 Account ID 与 API Token 后即可管理 Tunnel。</span>
      </span>
      <el-icon class="setup-arrow"><ArrowRight /></el-icon>
    </router-link>

    <div v-if="showSkeleton" class="dashboard-skeleton">
      <div class="status-grid">
        <div v-for="item in 4" :key="item" class="stat-tile surface-card skeleton-card skeleton-shimmer">
          <span class="skeleton-block sk-icon"></span>
          <span class="skeleton-block sk-line short"></span>
          <span class="skeleton-block sk-line"></span>
        </div>
      </div>
      <div class="tunnel-overview">
        <div v-for="index in 3" :key="index" class="overview-card surface-card skeleton-overview skeleton-shimmer">
          <span class="skeleton-block sk-line wide"></span>
          <span class="skeleton-block sk-line short"></span>
        </div>
      </div>
    </div>

    <template v-else>
      <div class="status-grid">
        <component
          :is="signal.to ? 'router-link' : 'div'"
          v-for="(signal, index) in signals"
          :key="signal.label"
          :to="signal.to"
          class="stat-tile surface-card stagger-in"
          :class="{ 'interactive-surface': signal.to }"
          :style="{ '--i': index }"
        >
          <div class="stat-head">
            <span class="stat-icon" :class="signal.tone"><el-icon><component :is="signal.icon" /></el-icon></span>
            <span class="status-dot" :class="[signal.ok ? 'ok' : 'warn', { pulse: signal.live }]"></span>
          </div>
          <div class="stat-label">{{ signal.label }}</div>
          <div class="stat-value mono">{{ signal.value }}</div>
          <div v-if="signal.sub" class="stat-sub">{{ signal.sub }}</div>
        </component>
      </div>

      <section class="dashboard-section">
        <div class="section-head">
          <h3 class="section-title"><el-icon><Cpu /></el-icon>本机连接器</h3>
          <span class="section-meta mono">{{ cfState.cloudflared.runningCount }} / {{ cfState.cloudflared.processCount }} 运行中</span>
        </div>
        <div v-if="processes.length" class="process-list surface-card">
          <div v-for="p in processes" :key="p.tunnelId" class="process-row">
            <span class="status-dot" :class="p.running ? 'ok pulse' : 'idle'"></span>
            <div class="process-main">
              <div class="process-name">
                {{ p.tunnelName || p.tunnelId }}
                <span v-if="p.source === 'external'" class="process-tag">外部进程</span>
              </div>
              <div class="process-meta mono">
                <template v-if="p.running">PID {{ p.pid }} · 已运行 {{ formatDuration(p.startedAt, now) }}</template>
                <template v-else>已停止</template>
                <template v-if="p.hostnames?.length"> · {{ p.hostnames.length }} 个域名</template>
              </div>
            </div>
            <div class="process-actions">
              <button type="button" class="icon-button" aria-label="查看日志" title="日志" @click="openLogs(p)">
                <el-icon><Document /></el-icon>
              </button>
              <button
                v-if="p.running && p.manageable !== false"
                type="button"
                class="icon-button danger"
                aria-label="停止"
                title="停止"
                :disabled="stoppingId === p.tunnelId"
                @click="stopProcess(p)"
              >
                <el-icon v-if="stoppingId === p.tunnelId" class="spin-icon"><Loading /></el-icon>
                <el-icon v-else><VideoPause /></el-icon>
              </button>
            </div>
          </div>
        </div>
        <div v-else class="process-empty surface-card">
          <el-icon><VideoPause /></el-icon>
          <span>本机暂无 cloudflared 进程。在 Tunnels 中点击「启动」即可在本机运行。</span>
        </div>
      </section>

      <section class="dashboard-section">
        <div class="section-head">
          <h3 class="section-title"><el-icon><Connection /></el-icon>Tunnel 快速概览</h3>
          <router-link v-if="tunnels.length" to="/tunnels" class="section-link">
            全部 {{ tunnels.length }} 个<el-icon><ArrowRight /></el-icon>
          </router-link>
        </div>
        <div v-if="tunnels.length" class="tunnel-overview">
          <router-link
            v-for="(t, index) in overviewTunnels"
            :key="t.id"
            :to="{ path: '/tunnels', query: { edit: t.id } }"
            class="overview-card surface-card interactive-surface stagger-in"
            :style="{ '--i': index + 4 }"
          >
            <div class="overview-header">
              <span class="status-dot" :class="health(t).level"></span>
              <span class="overview-name">{{ t.name }}</span>
              <el-tag :type="health(t).tag" size="small" round>{{ health(t).label }}</el-tag>
            </div>
            <div class="overview-mappings">
              <span v-for="d in chipsFor(t).shown" :key="d" class="mapping-chip mono">
                <el-icon><Link /></el-icon>{{ d }}
              </span>
              <span v-if="chipsFor(t).hasMore" class="mapping-more mono">+{{ getMappingDomains(t).length - 2 }}</span>
              <span v-if="!getMappingDomains(t).length" class="mapping-empty">未配置路由</span>
            </div>
            <div class="overview-footer">
              <div class="overview-meta-group mono">
                <span>{{ t.connections || 0 }} 连接</span>
                <span>{{ getMappingDomains(t).length }} 路由</span>
              </div>
              <span class="overview-edit">编辑<el-icon><ArrowRight /></el-icon></span>
            </div>
          </router-link>
        </div>
        <div v-else-if="!tunnelsState.tunnelsLoading && tunnelsState.configured !== false" class="empty-state surface-card">
          <span class="empty-icon"><el-icon><Connection /></el-icon></span>
          <div class="empty-title">还没有 Tunnel</div>
          <div class="empty-desc">创建第一个 Tunnel，把本地服务安全地发布到公网。</div>
          <el-button type="primary" @click="router.push({ path: '/tunnels', query: { create: '1' } })">
            <el-icon class="el-icon--left"><Plus /></el-icon>新建 Tunnel
          </el-button>
        </div>
      </section>
    </template>

    <RuntimeViewer v-model="showRuntime" />
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { ElMessageBox } from "element-plus";
import {
  Refresh, Key, ArrowRight, Cpu, Connection, Document, VideoPause, Loading, Link, Plus
} from "@element-plus/icons-vue";
import { useTunnels } from "../composables/useTunnels.js";
import { useCloudflared } from "../composables/useCloudflared.js";
import { getDomainChips, getMappingDomains, getTunnelHealth, formatDuration } from "../utils/formatters.js";
import RuntimeViewer from "../components/monitoring/RuntimeViewer.vue";

const router = useRouter();
const { state: tunnelsState, loadTunnels, ensureTunnelsLoaded } = useTunnels();
const {
  state: cfState, runningTunnelIds, refreshRuntimeStatus, openTunnelLogs, stopTunnel
} = useCloudflared();

const tunnels = computed(() => tunnelsState.tunnels);
const refreshing = ref(false);
const showRuntime = ref(false);
const stoppingId = ref("");
const now = ref(Date.now());
const clock = setInterval(() => { now.value = Date.now(); }, 30000);
onBeforeUnmount(() => clearInterval(clock));

const showSkeleton = computed(
  () => (tunnelsState.tunnelsLoading && !tunnels.value.length) || !cfState.statusLoaded
);
const processes = computed(() => cfState.cloudflared.processes || []);

function health(t) {
  return getTunnelHealth(t, runningTunnelIds.value);
}

// Running / healthy tunnels first so the overview shows what matters.
const overviewTunnels = computed(() =>
  [...tunnels.value].sort((a, b) => health(b).rank - health(a).rank).slice(0, 6)
);
const onlineCount = computed(() => tunnels.value.filter((t) => health(t).online).length);

const shortVersion = computed(() => {
  const match = /(\d{4}\.\d+\.\d+)/.exec(cfState.cloudflared.binaryVersion || "");
  return match ? match[1] : "";
});

const signals = computed(() => [
  {
    label: "cloudflared",
    icon: "Cpu",
    ok: cfState.cloudflared.binaryExists,
    value: shortVersion.value || (cfState.cloudflared.binaryExists ? "已就绪" : "未安装"),
    sub: cfState.cloudflared.binaryExists ? "二进制可用" : "启动服务时自动下载"
  },
  {
    label: "API 凭据",
    icon: "Key",
    ok: tunnelsState.configured !== false,
    value: tunnelsState.configured === false ? "未配置" : tunnelsState.loadError ? "异常" : "已配置",
    sub: tunnelsState.loadError || (tunnelsState.configured === false ? "点击前往配置" : "加密存储"),
    to: "/settings"
  },
  {
    label: "本机进程",
    icon: "VideoPlay",
    ok: cfState.cloudflared.runningCount > 0,
    live: cfState.cloudflared.runningCount > 0,
    value: `${cfState.cloudflared.runningCount} / ${cfState.cloudflared.processCount}`,
    sub: cfState.cloudflared.runningCount ? "运行中" : "未运行"
  },
  {
    label: "Tunnels",
    icon: "Connection",
    ok: onlineCount.value > 0,
    value: `${onlineCount.value} / ${tunnels.value.length}`,
    sub: "在线 / 总数",
    to: "/tunnels"
  }
]);

function chipsFor(t) {
  return getDomainChips(getMappingDomains(t), 2, false);
}

async function refresh() {
  refreshing.value = true;
  try {
    await Promise.all([loadTunnels(), refreshRuntimeStatus()]);
  } finally {
    refreshing.value = false;
  }
}

function openLogs(p) {
  openTunnelLogs({ id: p.tunnelId });
  showRuntime.value = true;
}

async function stopProcess(p) {
  try {
    await ElMessageBox.confirm(`将停止「${p.tunnelName || p.tunnelId}」的本机 cloudflared 进程。`, "确认停止 Tunnel", {
      confirmButtonText: "确认停止",
      cancelButtonText: "取消",
      type: "warning",
      customClass: "panel-confirm"
    });
  } catch (_) {
    return;
  }
  stoppingId.value = p.tunnelId;
  try {
    await stopTunnel(p.tunnelId);
  } finally {
    stoppingId.value = "";
  }
}

onMounted(() => {
  ensureTunnelsLoaded();
  if (!cfState.statusLoaded) refreshRuntimeStatus();
});
</script>

<style scoped>
.dashboard-page {
  --dashboard-gap: 20px;
  --dashboard-card-gap: 14px;
  gap: var(--dashboard-gap);
}
.icon-button.spinning .el-icon { animation: spin 0.9s linear infinite; }

/* Onboarding banner */
.setup-banner {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 16px 18px;
  color: inherit;
  border-color: var(--warning);
  background: color-mix(in oklab, var(--card) 90%, var(--warning));
  animation: rise-in var(--motion-slow) var(--motion-ease);
}
.setup-banner:hover { text-decoration: none; }
.setup-icon {
  display: grid; place-items: center; flex-shrink: 0;
  width: 38px; height: 38px; border-radius: var(--radius-md);
  background: var(--warning-soft); color: var(--warning); font-size: 18px;
}
.setup-copy { display: grid; gap: 2px; flex: 1; min-width: 0; }
.setup-copy strong { font-size: 14px; }
.setup-copy span { font-size: 12.5px; color: var(--text-2); }
.setup-arrow { color: var(--text-3); }

/* Four tiles: 4-across when there is room, otherwise 2×2 (never 3+1). */
.status-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--dashboard-card-gap);
  margin: 0;
}
.dashboard-skeleton { display: grid; gap: var(--dashboard-gap); }

/* Stat tiles */
.stat-tile {
  display: grid;
  align-content: start;
  gap: 2px;
  padding: 16px 18px;
  color: inherit;
  min-width: 0;
}
a.stat-tile:hover { text-decoration: none; }
.stat-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
.stat-icon {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: var(--radius-md);
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 16px;
}
.stat-label { font-size: 12px; color: var(--text-2); }
.stat-value {
  font-size: 20px;
  font-weight: 650;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.stat-sub { font-size: 11.5px; color: var(--text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* Sections */
.dashboard-section { display: grid; gap: 12px; min-width: 0; }
.section-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); }
.section-meta { font-size: 12px; color: var(--text-3); }
.section-link { display: inline-flex; align-items: center; gap: 2px; font-size: 13px; font-weight: 600; }
.section-link:hover { text-decoration: none; }

/* Process list (iOS grouped-list look) */
.process-list { padding: 0; overflow: hidden; }
.process-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
}
.process-row + .process-row { border-top: 1px solid var(--border); }
.process-main { flex: 1; min-width: 0; display: grid; gap: 2px; }
.process-name { font-size: 14px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.process-tag { margin-left: 6px; padding: 1px 6px; border-radius: var(--radius-pill); background: var(--card-2); color: var(--text-2); font-size: 10.5px; font-weight: 600; }
.process-meta { font-size: 11.5px; color: var(--text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.process-actions { display: flex; gap: 6px; flex-shrink: 0; }
.icon-button.danger { color: var(--danger); }
.process-empty {
  display: flex; align-items: center; gap: 10px;
  padding: 14px 16px; font-size: 13px; color: var(--text-2);
}
.process-empty .el-icon { flex-shrink: 0; font-size: 18px; color: var(--text-3); }

/* Overview cards */
.tunnel-overview {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(300px, 100%), 1fr));
  gap: var(--dashboard-card-gap);
}
.overview-card {
  display: grid;
  gap: 12px;
  padding: 16px 18px;
  color: inherit;
}
.overview-card:hover { text-decoration: none; }
.overview-header { display: flex; align-items: center; gap: 8px; min-width: 0; }
.overview-name { flex: 1; min-width: 0; font-weight: 600; font-size: 14.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.overview-mappings { display: flex; flex-wrap: nowrap; gap: 6px; min-height: 26px; overflow: hidden; }
.mapping-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  padding: 4px 9px;
  border-radius: var(--radius-xs);
  background: var(--card-2);
  border: 1px solid var(--border);
  font-size: 12px;
  color: var(--text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mapping-chip .el-icon { flex-shrink: 0; font-size: 10px; color: var(--text-3); }
.mapping-more { flex-shrink: 0; align-self: center; font-size: 12px; color: var(--text-3); }
.mapping-empty { font-size: var(--fs-xs); color: var(--text-3); font-style: italic; align-self: center; }
.overview-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 12px;
  border-top: 1px solid var(--border);
}
.overview-meta-group { display: flex; gap: 14px; font-size: 12px; color: var(--text-2); }
.overview-edit {
  display: inline-flex; align-items: center; gap: 3px;
  font-size: var(--fs-xs); font-weight: 600; color: var(--accent);
  transition: opacity var(--motion-fast) var(--motion-ease), transform var(--motion-fast) var(--motion-ease);
}
/* Hide-until-hover only with a real pointer; touch screens always see it. */
@media (hover: hover) {
  .overview-edit { opacity: 0; transform: translateX(-4px); }
  .overview-card:hover .overview-edit { opacity: 1; transform: translateX(0); }
}

/* Skeletons */
.skeleton-card { display: grid; gap: 10px; pointer-events: none; }
.skeleton-overview { display: grid; gap: 14px; min-height: 110px; pointer-events: none; }
.sk-icon { width: 32px; height: 32px; border-radius: var(--radius-md); }
.sk-line { width: 72%; height: 12px; }
.sk-line.short { width: 38%; }
.sk-line.wide { width: 68%; height: 14px; }

@media (min-width: 1180px) {
  .status-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}

/* Phones: 2×2 stat grid, tighter cards */
@media (max-width: 760px) {
  .dashboard-page { --dashboard-gap: 18px; --dashboard-card-gap: 10px; }
  .stat-tile { padding: 14px; border-radius: 16px; }
  .stat-head { margin-bottom: 8px; }
  .stat-value { font-size: 18px; }
  .overview-card { padding: 14px; border-radius: 16px; }
  .process-row { padding: 12px 14px; }
}
</style>
