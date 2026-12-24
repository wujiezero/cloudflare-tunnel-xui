<template>
  <div class="app-shell" :class="{ 'is-mobile': viewport.isMobile }">
    <AppSidebar v-if="!viewport.isMobile" />
    <div class="main-area">
      <AppTopbar v-if="viewport.isMobile" />
      <main class="content-area content-texture">
        <div class="content-inner">
          <!-- Pages animate in with a CSS keyframe on .page-shell instead of a
               Vue transition: no out-in wait on tab switches, and no reliance
               on requestAnimationFrame (throttled in background tabs). -->
          <router-view v-slot="{ Component, route: currentRoute }">
            <component :is="Component" v-if="Component" :key="currentRoute.path" />
          </router-view>
        </div>
      </main>
    </div>
    <AppTabbar v-if="viewport.isMobile" />
    <RuntimeViewer />
    <StartFailureDialog />
  </div>
</template>

<script setup>
import { watch } from "vue";
import { useRoute } from "vue-router";
import { useConnectorActions } from "../../composables/useConnectorActions.js";
import { useRuntimeViewer } from "../../composables/useRuntimeViewer.js";
import { useViewport } from "../../composables/useViewport.js";
import StartFailureDialog from "../connectors/StartFailureDialog.vue";
import RuntimeViewer from "../monitoring/RuntimeViewer.vue";
import AppSidebar from "./AppSidebar.vue";
import AppTabbar from "./AppTabbar.vue";
import AppTopbar from "./AppTopbar.vue";

const route = useRoute();
const { viewport } = useViewport();
const { viewer } = useRuntimeViewer();
const { failure } = useConnectorActions();

// These dialogs belong to no page, so a Back that leaves the page has to close them.
watch(() => route.fullPath, () => {
  viewer.open = false;
  failure.open = false;
});
</script>

<style scoped>
/* The document scrolls; the sidebar is sticky. No inner scroll container,
   which keeps iOS toolbar collapse and status-bar-tap-to-top working. */
.app-shell {
  display: flex;
  align-items: flex-start;
  min-height: 100vh;
  min-height: 100dvh;
}
.main-area {
  position: relative;
  z-index: 1;
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  min-height: 100vh;
  min-height: 100dvh;
}
.content-area {
  position: relative;
  flex: 1;
  min-height: 0;
}
.content-inner {
  max-width: 1320px;
  margin: 0 auto;
  padding: 28px 32px 56px;
}
@media (max-width: 1024px) {
  .content-inner { padding: 24px 24px 48px; }
}
.is-mobile .content-inner {
  padding:
    8px
    calc(16px + var(--safe-right))
    calc(var(--tabbar-h) + var(--safe-bottom) + 28px)
    calc(16px + var(--safe-left));
}
</style>
