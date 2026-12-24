import { reactive } from "vue";
import { useApi } from "./useApi.js";
import { useAuth } from "./useAuth.js";

const state = reactive({
  settingsForm: {
    accountId: "",
    // Never pre-filled: an empty value means "keep the saved token".
    apiToken: ""
  },
  savedAccountId: "",
  tokenConfigured: false,
  settingsLoaded: false,
  settingsLoading: false,
  configTestData: null,
  passwordForm: {
    currentPassword: "",
    newPassword: "",
    confirmPassword: ""
  }
});

export function useSettings() {
  const { api, notify } = useApi();
  const { setAuthenticated } = useAuth();

  async function loadSettings() {
    state.settingsLoading = true;
    try {
      const payload = await api("/api/settings");
      state.savedAccountId = payload.config.cloudflare.accountId || "";
      state.settingsForm.accountId = state.savedAccountId;
      state.settingsForm.apiToken = "";
      state.tokenConfigured = Boolean(payload.config.cloudflare.tokenConfigured);
      state.settingsLoaded = true;
    } finally {
      state.settingsLoading = false;
    }
    return true;
  }

  function credentialPayload() {
    return JSON.stringify({
      accountId: state.settingsForm.accountId.trim(),
      apiToken: state.settingsForm.apiToken.trim()
    });
  }

  async function saveSettings() {
    await api("/api/settings/cloudflare", {
      method: "POST",
      body: credentialPayload()
    });
    notify("Cloudflare 配置已保存");
  }

  async function testSettings() {
    const payload = await api("/api/settings/cloudflare/test", {
      method: "POST",
      body: credentialPayload(),
      timeout: 60000
    });
    state.configTestData = payload;
    notify(payload.message, payload.valid ? "success" : "warning");
    return payload;
  }

  async function changePassword() {
    if (!state.passwordForm.currentPassword || !state.passwordForm.newPassword) {
      throw new Error("请完整填写当前密码和新密码。");
    }
    if (state.passwordForm.newPassword !== state.passwordForm.confirmPassword) {
      throw new Error("两次输入的新密码不一致。");
    }
    const payload = await api("/api/auth/password", {
      method: "POST",
      body: JSON.stringify({
        currentPassword: state.passwordForm.currentPassword,
        newPassword: state.passwordForm.newPassword
      })
    });
    state.passwordForm.currentPassword = "";
    state.passwordForm.newPassword = "";
    state.passwordForm.confirmPassword = "";
    // The server already regenerated (= signed out) the session, so calling
    // /logout here would 401. Drop to the login screen locally instead.
    setAuthenticated(false);
    notify("密码已修改，请使用新密码重新登录。", "success");
    return payload;
  }

  return {
    state,
    loadSettings,
    saveSettings,
    testSettings,
    changePassword
  };
}
