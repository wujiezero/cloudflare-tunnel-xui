<template>
  <section class="surface-card panel-card">
    <div class="steps-title">
      <h3 class="section-title"><el-icon><Guide /></el-icon>使用流程</h3>
      <span class="steps-progress mono">{{ doneCount }} / {{ steps.length }}</span>
    </div>
    <div class="progress-track" aria-hidden="true">
      <span class="progress-fill" :style="{ width: `${(doneCount / steps.length) * 100}%` }"></span>
    </div>
    <ol class="steps">
      <li v-for="(step, index) in steps" :key="step.title" class="step">
        <span class="step-index" :class="{ done: step.done }">
          <el-icon v-if="step.done"><Check /></el-icon>
          <template v-else>{{ index + 1 }}</template>
        </span>
        <div class="step-body">
          <div class="step-head">
            <strong>{{ step.title }}</strong>
            <router-link v-if="!step.done" :to="step.to" class="step-jump">{{ step.action }}</router-link>
          </div>
          <p>{{ step.description }}</p>
        </div>
      </li>
    </ol>
  </section>
</template>

<script setup>
import { computed, onMounted } from "vue";
import { Check, Guide } from "@element-plus/icons-vue";
import { useCloudflared } from "../../composables/useCloudflared.js";
import { useSettings } from "../../composables/useSettings.js";
import { useTunnels } from "../../composables/useTunnels.js";

const { state: sState, loadSettings } = useSettings();
const { state: tunnelsState, onlineCount, ensureTunnelsLoaded } = useTunnels();
const { connectedCount } = useCloudflared();

const steps = computed(() => {
  const { tunnels, configured, loadError } = tunnelsState;
  return [
    {
      title: "配置凭据",
      description: "点「创建 Token」，在 Cloudflare 确认后粘贴回来，Account ID 会自动填入。",
      done: Boolean(sState.savedAccountId && sState.tokenConfigured) || configured === true,
      action: "去配置",
      to: "/settings"
    },
    {
      title: "测试权限",
      description: "确认 Token 能管理 Tunnel，也能发布 DNS 记录。",
      // Without a test, a token that lists the tunnels evidently works.
      done: sState.configTestData ? sState.configTestData.valid : configured === true && !loadError,
      action: "去测试",
      to: "/settings"
    },
    {
      title: "创建 Tunnel",
      description: "在 Tunnels 页面新建，或者导入以前导出的配置。",
      done: tunnels.length > 0,
      action: "去创建",
      to: { path: "/tunnels", query: { create: "1" } }
    },
    {
      title: "配置路由",
      description: "把公网域名指向本地服务，保存时会一并发布 DNS 记录。",
      done: tunnels.some((tunnel) => tunnel.configuration?.mappings?.length),
      action: "去配置",
      to: "/tunnels"
    },
    {
      title: "启动",
      description: "点击「启动」，cloudflared 连上 Cloudflare 之后域名即可访问。",
      done: connectedCount.value > 0 || onlineCount.value > 0,
      action: "去启动",
      to: "/tunnels"
    }
  ];
});
const doneCount = computed(() => steps.value.filter((step) => step.done).length);

onMounted(() => {
  loadSettings().catch(() => null); // only used for the ticks
  ensureTunnelsLoaded();
});
</script>

<style scoped>
.steps-title { display: flex; align-items: center; justify-content: space-between; margin-bottom: 14px; }
.steps-progress { font-size: 12.5px; font-weight: 600; color: var(--text-2); }
.progress-track { height: 4px; margin-bottom: 20px; border-radius: var(--radius-pill); background: var(--card-2); overflow: hidden; }
.progress-fill { display: block; height: 100%; border-radius: inherit; background: var(--success); transition: width var(--motion-slow) var(--motion-ease); }

.steps { list-style: none; margin: 0; padding: 0; display: grid; gap: 18px; }
.step { display: flex; gap: 14px; }
.step-index {
  flex-shrink: 0;
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border: 1px solid var(--border-strong);
  border-radius: 50%;
  background: var(--card-2);
  color: var(--text-2);
  font-size: 12.5px;
  font-weight: 600;
}
.step-index.done { border-color: transparent; background: var(--success-solid); color: #fff; }
.step-body { flex: 1; min-width: 0; padding-top: 2px; }
.step-body p { margin: 3px 0 0; font-size: 13px; color: var(--text-2); line-height: 1.5; }
.step-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.step-head strong { font-size: 14px; font-weight: 600; }
.step-jump {
  padding: 2px 10px;
  border: 1px solid var(--accent-ring);
  border-radius: var(--radius-pill);
  font-size: 12px;
  font-weight: 600;
}
.step-jump:hover { border-color: var(--accent); text-decoration: none; }
</style>
