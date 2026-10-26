<template>
  <!-- The splash swaps out without a transition: an out-in leave waits on
       requestAnimationFrame, which background/throttled tabs (e.g. a link
       opened behind on iOS) may not run, stalling the first paint. -->
  <div v-if="!authState.checked" class="app-splash" aria-busy="true">
    <BrandMark :size="56" :radius="15" class="splash-mark" />
  </div>
  <transition v-else name="app-fade" mode="out-in">
    <LoginView v-if="!authenticated" key="login" @login-success="onLoginSuccess" />
    <AppLayout v-else key="app" />
  </transition>
  <ToastStack />
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, watch } from "vue";
import LoginView from "./views/LoginView.vue";
import AppLayout from "./components/layout/AppLayout.vue";
import ToastStack from "./components/common/ToastStack.vue";
import BrandMark from "./components/common/BrandMark.vue";
import { useAuth } from "./composables/useAuth.js";
import { useCloudflared } from "./composables/useCloudflared.js";
import { useTunnels } from "./composables/useTunnels.js";
import { useTheme } from "./composables/useTheme.js";

// Cloudflare-side status (healthy/degraded, connection counts) only changes
// on a list reload; refresh it quietly while the app is visible.
const TUNNEL_REFRESH_MS = 60000;

const { state: authState, checkSession } = useAuth();
const { refreshRuntimeStatus, startPolling, stopPolling } = useCloudflared();
const { state: tunnelsState, loadTunnels } = useTunnels();
useTheme();

const authenticated = computed(() => authState.authenticated);
let visibilityHandler = null;
let tunnelRefreshTimer = null;

async function onLoginSuccess() {
  await nextTick();
  await hydrateAuthenticatedApp();
}

function startTunnelRefresh() {
  stopTunnelRefresh();
  tunnelRefreshTimer = setInterval(() => {
    if (!document.hidden && authState.authenticated) {
      loadTunnels({ silent: true });
    }
  }, TUNNEL_REFRESH_MS);
}

function stopTunnelRefresh() {
  clearInterval(tunnelRefreshTimer);
  tunnelRefreshTimer = null;
}

async function hydrateAuthenticatedApp() {
  refreshRuntimeStatus();
  loadTunnels();
  startPolling();
  startTunnelRefresh();
  bindVisibilityHandler();
}

function bindVisibilityHandler() {
  if (visibilityHandler) return;
  visibilityHandler = () => {
    if (document.hidden) {
      stopPolling();
      return;
    }
    // Coming back to the tab (or unlocking the phone): catch up right away.
    refreshRuntimeStatus();
    startPolling();
    if (Date.now() - tunnelsState.lastLoadedAt > TUNNEL_REFRESH_MS / 2) {
      loadTunnels({ silent: true });
    }
  };
  document.addEventListener("visibilitychange", visibilityHandler);
}

function unbindVisibilityHandler() {
  if (!visibilityHandler) return;
  document.removeEventListener("visibilitychange", visibilityHandler);
  visibilityHandler = null;
}

onMounted(async () => {
  const ok = await checkSession();
  if (ok) {
    await nextTick();
    await hydrateAuthenticatedApp();
  }
});

watch(authenticated, (isAuthenticated) => {
  if (!isAuthenticated) {
    stopPolling();
    stopTunnelRefresh();
    unbindVisibilityHandler();
  }
});

onBeforeUnmount(() => {
  stopPolling();
  stopTunnelRefresh();
  unbindVisibilityHandler();
});
</script>

<style>
.app-splash {
  display: grid;
  place-items: center;
  min-height: 100vh;
  min-height: 100dvh;
  background: var(--bg);
}
.splash-mark { animation: splash-breathe 1.4s ease-in-out infinite; }
@keyframes splash-breathe {
  0%, 100% { transform: scale(1); opacity: 0.9; }
  50% { transform: scale(0.94); opacity: 0.6; }
}
.app-fade-enter-active, .app-fade-leave-active { transition: opacity var(--motion-normal) var(--motion-ease); }
.app-fade-enter-from, .app-fade-leave-to { opacity: 0; }
</style>
