<template>
  <div class="token-guide">
    <div class="guide-text">
      <strong>{{ replacing ? "需要换一个 Token？" : "还没有 Token？" }}</strong>
      <p>在打开的 Cloudflare 页面确认创建，复制 Token，再粘贴到下面。</p>
    </div>
    <el-button tag="a" :href="url" target="_blank" rel="noopener" type="primary" class="guide-button">
      创建 Token<el-icon class="el-icon--right"><TopRight /></el-icon>
    </el-button>
    <div class="guide-permissions">
      <span>权限已经填好，创建前请核对：</span>
      <span v-for="permission in TOKEN_PERMISSIONS" :key="permission.key" class="guide-permission">{{ permission.label }}</span>
    </div>
  </div>
</template>

<script setup>
import { TopRight } from "@element-plus/icons-vue";
import { TOKEN_PERMISSIONS, tokenTemplateUrl } from "../../utils/credentials.js";

defineProps({
  replacing: { type: Boolean, default: false }
});

const url = tokenTemplateUrl();
</script>

<style scoped>
.token-guide {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 10px 16px;
  align-items: center;
  padding: 14px;
  border-radius: var(--radius-md);
  background: var(--card-2);
}
.guide-text strong { font-size: 13px; }
.guide-text p { margin: 2px 0 0; font-size: 12.5px; line-height: 1.5; color: var(--text-2); }
.guide-permissions {
  grid-column: 1 / -1;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-2);
}
.guide-permission {
  padding: 2px 9px;
  border: 1px solid var(--border);
  border-radius: var(--radius-pill);
  color: var(--text);
}

@media (max-width: 760px) {
  .token-guide { grid-template-columns: minmax(0, 1fr); }
}
</style>
