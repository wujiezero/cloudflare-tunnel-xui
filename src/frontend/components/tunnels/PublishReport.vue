<template>
  <section class="publish-report surface-card">
    <div class="publish-head">
      <h3 class="section-title"><el-icon><Promotion /></el-icon>DNS 发布状态</h3>
      <button type="button" class="icon-button borderless" title="收起" aria-label="收起" @click="$emit('close')">
        <el-icon><Close /></el-icon>
      </button>
    </div>
    <div class="publish-list">
      <div v-for="item in report.items" :key="item.hostname" class="publish-item">
        <div class="publish-item-head">
          <span class="publish-host mono">{{ item.hostname || "（未填写域名）" }}</span>
          <el-tag :type="LABELS[item.status]?.type || 'danger'" size="small" round>{{ LABELS[item.status]?.text || item.status }}</el-tag>
        </div>
        <p v-if="item.status !== 'published' || item.action === 'updated'" class="publish-message">{{ item.message }}</p>
      </div>
      <p v-if="!report.items.length" class="publish-message">没有需要发布的域名。</p>
    </div>
  </section>
</template>

<script setup>
import { Close, Promotion } from "@element-plus/icons-vue";

const LABELS = {
  published: { type: "success", text: "已发布" },
  published_warning: { type: "warning", text: "未开启代理" },
  missing_record: { type: "danger", text: "缺少记录" },
  record_conflict: { type: "danger", text: "记录冲突" },
  record_mismatch: { type: "danger", text: "指向其他目标" },
  missing_hostname: { type: "danger", text: "未填写域名" },
  zone_not_found: { type: "danger", text: "未找到 Zone" },
  check_failed: { type: "danger", text: "检查失败" }
};

defineProps({
  report: { type: Object, required: true } // { items: [{ hostname, status, action, message }] }
});
defineEmits(["close"]);
</script>

<style scoped>
.publish-report { display: grid; gap: var(--space-3); padding: var(--space-4) var(--space-5) var(--space-5); }
.publish-head { display: flex; align-items: center; justify-content: space-between; }
.publish-list { display: grid; gap: var(--space-2); }
.publish-item { padding: 10px var(--space-3); border-radius: var(--radius-sm); background: var(--card-2); }
.publish-item-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
.publish-host { font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.publish-message { margin: 6px 0 0; font-size: 12.5px; color: var(--text-2); line-height: 1.5; overflow-wrap: anywhere; }
</style>
