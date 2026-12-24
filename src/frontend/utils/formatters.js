// Numbers, times and names as the panel writes them.
// Pure and without imports, so that the unit tests can load this file directly.

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "—";
  if (bytes < 1) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toFixed(index ? 1 : 0)} ${units[index]}`;
}

/** Whole numbers with separators, abbreviated once they get long (12.3万). */
export function formatCount(value) {
  if (!Number.isFinite(value)) return "—";
  return new Intl.NumberFormat(
    "zh-CN",
    value < 100000 ? {} : { notation: "compact", maximumFractionDigits: 1 }
  ).format(value);
}

/** Time since `value`, e.g. of a process that started then: "3d 4h", "2h 5m", "4m 10s" or "9s". */
export function formatDuration(value, now = Date.now()) {
  const total = Math.max(0, Math.floor((now - new Date(value || Number.NaN).getTime()) / 1000));
  if (Number.isNaN(total)) return "—";
  const [days, hours, minutes] = [Math.floor(total / 86400), Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60];
  if (days) return `${days}d ${hours}h`;
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m ${total % 60}s`;
  return `${total}s`;
}

export function formatDateTime(value) {
  const date = new Date(value || Number.NaN);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("zh-CN", {
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit"
  });
}

export function formatRelativeTime(value, now = Date.now()) {
  const time = new Date(value || Number.NaN).getTime();
  if (Number.isNaN(time)) return "—";
  const seconds = Math.max(0, Math.round((now - time) / 1000));
  if (seconds < 60) return "刚刚"; // no label that counts seconds
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} 小时前`;
  return `${Math.floor(seconds / 86400)} 天前`;
}

export function getMappingDomains(tunnel) {
  return (tunnel?.configuration?.mappings || []).map((mapping) => mapping.hostname || mapping.service).filter(Boolean);
}

/** The first few of a tunnel's domains, and how the button for the rest reads. */
export function getDomainChips(domains, maxShown, expanded) {
  const list = [...new Set((domains || []).filter(Boolean))];
  return {
    shown: expanded ? list : list.slice(0, maxShown),
    hidden: expanded ? 0 : Math.max(0, list.length - maxShown),
    hasMore: list.length > maxShown,
    label: expanded ? "收起" : `+${list.length - maxShown} 个`
  };
}
