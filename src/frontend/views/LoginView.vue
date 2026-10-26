<template>
  <div class="login-page">
    <div class="login-card surface-card">
      <BrandMark :size="64" :radius="18" class="login-brand" />
      <h1>Cloudflare Tunnel XUI</h1>
      <p class="login-subtitle">管理控制台</p>
      <form class="login-form" @submit.prevent="handleLogin">
        <label class="field">
          <span class="field-label">用户名</span>
          <el-input
            v-model="authState.loginForm.username"
            name="username"
            placeholder="请输入用户名"
            size="large"
            autocomplete="username"
            autocapitalize="off"
            autocorrect="off"
            spellcheck="false"
            enterkeyhint="next"
          >
            <template #prefix><el-icon><User /></el-icon></template>
          </el-input>
        </label>
        <label class="field">
          <span class="field-label">密码</span>
          <el-input
            v-model="authState.loginForm.password"
            name="password"
            type="password"
            placeholder="请输入密码"
            show-password
            size="large"
            autocomplete="current-password"
            enterkeyhint="go"
          >
            <template #prefix><el-icon><Lock /></el-icon></template>
          </el-input>
        </label>
        <transition name="collapse-fade">
          <p v-if="errorMessage" class="login-error" role="alert">
            <el-icon><WarningFilled /></el-icon>{{ errorMessage }}
          </p>
        </transition>
        <el-button
          type="primary"
          native-type="submit"
          :loading="loading"
          :disabled="!canSubmit"
          size="large"
          class="login-btn"
          :class="{ shake }"
        >
          登录
        </el-button>
      </form>
      <div class="login-features">
        <span><el-icon><Lock /></el-icon>加密凭据存储</span>
        <span><el-icon><Connection /></el-icon>一键隧道管理</span>
        <span><el-icon><TrendCharts /></el-icon>实时状态监控</span>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, ref } from "vue";
import { User, Lock, Connection, TrendCharts, WarningFilled } from "@element-plus/icons-vue";
import { useAuth } from "../composables/useAuth.js";
import BrandMark from "../components/common/BrandMark.vue";

const emit = defineEmits(["login-success"]);
const { state: authState, login } = useAuth();

const loading = ref(false);
const errorMessage = ref("");
const shake = ref(false);
const canSubmit = computed(() =>
  Boolean(authState.loginForm.username.trim() && authState.loginForm.password)
);

async function handleLogin() {
  if (!canSubmit.value || loading.value) return;
  loading.value = true;
  errorMessage.value = "";
  try {
    const payload = await login();
    emit("login-success", payload);
  } catch (error) {
    // Inline error instead of a toast: it stays next to the field while the
    // user retries, and is announced by screen readers.
    errorMessage.value = error.message;
    authState.loginForm.password = "";
    shake.value = false;
    requestAnimationFrame(() => { shake.value = true; });
  } finally {
    loading.value = false;
  }
}
</script>

<style scoped>
.login-page {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 100vh;
  min-height: 100dvh;
  padding:
    calc(var(--space-6) + var(--safe-top))
    calc(var(--space-5) + var(--safe-right))
    calc(var(--space-6) + var(--safe-bottom))
    calc(var(--space-5) + var(--safe-left));
  background:
    radial-gradient(60% 50% at 50% 0%, var(--accent-soft), transparent 70%),
    var(--bg);
}
.login-card {
  width: 100%;
  max-width: 400px;
  padding: var(--space-8);
  border-radius: 22px;
  box-shadow: var(--shadow-modal);
  animation: login-enter 420ms var(--motion-ease);
}
.login-brand { margin: 0 auto var(--space-4); }
h1 { text-align: center; margin: 0 0 4px; font-size: 20px; font-weight: 700; letter-spacing: -0.01em; }
.login-subtitle { text-align: center; color: var(--text-2); margin: 0 0 var(--space-6); font-size: var(--fs-base); }
.login-form { display: grid; gap: 14px; }
.field { display: grid; gap: 6px; }
.field-label { font-size: 12.5px; font-weight: 600; color: var(--text-2); }
.login-error {
  display: flex; align-items: center; gap: 6px;
  margin: 0; padding: 9px 12px;
  border-radius: var(--radius-sm);
  background: var(--danger-soft); color: var(--danger);
  font-size: 13px; font-weight: 500;
}
.login-btn { width: 100%; margin-top: 4px; }
.login-btn.shake { animation: shake 360ms var(--ease-standard); }
.login-features {
  display: flex;
  justify-content: center;
  gap: var(--space-4);
  margin-top: var(--space-6);
  padding-top: var(--space-5);
  border-top: 1px solid var(--border);
  font-size: var(--fs-xs);
  color: var(--text-2);
  flex-wrap: wrap;
}
.login-features span { display: inline-flex; align-items: center; gap: 5px; }
.login-features .el-icon { color: var(--accent); font-size: 14px; }
@keyframes login-enter {
  from { opacity: 0; transform: translateY(16px) scale(0.98); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes shake {
  0%, 100% { transform: translateX(0); }
  20%, 60% { transform: translateX(-6px); }
  40%, 80% { transform: translateX(6px); }
}
/* Phones: drop the floating card, use the full screen like a native sign-in. */
@media (max-width: 520px) {
  .login-page { align-items: flex-start; padding-top: calc(12vh + var(--safe-top)); }
  .login-card { padding: 0; border: none; background: transparent; box-shadow: none; }
  .login-features { gap: 12px; }
}
@media (prefers-reduced-motion: reduce) {
  .login-card, .login-btn.shake { animation: none; }
}
</style>
