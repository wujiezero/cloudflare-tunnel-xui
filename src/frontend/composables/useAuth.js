import { reactive } from "vue";
import { setUnauthorizedHandler, useApi } from "./useApi.js";
import { useToast } from "./useToast.js";

const state = reactive({
  authenticated: false,
  // false until the first /api/auth/me answers, so the UI can show a neutral
  // splash instead of flashing the login form for signed-in users.
  checked: false,
  user: "",
  loginForm: { username: "", password: "" }
});

function setAuthenticated(authenticated, user = "") {
  state.authenticated = authenticated;
  state.user = user;
  if (!authenticated) {
    state.loginForm.password = "";
  }
}

setUnauthorizedHandler(() => {
  if (!state.authenticated) return;
  setAuthenticated(false);
  useToast().pushToast("登录已过期，请重新登录", "warning");
});

export function useAuth() {
  const { api, notify } = useApi();

  async function checkSession() {
    try {
      const me = await api("/api/auth/me");
      if (me?.authenticated) {
        setAuthenticated(true, me.user);
        return true;
      }
    } catch (_) {
      // not authenticated
    } finally {
      state.checked = true;
    }
    setAuthenticated(false);
    return false;
  }

  async function login() {
    const payload = await api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(state.loginForm)
    });
    setAuthenticated(true, payload.user);
    notify("登录成功");
    return payload;
  }

  async function logout() {
    try {
      await api("/api/auth/logout", { method: "POST" });
    } finally {
      // Even if the session is already gone server-side, leave the app.
      setAuthenticated(false);
    }
    notify("已退出登录", "info");
  }

  return {
    state,
    checkSession,
    login,
    logout,
    setAuthenticated
  };
}
