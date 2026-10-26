<template>
  <div class="settings-page page-shell">
    <header class="page-header">
      <div>
        <div class="page-kicker">控制台</div>
        <h1 class="page-title">Cloudflare 配置</h1>
        <p class="page-subtitle">API 凭据、权限校验与账户安全</p>
      </div>
    </header>

    <div class="settings-grid">
      <!-- Cloudflare Credentials Card -->
      <section class="surface-card settings-panel" v-loading="sState.settingsLoading && !sState.settingsLoaded">
        <div class="panel-head">
          <span class="panel-icon"><el-icon><Key /></el-icon></span>
          <h3 class="section-title">Cloudflare API 凭据</h3>
          <el-tag v-if="testStatus" :type="testStatus.type" size="small" round>{{ testStatus.label }}</el-tag>
          <el-tag v-else-if="sState.tokenConfigured" type="info" size="small" round>已保存</el-tag>
          <el-tag v-else type="warning" size="small" round>未配置</el-tag>
        </div>
        <p class="panel-desc">凭据以 AES-256-GCM 加密后写入 config.json，不保存明文。</p>

        <form class="settings-form" autocomplete="off" @submit.prevent="handleSave">
          <label class="field">
            <span class="field-label">Account ID</span>
            <el-input
              v-model="sState.settingsForm.accountId"
              placeholder="Cloudflare 控制台右侧栏的 Account ID"
              class="mono-input"
              autocapitalize="off"
              autocorrect="off"
              autocomplete="off"
              spellcheck="false"
              enterkeyhint="next"
            />
          </label>
          <label class="field">
            <span class="field-label">API Token</span>
            <el-input
              v-model="sState.settingsForm.apiToken"
              type="password"
              show-password
              :placeholder="sState.tokenConfigured ? '已保存 · 留空则保持不变' : '粘贴 API Token'"
              class="mono-input"
              autocapitalize="off"
              autocorrect="off"
              autocomplete="new-password"
              spellcheck="false"
              enterkeyhint="done"
            />
            <span class="field-hint">
              需要 Cloudflare Tunnel 编辑、Zone/DNS 读写权限。
              <a href="https://dash.cloudflare.com/profile/api-tokens" target="_blank" rel="noopener">创建 Token</a>
            </span>
          </label>
          <div class="form-actions">
            <el-button :loading="testing" :disabled="!canTest" @click="handleTest">测试权限</el-button>
            <el-button type="primary" native-type="submit" :loading="saving" :disabled="!credentialsDirty">保存配置</el-button>
          </div>
        </form>

        <transition name="collapse-fade">
          <div v-if="sState.configTestData" class="test-result">
            <div class="test-result-head">检测结果</div>
            <div class="permission-grid">
              <div
                v-for="(ready, key) in sState.configTestData.ready || {}"
                :key="key"
                class="perm-item"
                :class="ready === null ? 'unknown' : ready ? 'ok' : 'err'"
              >
                <el-icon class="perm-mark">
                  <component :is="ready === null ? 'QuestionFilled' : ready ? 'CircleCheck' : 'CircleClose'" />
                </el-icon>
                <span>{{ capabilityLabel(key) }}{{ ready === null ? "（未知）" : "" }}</span>
              </div>
            </div>
            <div v-if="missingPermissions.length" class="perm-section">
              <span class="perm-section-label">缺失权限</span>
              <div class="perm-tags">
                <span v-for="p in missingPermissions" :key="p" class="perm-tag missing mono">{{ p }}</span>
              </div>
            </div>
            <div v-if="sState.configTestData.permissions?.granted?.length" class="perm-section">
              <button type="button" class="perm-toggle" @click="showGranted = !showGranted">
                已授予权限（{{ sState.configTestData.permissions.granted.length }}）
                <el-icon :class="{ open: showGranted }"><ArrowDown /></el-icon>
              </button>
              <div v-if="showGranted" class="perm-tags">
                <span v-for="p in sState.configTestData.permissions.granted" :key="p" class="perm-tag granted mono">{{ p }}</span>
              </div>
            </div>
            <div v-if="sState.configTestData.issues?.length" class="perm-section">
              <div v-for="issue in sState.configTestData.issues" :key="issue" class="issue-item">
                <el-icon><WarningFilled /></el-icon><span>{{ issue }}</span>
              </div>
            </div>
          </div>
        </transition>
      </section>

      <!-- Password Change Card -->
      <section class="surface-card settings-panel">
        <div class="panel-head">
          <span class="panel-icon"><el-icon><Lock /></el-icon></span>
          <h3 class="section-title">账户安全</h3>
        </div>
        <p class="panel-desc">修改后需要使用新密码重新登录。</p>

        <form class="settings-form" @submit.prevent="handleChangePassword">
          <!-- Hidden username lets iOS Keychain / password managers attach the new password to the right account. -->
          <input type="text" name="username" autocomplete="username" :value="authState.user" readonly hidden />
          <label class="field">
            <span class="field-label">当前密码</span>
            <el-input
              v-model="sState.passwordForm.currentPassword"
              :type="pwShow ? 'text' : 'password'"
              autocomplete="current-password"
              enterkeyhint="next"
            />
          </label>
          <label class="field">
            <span class="field-label">新密码</span>
            <el-input
              v-model="sState.passwordForm.newPassword"
              :type="pwShow ? 'text' : 'password'"
              autocomplete="new-password"
              enterkeyhint="next"
            />
            <span v-if="newPasswordTooShort" class="field-error"><el-icon><WarningFilled /></el-icon>至少 8 位</span>
          </label>
          <label class="field">
            <span class="field-label">确认新密码</span>
            <el-input
              v-model="sState.passwordForm.confirmPassword"
              :type="pwShow ? 'text' : 'password'"
              autocomplete="new-password"
              enterkeyhint="done"
            />
            <transition name="collapse-fade">
              <span v-if="passwordMismatch" class="field-error">
                <el-icon><WarningFilled /></el-icon>两次输入的新密码不一致
              </span>
            </transition>
          </label>
          <div class="password-footer">
            <el-checkbox v-model="pwShow">显示密码</el-checkbox>
            <el-button type="primary" native-type="submit" :loading="changingPassword" :disabled="!canChangePassword">
              修改密码
            </el-button>
          </div>
        </form>
      </section>
    </div>
  </div>
</template>

<script setup>
import { onMounted, ref, computed } from "vue";
import { Key, Lock, WarningFilled, ArrowDown } from "@element-plus/icons-vue";
import { useSettings } from "../composables/useSettings.js";
import { useAuth } from "../composables/useAuth.js";
import { useTunnels } from "../composables/useTunnels.js";
import { useApi } from "../composables/useApi.js";

const { state: sState, loadSettings, saveSettings, testSettings, changePassword } = useSettings();
const { state: authState } = useAuth();
const { loadTunnels } = useTunnels();
const { notify } = useApi();

const saving = ref(false);
const testing = ref(false);
const changingPassword = ref(false);
const pwShow = ref(false);
const showGranted = ref(false);

const credentialsDirty = computed(() =>
  sState.settingsForm.accountId.trim() !== sState.savedAccountId ||
  Boolean(sState.settingsForm.apiToken.trim())
);
const canTest = computed(() =>
  Boolean(sState.settingsForm.accountId.trim()) &&
  (Boolean(sState.settingsForm.apiToken.trim()) || sState.tokenConfigured)
);
// The API returns `missing` as { tunnel, dns, optional, all } (all = null when
// the token cannot read its own policies).
const missingPermissions = computed(() => {
  const missing = sState.configTestData?.permissions?.missing;
  if (Array.isArray(missing)) return missing;
  return Array.isArray(missing?.all) ? missing.all : [];
});
const testStatus = computed(() => {
  const ready = sState.configTestData?.ready;
  if (!ready) return null;
  const values = Object.values(ready).filter((value) => value !== null);
  if (!values.length) return { type: "info", label: "待确认" };
  if (values.length && values.every(Boolean)) return { type: "success", label: "权限完整" };
  if (values.some(Boolean)) return { type: "warning", label: "部分可用" };
  return { type: "danger", label: "不可用" };
});
const newPasswordTooShort = computed(() =>
  Boolean(sState.passwordForm.newPassword) && sState.passwordForm.newPassword.trim().length < 8
);
const passwordMismatch = computed(() =>
  Boolean(sState.passwordForm.confirmPassword) &&
  sState.passwordForm.newPassword !== sState.passwordForm.confirmPassword
);
const canChangePassword = computed(() =>
  Boolean(sState.passwordForm.currentPassword) &&
  Boolean(sState.passwordForm.newPassword) &&
  !newPasswordTooShort.value &&
  !passwordMismatch.value &&
  Boolean(sState.passwordForm.confirmPassword)
);

function capabilityLabel(key) {
  const labels = {
    tunnelManagement: "Tunnel 管理",
    dnsPublish: "DNS 发布"
  };
  return labels[key] || key;
}

async function handleSave() {
  if (!credentialsDirty.value || saving.value) return;
  saving.value = true;
  try {
    await saveSettings();
    await loadSettings();
    // New credentials change which account the list comes from.
    loadTunnels({ silent: true });
  } catch (e) {
    notify(e.message, "error");
  } finally {
    saving.value = false;
  }
}

async function handleTest() {
  testing.value = true;
  try {
    await testSettings();
  } catch (e) {
    notify(e.message, "error");
  } finally {
    testing.value = false;
  }
}

async function handleChangePassword() {
  if (!canChangePassword.value || changingPassword.value) return;
  changingPassword.value = true;
  try {
    await changePassword();
  } catch (e) {
    notify(e.message, "error");
  } finally {
    changingPassword.value = false;
  }
}

onMounted(() => {
  loadSettings().catch((e) => notify(e.message, "error"));
});
</script>

<style scoped>
.settings-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(360px, 100%), 1fr));
  gap: 20px;
  align-items: start;
}
.settings-panel { position: relative; padding: 22px 24px 24px; }

.panel-head { display: flex; align-items: center; gap: 12px; margin-bottom: 6px; }
.panel-head .section-title { flex: 1; min-width: 0; }
.panel-icon {
  flex-shrink: 0;
  display: grid; place-items: center;
  width: 36px; height: 36px; border-radius: var(--radius-md);
  background: var(--accent-soft); color: var(--accent); font-size: 17px;
}
.panel-desc { margin: 0 0 18px; font-size: 12.5px; color: var(--text-2); line-height: var(--lh-base); }

.settings-form { display: grid; gap: 16px; }
.field { display: grid; gap: 6px; }
.field-label { font-size: 12.5px; font-weight: 600; color: var(--text-2); }
.field-hint { font-size: 12px; color: var(--text-3); line-height: 1.5; }
.mono-input :deep(input) { font-family: var(--font-mono); }

.form-actions { display: flex; gap: 10px; flex-wrap: wrap; justify-content: flex-end; margin-top: 4px; }
.form-actions .el-button + .el-button { margin-left: 0; }
.password-footer { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 4px; }

.test-result {
  margin-top: var(--space-5); padding-top: var(--space-4);
  border-top: 1px solid var(--border);
  display: grid; gap: var(--space-3);
}
.test-result-head { font-weight: 700; font-size: var(--fs-sm); }
.permission-grid { display: flex; gap: var(--space-2); flex-wrap: wrap; }
.perm-item {
  display: flex; align-items: center; gap: 6px;
  padding: 6px 12px; border-radius: var(--radius-pill);
  font-size: var(--fs-sm); font-weight: 600;
}
.perm-item.ok { background: var(--success-soft); color: var(--success); }
.perm-item.err { background: var(--danger-soft); color: var(--danger); }
.perm-item.unknown { background: var(--card-2); color: var(--text-2); }
.perm-mark { font-size: 15px; }
.perm-section { display: grid; gap: 8px; }
.perm-section-label { font-size: var(--fs-xs); font-weight: 700; color: var(--text-2); letter-spacing: 0.04em; }
.perm-toggle {
  display: inline-flex; align-items: center; gap: 4px; justify-self: start;
  padding: 0; border: none; background: transparent;
  font-size: var(--fs-xs); font-weight: 700; color: var(--text-2); cursor: pointer;
}
.perm-toggle .el-icon { transition: transform var(--motion-fast) var(--motion-ease); }
.perm-toggle .el-icon.open { transform: rotate(180deg); }
.perm-tags { display: flex; flex-wrap: wrap; gap: 6px; }
.perm-tag {
  display: inline-block; padding: 3px 10px;
  border-radius: var(--radius-pill); font-size: var(--fs-xs); font-weight: 600;
}
.perm-tag.granted { background: var(--success-soft); color: var(--success); }
.perm-tag.missing { background: var(--danger-soft); color: var(--danger); }
.issue-item { display: flex; align-items: flex-start; gap: 6px; font-size: var(--fs-sm); color: var(--warning); line-height: 1.5; }
.issue-item .el-icon { flex-shrink: 0; margin-top: 3px; }
.field-error {
  display: inline-flex; align-items: center; gap: 5px;
  font-size: var(--fs-xs); font-weight: 600; color: var(--danger);
}
.field-error .el-icon { font-size: 14px; }

@media (max-width: 760px) {
  .settings-grid { gap: 14px; }
  .settings-panel { padding: 18px 16px 18px; border-radius: 16px; }
  .form-actions .el-button { flex: 1; }
}
</style>
