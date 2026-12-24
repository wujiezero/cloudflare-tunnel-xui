<template>
  <section id="cloudflared" class="surface-card panel-card">
    <div class="panel-head">
      <span class="panel-icon"><el-icon><Cpu /></el-icon></span>
      <h3 class="section-title">cloudflared</h3>
      <el-tag :type="summary.type" size="small" round>{{ summary.label }}</el-tag>
    </div>
    <p class="panel-desc">Cloudflare 官方的连接程序，本机启动的每条 Tunnel 都是它的一个进程。</p>

    <dl class="version-list">
      <div>
        <dt>当前版本</dt>
        <dd class="mono">{{ binary.version || "—" }}</dd>
      </div>
      <div>
        <dt>最新版本</dt>
        <dd>
          <span class="mono">{{ binary.latestVersion || "尚未检查" }}</span>
          <a v-if="binary.latestVersion" :href="releaseUrl" target="_blank" rel="noopener">更新说明</a>
        </dd>
      </div>
      <div>
        <dt>上次检查</dt>
        <dd>{{ binary.latestCheckedAt ? formatRelativeTime(binary.latestCheckedAt, now) : "—" }}</dd>
      </div>
    </dl>

    <p v-if="['missing', 'broken'].includes(binary.state) && !progress" class="panel-note err">
      {{ binary.error }}。没有可用的 cloudflared 时无法启动 Tunnel。
    </p>

    <div v-if="progress" class="upgrade-progress" role="status">
      <div class="upgrade-progress-head">
        <span>{{ progress.label }}</span>
        <span v-if="progress.detail" class="mono">{{ progress.detail }}</span>
      </div>
      <div class="progress-track">
        <span
          class="progress-fill"
          :class="{ indeterminate: progress.ratio === null }"
          :style="progress.ratio === null ? null : { width: `${progress.ratio * 100}%` }"
        ></span>
      </div>
    </div>
    <div v-else-if="result" class="panel-note" :class="result.level" role="status">
      <p>{{ result.message }}</p>
      <ul v-if="result.failures.length">
        <li v-for="item in result.failures" :key="item.tunnelId">「{{ item.tunnelName }}」{{ item.message }}</li>
      </ul>
    </div>
    <p v-if="checkError && checkError !== result?.message" class="panel-note warn">{{ checkError }}</p>

    <div class="form-actions">
      <el-button :loading="checking" :disabled="Boolean(progress)" @click="checkRelease({ force: true })">检查更新</el-button>
      <el-button v-if="installable" type="primary" :disabled="Boolean(progress)" @click="requestUpgrade">下载安装</el-button>
      <el-button v-else-if="binary.updateAvailable" type="primary" :loading="upgrading" @click="startUpgrade">
        升级到 {{ binary.latestVersion }}
      </el-button>
    </div>
  </section>
</template>

<script setup>
import { computed, onMounted } from "vue";
import { Cpu } from "@element-plus/icons-vue";
import { useCloudflared } from "../../composables/useCloudflared.js";
import { useNow } from "../../composables/useNow.js";
import { useUpgrade } from "../../composables/useUpgrade.js";
import { formatBytes, formatRelativeTime } from "../../utils/formatters.js";

const RESULT_SHOWN_MS = 60 * 60 * 1000;

const { state } = useCloudflared();
const { checking, checkError, upgrading, checkRelease, startUpgrade, requestUpgrade } = useUpgrade();
const now = useNow();

const binary = computed(() => state.binary);
const installable = computed(() => ["missing", "broken"].includes(binary.value.state));
const releaseUrl = computed(
  () => `https://github.com/cloudflare/cloudflared/releases/tag/${binary.value.latestVersion}`
);

/** What is going on right now: { label, detail, ratio }, with a ratio of null when it cannot be told. */
const progress = computed(() => {
  const { download } = binary.value;
  const upgrade = state.upgrade?.active ? state.upgrade : null;
  if (upgrade?.step === "switching") {
    const { done, total } = upgrade.connectors;
    return { label: "正在把连接器换到新版本", detail: `${done} / ${total}`, ratio: total ? done / total : 1 };
  }
  if (download?.totalBytes) {
    const { version, receivedBytes, totalBytes } = download;
    return {
      label: `正在下载 ${version}`,
      detail: `${formatBytes(receivedBytes)} / ${formatBytes(totalBytes)}`,
      ratio: receivedBytes / totalBytes
    };
  }
  if (download || upgrade || upgrading.value) {
    return { label: upgrade?.step === "checking" ? "正在查询最新版本" : "正在准备下载", detail: "", ratio: null };
  }
  return null;
});

const result = computed(() => {
  const upgrade = state.upgrade;
  if (!upgrade?.finishedAt || now.value - new Date(upgrade.finishedAt).getTime() > RESULT_SHOWN_MS) {
    return null;
  }
  const level = upgrade.step === "failed" ? "err" : upgrade.failures.length ? "warn" : "ok";
  return { level, message: upgrade.message, failures: upgrade.failures };
});

const summary = computed(() => {
  if (progress.value) return { type: "primary", label: installable.value ? "安装中" : "升级中" };
  if (binary.value.state === "missing") return { type: "danger", label: "未安装" };
  if (binary.value.state === "broken") return { type: "danger", label: "无法运行" };
  if (binary.value.updateAvailable) return { type: "warning", label: "可升级" };
  return binary.value.latestVersion ? { type: "success", label: "已是最新" } : { type: "info", label: "可用" };
});

onMounted(() => checkRelease());
</script>

<style scoped>
.version-list { display: grid; margin: 0; border-top: 1px solid var(--border); }
.version-list > div {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 0;
  border-bottom: 1px solid var(--border);
}
.version-list dt { font-size: 13px; color: var(--text-2); }
.version-list dd { display: flex; align-items: baseline; gap: 10px; margin: 0; font-size: 13.5px; }
.version-list a { font-size: 12.5px; }

.panel-note p { margin: 0; }
.panel-note ul { margin: 6px 0 0; padding-left: 18px; }

.upgrade-progress { display: grid; gap: 8px; margin-top: 16px; }
.upgrade-progress-head { display: flex; justify-content: space-between; gap: 12px; font-size: 13px; }
.upgrade-progress-head .mono { color: var(--text-2); font-variant-numeric: tabular-nums; }
.progress-track { height: 6px; border-radius: var(--radius-pill); background: var(--accent-soft); overflow: hidden; }
.progress-fill {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--accent);
  transition: width var(--motion-slow) linear;
}
.progress-fill.indeterminate { width: 35%; animation: progress-slide 1.2s ease-in-out infinite; }
.form-actions { margin-top: 18px; }

@keyframes progress-slide {
  from { transform: translateX(-100%); }
  to { transform: translateX(290%); }
}
</style>
