import { reactive } from "vue";
import { useApi } from "./useApi.js";
import { useCloudflared } from "./useCloudflared.js";
import { confirmAction } from "./useConfirm.js";
import { useTunnels } from "./useTunnels.js";

// Starting, stopping and restarting the connector of a tunnel, with the
// questions and messages that belong to it, for every place with such a button.

// Cloudflare's own status and connection counts lag a few seconds behind.
const CLOUDFLARE_LAG_MS = 4000;
// Generous, because the backend waits for the connection. Giving up here would
// not cancel anything there, and the progress is visible in the status anyway.
const ACTION_TIMEOUT_MS = 120000;

const { api, notify } = useApi();
const { state, connectorFor, refreshStatus } = useCloudflared();
const { findTunnel, healthOf, loadTunnels, batchAction } = useTunnels();

/** The last failed start, for the dialog that explains it. */
const failure = reactive({ open: false, tunnelId: "", tunnelName: "", message: "", logs: [] });

function nameOf(tunnelId) {
  return findTunnel(tunnelId)?.name || connectorFor(tunnelId)?.tunnelName || tunnelId;
}

/** Marks the tunnels as being worked on until the status reflects the outcome. */
async function whilePending(tunnelIds, action, task) {
  for (const id of tunnelIds) state.pending[id] = action;
  try {
    return await task();
  } finally {
    await refreshStatus({ fresh: true });
    for (const id of tunnelIds) delete state.pending[id];
    setTimeout(() => loadTunnels({ silent: true }), CLOUDFLARE_LAG_MS);
  }
}

function request(tunnelId, action, query = "") {
  return whilePending([tunnelId], action, () =>
    api(`/api/tunnels/${encodeURIComponent(tunnelId)}/${action}${query}`, {
      method: "POST",
      timeout: ACTION_TIMEOUT_MS
    })
  );
}

async function startTunnel(tunnelId, { force = false } = {}) {
  if (state.pending[tunnelId]) return;
  const name = nameOf(tunnelId);
  try {
    const status = await request(tunnelId, "start", force ? "?force=true" : "");
    if (failure.tunnelId === tunnelId) failure.open = false; // a retry from the dialog
    if (status.alreadyRunning) {
      notify(`「${name}」已经在本机运行`, "info");
    } else if (status.state === "connected") {
      notify(`「${name}」已启动并连上 Cloudflare`);
    } else {
      notify(`「${name}」已启动，还没有连上 Cloudflare`, "warning");
    }
  } catch (error) {
    if (error.code === "running-elsewhere") {
      const confirmed = await confirmAction({
        title: `在本机启动「${name}」`,
        message: error.message,
        confirmText: "启动副本"
      });
      if (confirmed) await startTunnel(tunnelId, { force: true });
    } else if (error.status !== 401 && error.code !== "cancelled") {
      const logs = error.details?.logs || [];
      Object.assign(failure, { open: true, tunnelId, tunnelName: name, message: error.message, logs });
    }
  }
}

function describeStop(tunnelIds) {
  const alone = tunnelIds.filter((id) => !healthOf(id).elsewhere);
  const domains = new Set(alone.flatMap((id) => connectorFor(id)?.hostnames || []));
  const outage = domains.size ? `有 ${domains.size} 个域名会无法访问，直到再次启动。` : "";
  const kept = alone.length < tunnelIds.length ? "已在别处运行的 Tunnel 会继续由那里提供服务。" : "";
  return outage + kept;
}

async function stopTunnel(tunnelId) {
  const name = nameOf(tunnelId);
  const confirmed = await confirmAction({
    title: "确认停止 Tunnel",
    message: `将停止「${name}」在本机的连接器。${describeStop([tunnelId])}`,
    confirmText: "停止"
  });
  if (!confirmed) return;
  try {
    await request(tunnelId, "stop");
    notify(`「${name}」已停止`, "info");
  } catch (error) {
    notify(error.message, "error");
  }
}

/** Not confirmed first: the new process takes over before the old one leaves. */
async function restartTunnel(tunnelId) {
  if (state.pending[tunnelId]) return;
  const name = nameOf(tunnelId);
  try {
    await request(tunnelId, "restart");
    notify(`「${name}」已重启`);
  } catch (error) {
    if (error.code !== "cancelled") notify(`「${name}」重启失败：${error.message}`, "error");
  }
}

/** Removes what is left of a failed start, i.e. its log and the reason. */
async function dismissConnector(tunnelId) {
  try {
    await request(tunnelId, "stop");
  } catch (error) {
    notify(error.message, "error");
  }
}

const BATCH_LABELS = { start: "启动", stop: "停止", delete: "删除" };

function reportBatch(action, results) {
  const label = BATCH_LABELS[action];
  const failed = results.filter((item) => !item.success);
  const succeeded = results.length - failed.length;
  if (!failed.length) {
    notify(`已${label} ${succeeded} 个 Tunnel`);
    return;
  }
  const lines = [
    succeeded ? `已${label} ${succeeded} 个，${failed.length} 个失败：` : `${label}失败：`,
    ...failed.slice(0, 2).map((item) => `「${nameOf(item.tunnelId)}」${item.error}`)
  ];
  if (failed.length > 2) lines.push(`另有 ${failed.length - 2} 个失败`);
  notify(lines.join("\n"), succeeded ? "warning" : "error");
}

async function startTunnels(tunnelIds, { force = false } = {}) {
  const results = await whilePending(tunnelIds, "start", () => batchAction("start", tunnelIds, { force }));
  const elsewhere = results.filter((item) => item.code === "running-elsewhere").map((item) => item.tunnelId);
  const others = results.filter((item) => item.code !== "running-elsewhere");
  if (others.length) reportBatch("start", others);
  if (!elsewhere.length) return;

  const confirmed = await confirmAction({
    title: "这些 Tunnel 已在别处运行",
    message:
      `${elsewhere.map((id) => `「${nameOf(id)}」`).join("")}在别处已有连接器。` +
      "在本机启动会再增加一个副本，之后 Cloudflare 会把请求分给所有副本，请确认本机也能访问同样的源站。",
    confirmText: "启动副本"
  });
  if (confirmed) await startTunnels(elsewhere, { force: true });
}

async function stopTunnels(tunnelIds) {
  const confirmed = await confirmAction({
    title: "确认批量停止",
    message: `将停止 ${tunnelIds.length} 个 Tunnel 在本机的连接器。${describeStop(tunnelIds)}`,
    confirmText: "停止"
  });
  if (confirmed) {
    reportBatch("stop", await whilePending(tunnelIds, "stop", () => batchAction("stop", tunnelIds)));
  }
}

async function deleteTunnels(tunnelIds) {
  const confirmed = await confirmAction({
    title: "批量删除 Tunnel",
    message:
      `确定要删除选中的 ${tunnelIds.length} 个 Tunnel 吗？它们的路由会一并删除，无法恢复。` +
      "Cloudflare DNS 里指向它们的 CNAME 记录会留下，需要到 Cloudflare 控制台清理。",
    confirmText: "删除",
    danger: true
  });
  if (confirmed) {
    reportBatch("delete", await batchAction("delete", tunnelIds));
  }
}

export function useConnectorActions() {
  return {
    failure,
    startTunnel,
    stopTunnel,
    restartTunnel,
    dismissConnector,
    startTunnels,
    stopTunnels,
    deleteTunnels
  };
}
