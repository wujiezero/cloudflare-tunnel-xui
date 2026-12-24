// How the state of a connector (a cloudflared process on this host) and of a
// tunnel is shown. A tunnel may be served by several connectors, also on other
// hosts, so the two are not the same thing.
//
// Pure and without imports, so that the unit tests can load this file directly.

const CONNECTOR_STATES = {
  connected: { level: "ok", label: "已连接" },
  running: { level: "ok", label: "运行中" }, // started outside the panel, connections unknown
  connecting: { level: "warn", label: "连接中" },
  starting: { level: "warn", label: "启动中" },
  restarting: { level: "warn", label: "等待重启" },
  stopping: { level: "idle", label: "停止中" },
  failed: { level: "err", label: "启动失败" },
  stopped: { level: "idle", label: "已停止" }
};

const TAGS = { ok: "success", warn: "warning", err: "danger", idle: "info" };

const PENDING_LABELS = { start: "启动中", stop: "停止中", restart: "重启中" };

function present(level, label) {
  return { level, label, tag: TAGS[level] };
}

export function describeConnector(connector) {
  if (connector?.replacing) {
    return present("ok", "切换中");
  }
  const { level, label } = CONNECTOR_STATES[connector?.state] || CONNECTOR_STATES.stopped;
  return present(level, label);
}

/** Runs on this host, or is about to: "stop" makes sense, "start" does not. */
export function isActive(connector) {
  return Boolean(connector) && !["stopped", "failed"].includes(connector.state);
}

/** Will change by itself within seconds. */
export function isSettling(connector) {
  return Boolean(connector?.replacing) || ["starting", "stopping"].includes(connector?.state);
}

/** What the user should know about a connector, e.g. why it is not connected. */
export function describeProblem(connector, now = Date.now()) {
  if (!connector?.problem) {
    return "";
  }
  const { attempts, nextAt } = connector.restart || {};
  if (!nextAt) {
    return connector.problem.message;
  }
  const seconds = Math.ceil((new Date(nextAt).getTime() - now) / 1000);
  const when = seconds > 90 ? `约 ${Math.round(seconds / 60)} 分钟后` : seconds > 0 ? `${seconds} 秒后` : "即将";
  return `${connector.problem.message}${when}自动重试（第 ${attempts} 次）。`;
}

function sumConnections(connectors) {
  return connectors.reduce((total, item) => total + (Number(item.connections) || 0), 0);
}

/**
 * Overall state of a tunnel. Cloudflare's own status can be a minute old, the
 * local connector's is seconds old, so the latter wins where both have a say.
 */
export function getTunnelHealth(tunnel, connector = null) {
  const others = (tunnel?.connectors || []).filter((item) => !item.own);
  const runningLocally = isActive(connector);
  // Cloudflare keeps listing our own connections for a while after they are gone.
  const outdated = !runningLocally && !others.length && (tunnel?.connectors || []).length > 0;
  const common = {
    runningLocally,
    elsewhere: others.length,
    connections: sumConnections(others) + (runningLocally ? connector.readyConnections || 0 : 0)
  };

  if (["connected", "running"].includes(connector?.state)) {
    return { ...present("ok", "在线"), online: true, rank: 4, ...common };
  }
  if (runningLocally) {
    return { ...describeConnector(connector), online: others.length > 0, rank: 2, ...common };
  }
  if (!outdated && tunnel?.status === "healthy") {
    return { ...present("ok", "在线"), online: true, rank: 4, ...common };
  }
  if (!outdated && tunnel?.status === "degraded") {
    return { ...present("warn", "降级"), online: true, rank: 3, ...common };
  }
  if (connector?.state === "failed") {
    return { ...describeConnector(connector), online: false, rank: 1, ...common };
  }
  if (tunnel?.status === "down" || outdated) {
    return { ...present("err", "离线"), online: false, rank: 1, ...common };
  }
  return { ...present("idle", "未运行"), online: false, rank: 0, ...common };
}

/** The main button of a tunnel: what it does, how it reads, and its Element Plus type. */
export function describeAction(health, pending = "") {
  if (pending) {
    return { action: pending, label: PENDING_LABELS[pending], type: pending === "stop" ? "danger" : "success" };
  }
  if (health.runningLocally) {
    return { action: "stop", label: "停止", type: "danger" };
  }
  return health.elsewhere
    ? { action: "start", label: "在本机启动", type: "primary" }
    : { action: "start", label: "启动", type: "success" };
}
