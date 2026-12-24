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
        <router-link
          v-for="(signal, index) in signals"
          :key="signal.label"
          :to="signal.to"
          class="stat-tile surface-card interactive-surface stagger-in"
          :style="{ '--i': index }"
        >
          <div class="stat-head">
            <span class="stat-icon"><el-icon><component :is="signal.icon" /></el-icon></span>
            <span class="status-dot" :class="[signal.level, { pulse: signal.live }]"></span>
          </div>
          <div class="stat-label">{{ signal.label }}</div>
          <div class="stat-value mono">{{ signal.value }}</div>
          <div class="stat-sub" :class="{ notable: signal.notable }">{{ signal.sub }}</div>
        </router-link>
      </div>

      <section id="connectors" class="dashboard-section">
        <div class="section-head">
          <h3 class="section-title"><el-icon><Cpu /></el-icon>本机连接器</h3>
        </div>
        <div v-if="cfState.connectors.length" class="connector-list surface-card">
          <ConnectorRow
            v-for="item in cfState.connectors"
            :key="item.tunnelId"
            :connector="item"
            :pending="cfState.pending[item.tunnelId]"
            :binary-version="cfState.binary.version"
            @start="startTunnel(item.tunnelId)"
            @stop="stopTunnel(item.tunnelId)"
            @restart="restartTunnel(item.tunnelId)"
            @dismiss="dismissConnector(item.tunnelId)"
            @inspect="openRuntime(item.tunnelId)"
          />
        </div>
        <div v-else class="connectors-empty surface-card">
          <el-icon><VideoPause /></el-icon>
          <span>本机没有运行任何 Tunnel。在 <router-link to="/tunnels">Tunnels</router-link> 中点击「启动」，就会在这里看到它的状态。</span>
        </div>
      </section>

      <section v-if="tunnelsState.configured !== false" class="dashboard-section">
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
              <span class="status-dot" :class="healthOf(t.id).level"></span>
              <span class="overview-name">{{ t.name }}</span>
              <el-tag :type="healthOf(t.id).tag" size="small" round>{{ healthOf(t.id).label }}</el-tag>
            </div>
            <div class="overview-domains">
              <span v-for="domain in chipsFor(t).shown" :key="domain" class="domain-chip mono">
                <el-icon><Link /></el-icon><span class="domain-chip-text">{{ domain }}</span>
              </span>
              <span v-if="chipsFor(t).hidden" class="overview-more mono">+{{ chipsFor(t).hidden }}</span>
              <span v-if="!chipsFor(t).shown.length" class="overview-empty">{{ t.configuration?.error ? "路由读取失败" : "未配置路由" }}</span>
            </div>
            <div class="overview-footer">
              <div class="overview-counts mono">
                <span>{{ healthOf(t.id).connections }} 连接</span>
                <span v-if="!t.configuration?.error">{{ getMappingDomains(t).length }} 路由</span>
              </div>
              <span class="overview-edit">编辑<el-icon><ArrowRight /></el-icon></span>
            </div>
          </router-link>
        </div>
        <div v-else-if="!tunnelsState.tunnelsLoading" class="empty-state surface-card">
          <span class="empty-icon"><el-icon><Connection /></el-icon></span>
          <div class="empty-title">还没有 Tunnel</div>
          <div class="empty-desc">创建第一个 Tunnel，把本地服务安全地发布到公网。</div>
          <el-button type="primary" @click="router.push({ path: '/tunnels', query: { create: '1' } })">
            <el-icon class="el-icon--left"><Plus /></el-icon>新建 Tunnel
          </el-button>
        </div>
      </section>
    </template>
  </div>
</template>

<script setup>
import { computed, onMounted, shallowRef } from "vue";
import { useRouter } from "vue-router";
import { ArrowRight, Connection, Cpu, Key, Link, Plus, Refresh, VideoPause, VideoPlay } from "@element-plus/icons-vue";
import { useCloudflared } from "../composables/useCloudflared.js";
import { useConnectorActions } from "../composables/useConnectorActions.js";
import { useRuntimeViewer } from "../composables/useRuntimeViewer.js";
import { useTunnels } from "../composables/useTunnels.js";
import { getDomainChips, getMappingDomains } from "../utils/formatters.js";
import ConnectorRow from "../components/connectors/ConnectorRow.vue";

const router = useRouter();
const { state: tunnelsState, healthOf, onlineCount, loadTunnels, ensureTunnelsLoaded } = useTunnels();
const { state: cfState, activeConnectors, connectedCount, refreshStatus } = useCloudflared();
const { startTunnel, stopTunnel, restartTunnel, dismissConnector } = useConnectorActions();
const { openRuntime } = useRuntimeViewer();

const tunnels = computed(() => tunnelsState.tunnels);
const refreshing = shallowRef(false);
const showSkeleton = computed(
  () => (tunnelsState.tunnelsLoading && !tunnels.value.length) || !cfState.loaded
);

// Running / healthy tunnels first so the overview shows what matters.
const overviewTunnels = computed(() =>
  [...tunnels.value].sort((a, b) => healthOf(b.id).rank - healthOf(a.id).rank).slice(0, 6)
);

function chipsFor(tunnel) {
  return getDomainChips(getMappingDomains(tunnel), 2, false);
}

const binarySignal = computed(() => {
  const { state, version, download, latestVersion, updateAvailable } = cfState.binary;
  if (version && cfState.upgrade?.active) return { level: "warn", value: version, sub: "正在升级", notable: true };
  if (download || cfState.upgrade?.active) return { level: "warn", value: "安装中", sub: "完成后即可启动 Tunnel" };
  if (state === "missing") return { level: "err", value: "未安装", sub: "点击前往安装", notable: true };
  if (state === "broken") return { level: "err", value: "无法运行", sub: "点击查看原因", notable: true };
  if (updateAvailable) return { level: "warn", value: version, sub: `可升级到 ${latestVersion}`, notable: true };
  return { level: "ok", value: version || "—", sub: latestVersion ? "已是最新版本" : "可用" };
});

const connectorSignal = computed(() => {
  const active = activeConnectors.value.length;
  const failed = cfState.connectors.filter((item) => item.state === "failed").length;
  const value = `${connectedCount.value} / ${active + failed}`;
  if (failed) return { level: "err", value, sub: `${failed} 个启动失败`, notable: true };
  if (!active) return { level: "idle", value, sub: "未运行" };
  return connectedCount.value === active
    ? { level: "ok", live: true, value, sub: "全部已连接" }
    : { level: "warn", value, sub: `${active - connectedCount.value} 个未连上`, notable: true };
});

const credentialsSignal = computed(() => {
  if (tunnelsState.configured === false) return { level: "warn", value: "未配置", sub: "点击前往配置", notable: true };
  if (tunnelsState.loadError) return { level: "err", value: "异常", sub: tunnelsState.loadError, notable: true };
  return { level: "ok", value: "已配置", sub: "加密存储" };
});

const signals = computed(() => [
  { label: "cloudflared", icon: Cpu, to: { path: "/settings", hash: "#cloudflared" }, ...binarySignal.value },
  { label: "API 凭据", icon: Key, to: "/settings", ...credentialsSignal.value },
  { label: "本机连接器", icon: VideoPlay, to: "/tunnels", ...connectorSignal.value },
  {
    label: "Tunnels",
    icon: Connection,
    to: "/tunnels",
    level: onlineCount.value ? "ok" : "idle",
    value: `${onlineCount.value} / ${tunnels.value.length}`,
    sub: "在线 / 总数"
  }
]);

async function refresh() {
  refreshing.value = true;
  await Promise.all([loadTunnels(), refreshStatus()]);
  refreshing.value = false;
}

onMounted(() => {
  ensureTunnelsLoaded();
  if (!cfState.loaded) refreshStatus();
});
</script>

<style scoped>
.dashboard-page {
  --dashboard-gap: 20px;
  --dashboard-card-gap: 14px;
  gap: var(--dashboard-gap);
}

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
.stat-tile:hover { text-decoration: none; }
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
.stat-sub { font-size: 12px; color: var(--text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.stat-sub.notable { font-weight: 600; color: var(--text); }

/* Sections */
.dashboard-section { display: grid; gap: 12px; min-width: 0; }
.section-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); }
.section-link { display: inline-flex; align-items: center; gap: 2px; font-size: 13px; font-weight: 600; }
.section-link:hover { text-decoration: none; }

/* Connector list (iOS grouped-list look) */
.connector-list { overflow: hidden; }
.connector-list > * + * { border-top: 1px solid var(--border); }
.connectors-empty {
  display: flex; align-items: center; gap: 10px;
  padding: 14px 16px; font-size: 13px; color: var(--text-2);
}
.connectors-empty .el-icon { flex-shrink: 0; font-size: 18px; color: var(--text-3); }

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
.overview-domains { display: flex; align-items: center; gap: 6px; min-height: 28px; min-width: 0; }
.overview-more { flex-shrink: 0; font-size: 12px; color: var(--text-2); }
.overview-empty { font-size: 12.5px; color: var(--text-3); }
.overview-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 12px;
  border-top: 1px solid var(--border);
}
.overview-counts { display: flex; gap: 14px; font-size: 12px; color: var(--text-2); }
.overview-edit {
  display: inline-flex; align-items: center; gap: 3px;
  font-size: 12px; font-weight: 600; color: var(--accent);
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
}
</style>
