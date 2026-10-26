<template>
  <div class="chart-wrapper" :style="{ height: `${height}px` }">
    <canvas ref="canvasRef" :aria-label="label" role="img"></canvas>
  </div>
</template>

<script setup>
import { ref, onMounted, onBeforeUnmount, watch } from "vue";
import {
  Chart, LineController, LineElement, PointElement, LinearScale, CategoryScale, Filler, Tooltip
} from "chart.js";
import { useTheme } from "../../composables/useTheme.js";
import { formatBytes } from "../../utils/formatters.js";

// Register only what a line chart needs (registerables pulls in every chart type).
Chart.register(LineController, LineElement, PointElement, LinearScale, CategoryScale, Filler, Tooltip);

const props = defineProps({
  history: { type: Array, default: () => [] },
  dataKey: { type: String, default: "activeConnections" },
  label: { type: String, default: "" },
  // Name of a CSS custom property (e.g. "--accent"); a "-soft" variant of the
  // same token is used for the fill when present.
  color: { type: String, default: "--accent" },
  // "bytes" formats the axis/tooltip as KB/MB.
  unit: { type: String, default: "" },
  height: { type: Number, default: 180 }
});

const { state: themeState } = useTheme();
const canvasRef = ref(null);
let chartInstance = null;

function resolveToken(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function parseMetricNumber(value) {
  if (typeof value === "number") return value;
  const match = String(value).trim().match(/^([\d.]+)\s*(B|KB|MB|GB|TB)?$/i);
  if (!match) return Number.NaN;
  const unit = (match[2] || "").toUpperCase();
  const multipliers = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 };
  return Number(match[1]) * (multipliers[unit] || 1);
}

function buildChartData(history) {
  const labels = history.map((h) =>
    new Date(h.time).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
  );
  const values = history.map((h) => {
    const v = h?.parsed?.[props.dataKey];
    if (v === "—" || v === undefined) return 0;
    const num = parseMetricNumber(v);
    return Number.isNaN(num) ? 0 : num;
  });
  return { labels, values };
}

function formatValue(value) {
  return props.unit === "bytes" ? formatBytes(Number(value)) : String(value);
}

function themeColors() {
  const solid = resolveToken(props.color) || "#2a6df6";
  return {
    solid,
    soft: resolveToken(`${props.color}-soft`) || solid,
    grid: resolveToken("--border") || "rgba(127,127,127,0.12)",
    tick: resolveToken("--text-3") || "#8b93a1"
  };
}

function createChart() {
  if (!canvasRef.value) return;
  const { labels, values } = buildChartData(props.history);
  const colors = themeColors();
  chartInstance?.destroy();
  chartInstance = new Chart(canvasRef.value, {
    type: "line",
    data: {
      labels,
      datasets: [{
        label: props.label,
        data: values,
        borderColor: colors.solid,
        backgroundColor: colors.soft,
        fill: true,
        tension: 0.35,
        pointRadius: 0,
        pointHoverRadius: 4,
        pointHitRadius: 12,
        borderWidth: 2
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 300 },
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          displayColors: false,
          callbacks: { label: (ctx) => `${props.label}: ${formatValue(ctx.parsed.y)}` }
        }
      },
      scales: {
        x: { ticks: { maxTicksLimit: 5, maxRotation: 0, font: { size: 10 }, color: colors.tick }, grid: { display: false }, border: { display: false } },
        y: {
          beginAtZero: true,
          ticks: { maxTicksLimit: 4, font: { size: 10 }, color: colors.tick, callback: (v) => formatValue(v) },
          grid: { color: colors.grid },
          border: { display: false }
        }
      }
    }
  });
}

// Update data in place instead of rebuilding the chart on every sample:
// avoids the flash and keeps the line animating smoothly.
function updateChart() {
  if (!chartInstance) {
    createChart();
    return;
  }
  const { labels, values } = buildChartData(props.history);
  chartInstance.data.labels = labels;
  chartInstance.data.datasets[0].data = values;
  chartInstance.update();
}

watch(() => props.history, updateChart);
watch(() => themeState.darkMode, () => requestAnimationFrame(createChart));
onMounted(createChart);
onBeforeUnmount(() => chartInstance?.destroy());
</script>

<style scoped>
.chart-wrapper { position: relative; width: 100%; }
</style>
