"use strict";

// Turns cloudflared's log output into a reason a panel user can act on. The
// quoted texts are strings of the 2026.12.2 binary, except "Unauthorized: ",
// "Tunnel not found" and "Invalid tunnel secret": those are Cloudflare's answers,
// which cloudflared only passes on.

const RULES = [
  {
    code: "port-conflict",
    pattern: /address already in use/i,
    message: "metrics 端口被其他进程占用。"
  },
  {
    code: "unsupported-version",
    pattern: /flag provided but not defined: -+token-file/i,
    message: "当前 cloudflared 版本过旧，不支持 --token-file，请先升级 cloudflared。"
  },
  {
    code: "invalid-token",
    pattern: /Provided Tunnel token is not valid|Invalid tunnel secret|Unauthorized: |Tunnel not found/i,
    message: "Cloudflare 拒绝了这条 Tunnel 的凭证，它可能已被删除，或密钥已经轮换。"
  },
  {
    code: "invalid-config",
    pattern: /error parsing YAML|error parsing tunnel ID|Validation failed|Rule #\d+/i,
    message: "本地路由配置没有通过 cloudflared 校验。"
  },
  {
    code: "dns",
    pattern: /lookup \S*argotunnel\.com|Couldn't resolve SRV record|edge discovery.*no such host/i,
    message: "解析不到 Cloudflare 边缘节点的域名，请检查主机的 DNS。"
  },
  {
    code: "edge-unreachable",
    pattern: /:7844\b|Unable to establish connection with Cloudflare edge|failed to dial to edge|TLS handshake with edge error/i,
    message: "连不上 Cloudflare 边缘节点，请检查主机到外网 7844 端口的出站连接。"
  }
];

function stripTimestamp(line) {
  return String(line || "")
    .replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z\s+/, "")
    .trim();
}

// Warnings are left out: a healthy cloudflared prints some at every start.
function isProblemLine(line) {
  return /^(ERR|FTL)\b/.test(line);
}

/**
 * The most recent known problem in `lines`, or null. Lines logged before the
 * last successful edge connection are history, not the current problem.
 */
function explainLogs(lines = []) {
  const cleaned = lines.filter((line) => !line.includes("[panel]")).map(stripTimestamp);
  const lastConnected = cleaned.findLastIndex((line) => line.includes("Registered tunnel connection"));
  const current = cleaned.slice(lastConnected + 1).reverse();

  for (const line of current) {
    const rule = RULES.find((item) => item.pattern.test(line));
    if (rule) {
      return { code: rule.code, message: rule.message };
    }
  }

  const problem = current.find(isProblemLine);
  return problem ? { code: "unknown", message: problem.replace(/^\w+\s+/, "").slice(0, 300) } : null;
}

module.exports = {
  explainLogs,
  stripTimestamp
};
