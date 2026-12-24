import { useToast } from "./useToast.js";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const DEFAULT_TIMEOUT_MS = 30000;

const { pushToast } = useToast();

// Set by useAuth: called when an authenticated request comes back 401
// (session expired or server restarted with the in-memory session store).
let unauthorizedHandler = null;
export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = handler;
}

// Every API response carries the token that the next change has to send along.
let csrfToken = "";
let priming = null;

function rememberCsrfToken(response) {
  csrfToken = response.headers.get("x-csrf-token") || csrfToken;
}

function primeCsrfToken() {
  priming ??= fetch("/api/auth/me", { credentials: "same-origin" })
    .then(rememberCsrfToken, () => null)
    .finally(() => {
      priming = null;
    });
  return priming;
}

async function readPayload(response) {
  const text = await response.text();
  if (!(response.headers.get("content-type") || "").includes("application/json")) {
    return text;
  }
  try {
    return JSON.parse(text);
  } catch (_) {
    return null;
  }
}

function toNetworkError(error) {
  const timedOut = error?.name === "AbortError";
  return Object.assign(new Error(timedOut ? "请求超时，请稍后重试。" : "网络连接失败，请检查网络后重试。"), {
    status: 0,
    code: timedOut ? "timeout" : "network",
    details: null
  });
}

/** Resolves to the response body; rejects with an error that has `status`, `code` and `details`. */
async function api(path, options = {}, isRetry = false) {
  const { timeout = DEFAULT_TIMEOUT_MS, headers: extraHeaders, ...fetchOptions } = options;
  const method = String(fetchOptions.method || "GET").toUpperCase();
  const mutating = MUTATING_METHODS.has(method);
  if (mutating && !csrfToken) {
    await primeCsrfToken();
  }

  // iOS Safari can leave a request pending forever after the tab was
  // backgrounded; a timeout turns that into a visible, retryable error.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  let response;
  let payload;
  try {
    response = await fetch(path, {
      ...fetchOptions,
      method,
      // Merged here: an `options.headers` spread over them would drop the CSRF token.
      headers: {
        "Content-Type": "application/json",
        ...(mutating && csrfToken ? { "X-CSRF-Token": csrfToken } : {}),
        ...extraHeaders
      },
      credentials: "same-origin",
      signal: controller.signal
    });
    payload = await readPayload(response);
  } catch (error) {
    throw toNetworkError(error);
  } finally {
    clearTimeout(timer);
  }
  rememberCsrfToken(response);

  if (response.ok) {
    return payload;
  }
  if (payload?.code === "csrf" && !isRetry) {
    // The session behind the token is gone. The answer brought a new token, and with
    // it the server can say what is really wrong, e.g. that the user has to sign in.
    return api(path, options, true);
  }
  if (response.status === 401 && !path.startsWith("/api/auth/")) {
    unauthorizedHandler?.();
  }
  throw Object.assign(new Error(payload?.message || `请求失败（${response.status}）`), {
    status: response.status,
    code: payload?.code || "",
    details: payload?.details || null
  });
}

function notify(message, type = "success") {
  pushToast(message, type === "error" ? "danger" : type);
}

export function useApi() {
  return { api, notify };
}
