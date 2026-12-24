<template>
  <section class="surface-card panel-card">
    <h3 class="section-title"><el-icon><QuestionFilled /></el-icon>常见问题</h3>
    <div class="faq-list">
      <details v-for="item in QUESTIONS" :key="item.question" class="faq-item">
        <summary>{{ item.question }}<el-icon class="faq-chevron"><ArrowDown /></el-icon></summary>
        <p>{{ item.answer }}</p>
      </details>
    </div>
  </section>
</template>

<script setup>
import { ArrowDown, QuestionFilled } from "@element-plus/icons-vue";

const QUESTIONS = [
  {
    question: "启动失败，或者一直连不上怎么办？",
    answer:
      "启动失败时会直接显示原因和 cloudflared 的日志。已经启动但连不上时，在首页点开这个连接器的「日志与指标」。" +
      "最常见的原因是主机到外网 7844 端口的出站连接被拦截，或者 DNS 解析不到 Cloudflare 的边缘节点。"
  },
  {
    question: "cloudflared 意外退出，或者面板重启之后呢？",
    answer:
      "意外退出时面板会自动重新启动它，间隔从 2 秒逐步拉长到 5 分钟，首页会显示原因和下次重试的时间。" +
      "面板或容器重启后，之前在运行的 Tunnel 也会自动恢复，不需要再点一次「启动」。"
  },
  {
    question: "「在别处运行」是什么意思？",
    answer:
      "这条 Tunnel 在另一台机器上，或者在面板之外，已经有连接器在运行。同一条 Tunnel 可以有多个副本，" +
      "Cloudflare 会把请求分给所有副本，所以在本机再启动一个之前，请确认本机也能访问同样的本地服务。"
  },
  {
    question: "升级 cloudflared 会中断访问吗？",
    answer:
      "域名不会中断访问：每个连接器的新进程连上 Cloudflare 之后，旧进程才退出；新版本连不上时会退回原来的版本。" +
      "WebSocket、SSH、大文件下载这类长连接需要重连。"
  },
  {
    question: "删错了路由怎么办？",
    answer: "删除后可以在提示里点「撤销」；没有保存之前，直接关闭编辑页放弃改动也可以。"
  },
  {
    question: "提示 Token 权限不足怎么办？",
    answer:
      "API Token 需要 Cloudflare Tunnel 编辑权限，以及要发布的域名的 Zone 读取和 DNS 编辑权限。" +
      "在「Cloudflare 配置」里点「创建 Token」换一个新的，粘贴后点「测试权限」确认。"
  },
  {
    question: "可以同时运行多少条 Tunnel？",
    answer: "没有固定上限。每条 Tunnel 是一个独立的 cloudflared 进程，各自占用的内存可以在「日志与指标」里看到。"
  }
];
</script>

<style scoped>
.faq-list { display: grid; margin-top: 8px; }
.faq-item + .faq-item { border-top: 1px solid var(--border); }
.faq-item summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: var(--touch);
  padding: 12px 0;
  font-size: 14px;
  font-weight: 500;
  list-style: none;
  cursor: pointer;
}
.faq-item summary::-webkit-details-marker { display: none; }
.faq-item p { margin: 0; padding: 0 28px 16px 0; font-size: 13px; color: var(--text-2); line-height: 1.7; }
.faq-chevron { flex-shrink: 0; color: var(--text-3); transition: transform var(--motion-fast) var(--motion-ease); }
.faq-item[open] .faq-chevron { transform: rotate(180deg); }
@media (hover: hover) {
  .faq-item summary:hover { color: var(--accent); }
}
</style>
