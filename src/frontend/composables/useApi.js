import { reactive } from "vue";
import { useToast } from "./useToast.js";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const DEFAULT_TIMEOUT_MS = 30000;
const csrfState = reactive({ token: "", priming: null });

// Set by useAuth: called when an authenticated request comes back 401
// (session expired or server restarted with the in-memory session store).
let unauthorizedHandler = null;
export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = handler;
}

async function primeCsrfToken() {
  if (csrfState.token) return;
  if (!csrfState.priming) {
    csrfState.priming = fetch("/api/auth/me", {
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" }
    })
      .then((response) => {
        const token = response.headers.get("x-csrf-token");
        if (token) {
          csrfState.token = token;
        }
      })
      .catch(() => null)
      .finally(() => {
        csrfState.priming = null;
      });
  }
  await csrfState.priming;
}

async function readPayload(response) {
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    return response.json().catch(() => null);
  }
  return response.text().catch(() => "");
}

export function useApi() {
  async function api(path, options = {}) {
    const { timeout = DEFAULT_TIMEOUT_MS, headers: extraHeaders, ...fetchOptions } = options;
    const method = String(fetchOptions.method || "GET").toUpperCase();
    if (MUTATING_METHODS.has(method) && !csrfState.token) {
      await primeCsrfToken();
    }

    // Merge headers explicitly: spreading `options` after `headers` used to
    // replace them wholesale and silently drop the CSRF token.
    const headers = {
      "Content-Type": "application/json",
      ...(extraHeaders || {})
    };
    if (MUTATING_METHODS.has(method) && csrfState.token) {
      headers["X-CSRF-Token"] = csrfState.token;
    }

    // iOS Safari can leave a request pending forever after the tab was
    // backgrounded; a timeout turns that into a visible, retryable error.
    const controller = new AbortController();
    const timer = timeout ? setTimeout(() => controller.abort(), timeout) : null;

    let response;
    try {
      response = await fetch(path, {
        ...fetchOptions,
        method,
        headers,
        credentials: "same-origin",
        signal: controller.signal
      });
    } catch (error) {
      const err = new Error(
        error?.name === "AbortError" ? "请求超时，请稍后重试。" : "网络连接失败，请检查网络后重试。"
      );
      err.status = 0;
      err.network = true;
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }

    const nextCsrfToken = response.headers.get("x-csrf-token");
    if (nextCsrfToken) {
      csrfState.token = nextCsrfToken;
    }

    const payload = await readPayload(response);

    if (!response.ok) {
      const err = new Error(payload?.message || `请求失败（${response.status}）`);
      err.status = response.status;
      err.details = payload?.details || null;
      if (response.status === 401 && !path.startsWith("/api/auth/")) {
        unauthorizedHandler?.();
      }
      throw err;
    }

    return payload;
  }

  function notify(message, type = "success") {
    const { pushToast } = useToast();
    pushToast(message, type === "error" ? "danger" : type);
  }

  return { api, notify, csrfToken: csrfState };
}
