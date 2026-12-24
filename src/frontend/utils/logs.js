// cloudflared log lines, taken apart for display.
// Pure and without imports, so that the unit tests can load this file directly.

const CONSOLE_LINE = /^(\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-][\d:]+))\s+(?:([A-Z]{3,5})\s+)?([\s\S]*)$/;
const LEVELS = { D: "DBG", I: "INF", W: "WRN", E: "ERR", F: "FTL" };
const SEVERITY = { DBG: 0, INF: 1, "": 1, WRN: 2, ERR: 3, FTL: 3 };

function toLevel(text) {
  return LEVELS[String(text || "").charAt(0).toUpperCase()] || "";
}

/** Local time; the date is only added when it is not today. */
export function formatLogTime(value, now = new Date()) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const pad = (number) => String(number).padStart(2, "0");
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join(":");
  const isToday = date.toDateString() === now.toDateString();
  return isToday ? time : `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${time}`;
}

/** { time, level, text, fromPanel }: `level` is empty for output without one, e.g. a stack trace. */
export function parseLogLine(rawLine, now = new Date()) {
  const line = String(rawLine || "");
  if (line.startsWith("{")) {
    // `--logfile` of a cloudflared started outside the panel is written as JSON.
    try {
      const { time, level, message, ...fields } = JSON.parse(line);
      const details = Object.entries(fields).map(([name, value]) => `${name}=${value}`);
      return { time: formatLogTime(time, now), level: toLevel(level), text: [message, ...details].join(" "), fromPanel: false };
    } catch (_) {
      // Not JSON after all: shown as it is.
    }
  }
  const match = CONSOLE_LINE.exec(line);
  if (!match) {
    return { time: "", level: "", text: line, fromPanel: false };
  }
  const fromPanel = match[3].startsWith("[panel] ");
  return {
    time: formatLogTime(match[1], now),
    level: toLevel(match[2]),
    text: fromPanel ? match[3].slice(8) : match[3],
    fromPanel
  };
}

/** `minimum` is a level such as "WRN"; lines without a level count as information. */
export function isAtLeast(level, minimum) {
  return SEVERITY[level] >= SEVERITY[minimum];
}
