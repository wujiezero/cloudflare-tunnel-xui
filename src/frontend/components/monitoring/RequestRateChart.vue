<template>
  <div class="chart-frame">
    <canvas ref="canvas" role="img" :aria-label="summary"></canvas>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, useTemplateRef, watch } from "vue";
import { Chart, Filler, LineController, LineElement, LinearScale, PointElement, Tooltip } from "chart.js";
import { useTheme } from "../../composables/useTheme.js";

// Only what a line chart needs; chart.js also ships every other type.
Chart.register(LineController, LineElement, PointElement, LinearScale, Filler, Tooltip);

const props = defineProps({
  points: { type: Array, required: true } // [{ at, value }], requests per second
});

const { state: themeState } = useTheme();
const canvas = useTemplateRef("canvas");
let chart = null;

const summary = computed(() => {
  const values = props.points.map((point) => point.value);
  return `每秒请求数，当前 ${formatRate(values.at(-1) ?? 0)}，最高 ${formatRate(Math.max(0, ...values))}`;
});

function formatRate(value) {
  return value.toLocaleString("zh-CN", { maximumFractionDigits: value < 10 ? 1 : 0 });
}

function formatTime(at) {
  return new Date(at).toLocaleTimeString("zh-CN", { hour12: false });
}

function toData() {
  return props.points.map(({ at, value }) => ({ x: at, y: value }));
}

// The reader aims at a moment, not at a two pixel line.
const crosshair = {
  id: "crosshair",
  afterDatasetsDraw({ ctx, chartArea, tooltip, options }) {
    if (!tooltip?.opacity) return;
    ctx.save();
    ctx.strokeStyle = options.scales.x.ticks.color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(tooltip.caretX, chartArea.top);
    ctx.lineTo(tooltip.caretX, chartArea.bottom);
    ctx.stroke();
    ctx.restore();
  }
};

function draw() {
  const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const ticks = { color: token("--text-3"), font: { size: 11 } };
  chart?.destroy();
  // The accent lies outside sRGB. Without this the line gets another blue than the bars below it.
  const context = canvas.value.getContext("2d", { colorSpace: "display-p3" });
  chart = new Chart(context, {
    type: "line",
    data: {
      datasets: [{
        data: toData(),
        borderColor: token("--accent"),
        backgroundColor: token("--accent-soft"),
        borderWidth: 2,
        borderJoinStyle: "round",
        fill: true,
        pointRadius: 0,
        pointHoverRadius: 4,
        pointHoverBackgroundColor: token("--accent"),
        pointHoverBorderColor: token("--card"),
        pointHoverBorderWidth: 2
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false, // the line moves on with every reading, morphing it would show values that never were
      interaction: { mode: "index", intersect: false },
      plugins: {
        tooltip: {
          displayColors: false,
          callbacks: {
            title: ([item]) => formatTime(item.parsed.x),
            label: (item) => `${formatRate(item.parsed.y)} 次/秒`
          }
        }
      },
      scales: {
        x: {
          type: "linear",
          bounds: "data",
          ticks: { ...ticks, maxTicksLimit: 5, maxRotation: 0, callback: formatTime },
          grid: { display: false },
          border: { color: token("--border") }
        },
        y: {
          beginAtZero: true,
          suggestedMax: 1,
          ticks: { ...ticks, maxTicksLimit: 4, callback: formatRate },
          grid: { color: token("--border") },
          border: { display: false }
        }
      }
    },
    plugins: [crosshair]
  });
}

watch(() => props.points, () => {
  chart.data.datasets[0].data = toData();
  chart.update();
});
watch(() => themeState.darkMode, draw, { flush: "post" });
onMounted(draw);
onBeforeUnmount(() => chart?.destroy());
</script>

<style scoped>
.chart-frame { position: relative; height: 160px; }
</style>
