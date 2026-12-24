import { computed, shallowRef, watch } from "vue";
import { useApi } from "./useApi.js";
import { useCloudflared } from "./useCloudflared.js";
import { confirmAction } from "./useConfirm.js";

// Looking for a newer cloudflared and installing it. The work happens on the
// server; its progress arrives with the regular status.

const { api, notify } = useApi();
const { state, activeConnectors, refreshStatus } = useCloudflared();

const checking = shallowRef(false);
const checkError = shallowRef("");
const requesting = shallowRef(false);
const upgrading = computed(() => requesting.value || Boolean(state.upgrade?.active));

/** The server remembers its answer for a few hours; `force` makes it ask again. */
async function checkRelease({ force = false } = {}) {
  if (checking.value) return;
  checking.value = true;
  checkError.value = "";
  try {
    state.binary = await api(`/api/cloudflared/release${force ? "?refresh=1" : ""}`, { timeout: 60000 });
    if (force && state.binary.state === "ready" && !state.binary.updateAvailable) {
      notify(`cloudflared ${state.binary.version} 已是最新版本`);
    }
  } catch (error) {
    if (error.status !== 401) checkError.value = error.message;
  } finally {
    checking.value = false;
  }
}

async function requestUpgrade() {
  requesting.value = true;
  try {
    state.upgrade = await api("/api/cloudflared/upgrade", { method: "POST" });
  } catch (error) {
    notify(error.message, "error");
    await refreshStatus({ fresh: true });
  } finally {
    requesting.value = false;
  }
}

async function startUpgrade() {
  const { version, latestVersion } = state.binary;
  const running = activeConnectors.value.filter((item) => item.manageable).length;
  const consequence = running
    ? `${running} 个运行中的连接器会逐个换到新版本：新进程连上之后旧进程才退出，域名不会中断访问，` +
      "但 WebSocket、SSH、大文件下载这类长连接需要重连。"
    : "当前没有运行中的连接器，下次启动时会使用新版本。";
  const confirmed = await confirmAction({
    title: `升级 cloudflared 到 ${latestVersion}`,
    message: `当前版本 ${version}。${consequence}`,
    confirmText: "开始升级"
  });
  if (confirmed) await requestUpgrade();
}

// Tells how an upgrade ended, on whatever page the user is by then.
watch(
  () => Boolean(state.upgrade?.active),
  (active, wasActive) => {
    if (active || !wasActive || !state.upgrade) return;
    const { step, message, failures, fromVersion } = state.upgrade;
    if (step === "failed") {
      notify(`cloudflared ${fromVersion ? "升级" : "安装"}失败：${message}`, "error");
    } else {
      notify(message, failures.length ? "warning" : "success");
    }
  }
);

export function useUpgrade() {
  return { checking, checkError, upgrading, checkRelease, startUpgrade, requestUpgrade };
}
