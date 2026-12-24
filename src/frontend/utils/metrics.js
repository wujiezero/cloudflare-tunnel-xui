// cloudflared's metrics (Prometheus text format), reduced to what the panel shows.
// Pure and without imports, so that the unit tests can load this file directly.

const SAMPLE = /^([a-zA-Z_:][\w:]*)(?:\{(.*)\})?\s+(\S+)/;

// The first name that is present counts; the others are from other cloudflared versions.
const NAMES = {
  connections: ["cloudflared_tunnel_ha_connections", "cloudflared_tunnel_active_connections"],
  requests: ["cloudflared_tunnel_total_requests", "cloudflared_tunnel_requests"],
  errors: ["cloudflared_tunnel_request_errors", "cloudflared_tunnel_total_errors"],
  inFlight: ["cloudflared_tunnel_concurrent_requests_per_tunnel"],
  sentBytes: ["cloudflared_tunnel_total_bytes", "cloudflared_tunnel_bytes_sent"],
  receivedBytes: ["cloudflared_tunnel_received_bytes", "cloudflared_tunnel_bytes_received"],
  memoryBytes: ["process_resident_memory_bytes"],
  startedAtSeconds: ["process_start_time_seconds"]
};

function readLabel(labels, name) {
  return new RegExp(`(?:^|,)${name}="([^"]*)"`).exec(labels)?.[1] || "";
}

/** One reading. Values the running version does not report are null. */
export function parseMetrics(text, at = Date.now()) {
  const samples = [];
  for (const line of String(text || "").split("\n")) {
    const match = line.startsWith("#") ? null : SAMPLE.exec(line);
    const value = match ? Number(match[3]) : Number.NaN;
    if (Number.isFinite(value)) {
      samples.push({ name: match[1], labels: match[2] || "", value });
    }
  }

  const reading = { at };
  for (const [key, names] of Object.entries(NAMES)) {
    const name = names.find((candidate) => samples.some((sample) => sample.name === candidate));
    reading[key] = name
      ? samples.filter((sample) => sample.name === name).reduce((total, sample) => total + sample.value, 0)
      : null;
  }
  reading.statusCodes = samples
    .filter((sample) => sample.name === "cloudflared_tunnel_response_by_code" && sample.value > 0)
    .map((sample) => ({ code: readLabel(sample.labels, "status_code"), count: sample.value }))
    .sort((a, b) => b.count - a.count);
  // A location a connection has moved away from stays in the list with the value 0.
  reading.locations = [
    ...new Set(
      samples
        .filter((sample) => sample.name === "cloudflared_tunnel_server_locations" && sample.value > 0)
        .map((sample) => readLabel(sample.labels, "edge_location"))
    )
  ].filter(Boolean);
  return reading;
}

/** Requests per second between consecutive readings: [{ at, value }], one item fewer than readings. */
export function computeRequestRates(readings) {
  const rates = [];
  for (let index = 1; index < readings.length; index += 1) {
    const [previous, current] = [readings[index - 1], readings[index]];
    const seconds = (current.at - previous.at) / 1000;
    // Counters start again at zero with a new process.
    const added = current.requests - previous.requests;
    if (seconds > 0 && previous.requests !== null && current.requests !== null) {
      rates.push({ at: current.at, value: added >= 0 ? added / seconds : 0 });
    }
  }
  return rates;
}
