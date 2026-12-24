<template>
  <!-- The splash swaps out without a transition: an out-in leave waits on
       requestAnimationFrame, which background/throttled tabs (e.g. a link
       opened behind on iOS) may not run, stalling the first paint. -->
  <div v-if="!authState.checked" class="app-splash" aria-busy="true">
    <BrandMark :size="56" :radius="15" class="splash-mark" />
  </div>
  <transition v-else name="app-fade" mode="out-in">
    <LoginView v-if="!authenticated" key="login" />
    <AppLayout v-else key="app" />
  </transition>
  <ToastStack />
</template>

<script setup>
import { computed, onMounted } from "vue";
import AppLayout from "./components/layout/AppLayout.vue";
import BrandMark from "./components/common/BrandMark.vue";
import ToastStack from "./components/common/ToastStack.vue";
import { useAuth } from "./composables/useAuth.js";
import { useLiveUpdates } from "./composables/useLiveUpdates.js";
import { useTheme } from "./composables/useTheme.js";
import LoginView from "./views/LoginView.vue";

const { state: authState, checkSession } = useAuth();
const authenticated = computed(() => authState.authenticated);

useTheme();
// Follows the shared state, not an event of the login form: signing in removes
// the form, and Vue drops what a removed component emits.
useLiveUpdates(authenticated);
onMounted(checkSession);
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
