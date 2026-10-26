<template>
  <nav class="tabbar" :class="{ hidden: viewport.keyboardOpen }" aria-label="主导航">
    <router-link
      v-for="item in NAV_ITEMS"
      :key="item.key"
      :to="item.to"
      class="tab"
      :class="{ active: isNavActive(route, item.to) }"
      :aria-current="isNavActive(route, item.to) ? 'page' : undefined"
      @click="onTabClick(item)"
    >
      <span class="tab-icon">
        <el-icon><component :is="item.icon" /></el-icon>
        <span v-if="item.key === 'tunnels' && runningCount" class="tab-badge mono">{{ runningCount }}</span>
      </span>
      <span class="tab-label">{{ item.shortLabel }}</span>
    </router-link>
  </nav>
</template>

<script setup>
import { computed } from "vue";
import { useRoute } from "vue-router";
import { useViewport } from "../../composables/useViewport.js";
import { useCloudflared } from "../../composables/useCloudflared.js";
import { NAV_ITEMS, isNavActive } from "./navItems.js";

const route = useRoute();
const { viewport } = useViewport();
const { state: cfState } = useCloudflared();
const runningCount = computed(() => cfState.cloudflared.runningCount || 0);

// Tapping the tab you are already on scrolls back to the top, like iOS.
function onTabClick(item) {
  if (isNavActive(route, item.to)) {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
}
</script>

<style scoped>
.tabbar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 50;
  display: flex;
  padding: 0 var(--safe-right) var(--safe-bottom) var(--safe-left);
  background: var(--chrome);
  -webkit-backdrop-filter: saturate(180%) blur(20px);
  backdrop-filter: saturate(180%) blur(20px);
  border-top: 0.5px solid var(--hairline);
  transition: transform var(--motion-slow) var(--sheet-ease);
}
.tabbar.hidden { transform: translateY(110%); }

.tab {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  height: var(--tabbar-h);
  color: var(--text-3);
  text-decoration: none;
  -webkit-user-select: none;
  user-select: none;
}
.tab:hover { text-decoration: none; }
.tab.active { color: var(--accent); }
.tab-icon {
  position: relative;
  display: grid;
  place-items: center;
  font-size: 23px;
  transition: transform var(--motion-fast) var(--spring);
}
.tab:active .tab-icon { transform: scale(0.86); }
.tab.active .tab-icon { animation: tab-pop 360ms var(--spring); }
.tab-label { font-size: 10.5px; font-weight: 600; letter-spacing: 0.01em; }
.tab-badge {
  position: absolute;
  top: -4px;
  right: -10px;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: var(--radius-pill);
  background: var(--success);
  color: #fff;
  font-size: 10px;
  font-weight: 700;
  line-height: 16px;
  text-align: center;
  box-shadow: 0 0 0 2px var(--bg);
}

@keyframes tab-pop {
  0% { transform: scale(0.82); }
  100% { transform: scale(1); }
}
</style>
