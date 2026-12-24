<template>
  <div class="about-page page-shell">
    <header class="page-header">
      <div>
        <div class="page-kicker">控制台</div>
        <h1 class="page-title">运行说明</h1>
        <p class="page-subtitle">使用流程与常见问题</p>
      </div>
    </header>

    <div class="surface-card about-hero">
      <BrandMark :size="46" :radius="12" />
      <div class="about-brand">
        <h2 class="about-title">Cloudflare Tunnel XUI <span class="about-version mono">{{ version }}</span></h2>
        <p class="about-description">在浏览器里管理并运行 Cloudflare Tunnel</p>
      </div>
      <div class="about-links">
        <a href="https://github.com/wujiezero/cloudflare-tunnel-xui" target="_blank" rel="noopener">
          <el-icon><Link /></el-icon>GitHub 源码
        </a>
        <a href="https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/" target="_blank" rel="noopener">
          <el-icon><Document /></el-icon>官方文档
        </a>
      </div>
    </div>

    <div class="about-columns">
      <SetupSteps />
      <FaqList />
      <section class="surface-card panel-card">
        <h3 class="section-title"><el-icon><Lock /></el-icon>数据存放在哪里</h3>
        <ul class="notes">
          <li><el-icon><Key /></el-icon>API Token 以 AES-256-GCM 加密后写入 config.json，不保存明文。</li>
          <li>
            <el-icon><Document /></el-icon>
            每条 Tunnel 的 Run Token 在点击「启动」时从 Cloudflare 获取，保存在本机的运行目录里，只有运行面板的用户可以读取；停止 Tunnel 时会一并删除。
          </li>
          <li><el-icon><Cpu /></el-icon>没有可用的 cloudflared 时，面板会自动从 Cloudflare 官方下载，并核对 SHA-256。</li>
        </ul>
      </section>
    </div>
  </div>
</template>

<script setup>
import { Cpu, Document, Key, Link, Lock } from "@element-plus/icons-vue";
import FaqList from "../components/about/FaqList.vue";
import SetupSteps from "../components/about/SetupSteps.vue";
import BrandMark from "../components/common/BrandMark.vue";

const version = __APP_VERSION__; // from package.json, see vite.config.js
</script>

<style scoped>
.about-hero { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; padding: 20px 24px; }
.about-brand { flex: 1; min-width: 200px; }
.about-title { margin: 0 0 3px; font-size: 16px; font-weight: 700; }
.about-version { margin-left: 4px; font-size: 13px; font-weight: 500; color: var(--text-2); }
.about-description { margin: 0; font-size: 13px; color: var(--text-2); }
.about-links { display: flex; gap: 20px; flex-wrap: wrap; }
.about-links a { display: inline-flex; align-items: center; gap: 5px; font-size: 13px; font-weight: 600; }

/* The questions fill the right-hand side, next to the two shorter cards. */
.about-columns {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-template-rows: auto 1fr;
  gap: 20px;
  align-items: start;
}
.about-columns > :nth-child(2) { grid-column: 2; grid-row: 1 / span 2; }

.notes { list-style: none; margin: 14px 0 0; padding: 0; display: grid; gap: 12px; }
.notes li { display: flex; align-items: flex-start; gap: 10px; font-size: 13px; color: var(--text-2); line-height: 1.6; }
.notes .el-icon { flex-shrink: 0; margin-top: 3px; font-size: 15px; color: var(--accent); }

@media (max-width: 1024px) {
  .about-columns { grid-template-columns: minmax(0, 1fr); grid-template-rows: none; }
  .about-columns > :nth-child(2) { grid-column: auto; grid-row: auto; }
}
@media (max-width: 760px) {
  .about-hero { padding: 18px 16px; border-radius: 16px; }
  .about-links { width: 100%; }
  .about-columns { gap: 14px; }
}
</style>
