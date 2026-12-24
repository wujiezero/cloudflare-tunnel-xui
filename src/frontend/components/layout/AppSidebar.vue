<template>
  <aside class="sidebar">
    <div class="sidebar-brand">
      <BrandMark :size="36" :radius="10" />
      <div class="brand-copy">
        <strong class="brand-text">Tunnel XUI</strong>
        <span class="brand-subtitle">隧道管理控制台</span>
      </div>
    </div>

    <nav class="sidebar-nav" aria-label="主导航">
      <span
        v-if="activeIndex >= 0"
        class="nav-indicator"
        :style="{ transform: `translateY(${activeIndex * NAV_STEP}px)` }"
        aria-hidden="true"
      ></span>
      <router-link
        v-for="item in NAV_ITEMS"
        :key="item.key"
        :to="item.to"
        class="nav-item"
        :class="{ active: isNavActive(route, item.to) }"
        :aria-current="isNavActive(route, item.to) ? 'page' : undefined"
      >
        <el-icon class="nav-icon"><component :is="item.icon" /></el-icon>
        <span class="nav-label">{{ item.label }}</span>
        <span v-if="item.key === 'tunnels' && totalTunnels" class="nav-badge mono">{{ totalTunnels }}</span>
      </router-link>
    </nav>

    <div class="sidebar-spacer"></div>

    <router-link to="/dashboard" class="status-widget">
      <div class="status-kicker">本机连接器</div>
      <div class="status-row">
        <span class="status-dot" :class="[connectorSummary.level, { pulse: connectorSummary.level === 'ok' }]"></span>
        <span class="status-text">{{ connectorSummary.text }}</span>
      </div>
      <div class="status-counts">{{ totalTunnels }} 个 Tunnel，{{ onlineCount }} 个在线</div>
    </router-link>
    <router-link :to="{ path: '/settings', hash: '#cloudflared' }" class="version-link">
      <span class="mono">cloudflared {{ binaryLabel }}</span>
      <span v-if="cfState.binary.updateAvailable" class="version-update">可升级</span>
    </router-link>

    <div class="sidebar-footer">
      <div class="segmented theme-switch" role="radiogroup" aria-label="主题">
        <button
          v-for="opt in THEME_OPTIONS"
          :key="opt.value"
          type="button"
          role="radio"
          class="segmented-btn"
          :class="{ active: themeState.mode === opt.value }"
          :aria-checked="themeState.mode === opt.value"
          @click="setThemeMode(opt.value)"
        >
          <el-icon><component :is="opt.icon" /></el-icon>{{ opt.label }}
        </button>
      </div>
      <button class="logout-btn" type="button" @click="handleLogout">
        <el-icon><SwitchButton /></el-icon>
        <span>退出登录</span>
        <span v-if="authState.user" class="logout-user mono">{{ authState.user }}</span>
      </button>
    </div>
  </aside>
</template>

<script setup>
import { computed } from "vue";
import { useRoute } from "vue-router";
import { SwitchButton } from "@element-plus/icons-vue";
import { useAuth } from "../../composables/useAuth.js";
import { useCloudflared } from "../../composables/useCloudflared.js";
import { useTheme } from "../../composables/useTheme.js";
import { useTunnels } from "../../composables/useTunnels.js";
import BrandMark from "../common/BrandMark.vue";
import { NAV_ITEMS, THEME_OPTIONS, isNavActive } from "./navItems.js";

const NAV_STEP = 42; // nav item height (40) + gap (2)

const route = useRoute();
const { state: themeState, setThemeMode } = useTheme();
const { state: authState, logout } = useAuth();
const { state: cfState, connectorSummary } = useCloudflared();
const { state: tunnelsState, onlineCount } = useTunnels();

const activeIndex = computed(() => NAV_ITEMS.findIndex((item) => isNavActive(route, item.to)));
const totalTunnels = computed(() => tunnelsState.tunnels.length);
const binaryLabel = computed(() => {
  const { version, state } = cfState.binary;
  return version || { missing: "未安装", broken: "无法运行" }[state] || "…";
});

async function handleLogout() {
  await logout().catch(() => null);
}
</script>

<style scoped>
.sidebar {
  position: sticky;
  top: 0;
  z-index: 30;
  width: 252px;
  flex-shrink: 0;
  height: 100vh;
  height: 100dvh;
  display: flex;
  flex-direction: column;
  padding-left: var(--safe-left);
  background: var(--sidebar);
  border-right: 1px solid var(--border);
  overflow-y: auto;
}

.sidebar-brand {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 22px 20px 18px;
  flex-shrink: 0;
}
.brand-copy { display: grid; gap: 1px; min-width: 0; }
.brand-text { font-size: 15px; font-weight: 700; letter-spacing: -0.01em; color: var(--text); }
.brand-subtitle { font-size: 12px; color: var(--text-3); }

.sidebar-nav { position: relative; padding: 4px 12px; display: flex; flex-direction: column; gap: 2px; flex-shrink: 0; }
.nav-indicator {
  position: absolute;
  top: 4px;
  left: 12px;
  right: 12px;
  height: 40px;
  border-radius: 9px;
  background: var(--accent-soft);
  box-shadow: inset 2.5px 0 0 var(--accent);
  transition: transform var(--motion-slow) var(--motion-ease);
}
.nav-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 11px;
  height: 40px;
  padding: 0 12px;
  border-radius: 9px;
  text-decoration: none;
  color: var(--text-2);
  font-size: 13.5px;
  font-weight: 500;
  transition: color var(--motion-fast) var(--motion-ease), background-color var(--motion-fast) var(--motion-ease);
}
.nav-item:hover { text-decoration: none; color: var(--text); }
@media (hover: hover) {
  .nav-item:not(.active):hover { background: var(--card-2); }
}
.nav-item.active { font-weight: 700; color: var(--text); }
.nav-icon { position: relative; font-size: 17px; flex-shrink: 0; color: var(--text-3); transition: color var(--motion-fast) var(--motion-ease); }
.nav-item.active .nav-icon { color: var(--accent); }
.nav-label { position: relative; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.nav-badge {
  position: relative;
  min-width: 22px;
  padding: 1px 7px;
  border-radius: var(--radius-pill);
  background: var(--card-2);
  border: 1px solid var(--border);
  color: var(--text-2);
  font-size: 11px;
  text-align: center;
}

.sidebar-spacer { flex: 1; min-height: 16px; }

.status-widget {
  display: block;
  margin: 0 16px 10px;
  padding: 13px 14px;
  border-radius: var(--radius-md);
  background: var(--card-2);
  border: 1px solid var(--border);
  color: inherit;
  flex-shrink: 0;
  transition: border-color var(--motion-fast) var(--motion-ease);
}
.status-widget:hover { text-decoration: none; border-color: var(--border-strong); }
.status-kicker { margin-bottom: 8px; font-size: 12px; font-weight: 600; color: var(--text-3); }
.status-row { display: flex; align-items: center; gap: 8px; margin-bottom: 5px; }
.status-text { font-size: 13px; color: var(--text); font-weight: 600; }
.status-counts { font-size: 12.5px; color: var(--text-2); }

.version-link {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-shrink: 0;
  margin: 0 16px 14px;
  padding: 0 2px;
  font-size: 12px;
  color: var(--text-2);
}
.version-update { padding: 1px 8px; border-radius: var(--radius-pill); background: var(--warning-soft); color: var(--warning); font-weight: 600; }

.sidebar-footer { flex-shrink: 0; margin: 0 16px 16px; display: grid; gap: 10px; }
.theme-switch { display: flex; }
.theme-switch .segmented-btn { padding: 0 6px; font-size: 12px; }

.logout-btn {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: transparent;
  color: var(--text-2);
  font-size: 12.5px;
  cursor: pointer;
  transition: color var(--motion-fast) var(--motion-ease), border-color var(--motion-fast) var(--motion-ease);
}
.logout-user { margin-left: auto; font-size: 11px; color: var(--text-3); }
.logout-btn:hover { color: var(--danger); border-color: var(--danger); }
</style>
