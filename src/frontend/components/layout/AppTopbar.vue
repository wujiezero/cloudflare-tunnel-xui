<template>
  <header class="mobile-topbar" :class="{ scrolled }">
    <div class="topbar-inner">
      <BrandMark :size="28" :radius="8" class="topbar-brand" />
      <transition name="title-swap" mode="out-in">
        <span v-if="scrolled" key="title" class="topbar-title">{{ title }}</span>
        <span v-else key="brand" class="topbar-title brand">Tunnel XUI</span>
      </transition>
      <div class="spacer"></div>

      <router-link
        to="/dashboard"
        class="runtime-pill"
        :class="{ live: hasRunning }"
        :aria-label="hasRunning ? `${cfState.cloudflared.runningCount} 个连接器运行中` : '连接器未运行'"
      >
        <span class="status-dot" :class="hasRunning ? 'ok pulse' : 'idle'"></span>
        <span class="mono">{{ cfState.cloudflared.runningCount }}</span>
      </router-link>

      <el-dropdown trigger="click" placement="bottom-end" popper-class="topbar-menu" @command="onCommand">
        <button class="icon-button borderless" type="button" aria-label="更多">
          <el-icon><MoreFilled /></el-icon>
        </button>
        <template #dropdown>
          <el-dropdown-menu>
            <div class="menu-caption">外观</div>
            <el-dropdown-item
              v-for="opt in THEME_OPTIONS"
              :key="opt.value"
              :command="`theme:${opt.value}`"
              :icon="opt.icon"
            >
              <span class="menu-label">{{ opt.label }}</span>
              <el-icon v-if="themeState.mode === opt.value" class="menu-check"><Check /></el-icon>
            </el-dropdown-item>
            <el-dropdown-item divided command="logout" icon="SwitchButton" class="is-danger">
              退出登录<span v-if="authState.user" class="menu-user mono">{{ authState.user }}</span>
            </el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
    </div>
  </header>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useRoute } from "vue-router";
import { ElMessageBox } from "element-plus";
import { useTheme } from "../../composables/useTheme.js";
import { useAuth } from "../../composables/useAuth.js";
import { useCloudflared } from "../../composables/useCloudflared.js";
import BrandMark from "../common/BrandMark.vue";
import { THEME_OPTIONS } from "./navItems.js";

const route = useRoute();
const { state: themeState, setThemeMode } = useTheme();
const { state: authState, logout } = useAuth();
const { state: cfState } = useCloudflared();

const hasRunning = computed(() => cfState.cloudflared.runningCount > 0);
const title = computed(() => route.meta?.title || "Tunnel XUI");

// iOS large-title behaviour: once the in-page title scrolls away, the bar
// shows the compact page title and gains a hairline.
const scrolled = ref(false);
let frame = 0;
function onScroll() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    scrolled.value = window.scrollY > 44;
  });
}
onMounted(() => {
  onScroll();
  window.addEventListener("scroll", onScroll, { passive: true });
});
onBeforeUnmount(() => {
  window.removeEventListener("scroll", onScroll);
  cancelAnimationFrame(frame);
});

async function onCommand(command) {
  if (command.startsWith("theme:")) {
    setThemeMode(command.slice(6));
    return;
  }
  if (command === "logout") {
    try {
      await ElMessageBox.confirm("确定要退出当前账号吗？", "退出登录", {
        confirmButtonText: "退出",
        cancelButtonText: "取消",
        customClass: "panel-confirm",
        confirmButtonType: "danger"
      });
    } catch (_) {
      return;
    }
    await logout().catch(() => null);
  }
}
</script>

<style scoped>
.mobile-topbar {
  position: sticky;
  top: 0;
  z-index: 40;
  padding-top: var(--safe-top);
  background: var(--chrome);
  -webkit-backdrop-filter: saturate(180%) blur(20px);
  backdrop-filter: saturate(180%) blur(20px);
  border-bottom: 0.5px solid transparent;
  transition: border-color var(--motion-normal) var(--motion-ease);
}
.mobile-topbar.scrolled { border-bottom-color: var(--hairline); }
.topbar-inner {
  display: flex;
  align-items: center;
  gap: 10px;
  height: var(--topbar-h);
  padding: 0 calc(8px + var(--safe-right)) 0 calc(16px + var(--safe-left));
}
.topbar-title { font-size: 17px; font-weight: 600; color: var(--text); letter-spacing: -0.01em; white-space: nowrap; }
.topbar-title.brand { font-size: 15px; font-weight: 700; }
.spacer { flex: 1; }

.runtime-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 30px;
  padding: 0 11px;
  border-radius: var(--radius-pill);
  background: var(--card-2);
  border: 1px solid var(--border);
  color: var(--text-2);
  font-size: 13px;
  font-weight: 600;
}
.runtime-pill:hover { text-decoration: none; }
.runtime-pill.live { color: var(--success); background: var(--success-soft); border-color: transparent; }

.title-swap-enter-active, .title-swap-leave-active { transition: opacity 160ms ease, transform 160ms ease; }
.title-swap-enter-from { opacity: 0; transform: translateY(6px); }
.title-swap-leave-to { opacity: 0; transform: translateY(-6px); }
</style>

<style>
.topbar-menu .menu-caption {
  padding: 6px 12px 4px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  color: var(--text-3);
}
.topbar-menu .menu-label { flex: 1; }
.topbar-menu .menu-check { margin-left: 18px; color: var(--accent); }
.topbar-menu .menu-user { margin-left: 10px; font-size: 12px; color: var(--text-3); }
.topbar-menu .el-dropdown-menu__item { min-width: 180px; }
</style>
