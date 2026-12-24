<template>
  <div v-for="(line, index) in visible" :key="index" class="log-line">
    <span v-if="line.time" class="log-time">{{ line.time }}</span>
    <span v-if="line.level" class="log-level" :class="line.level.toLowerCase()">{{ line.level }}</span>
    <span class="log-text"><span v-if="line.fromPanel" class="log-origin">面板</span>{{ line.text }}</span>
  </div>
  <p v-if="!visible.length" class="log-empty"><slot>没有日志。</slot></p>
</template>

<script setup>
import { computed } from "vue";
import { isAtLeast, parseLogLine } from "../../utils/logs.js";

const props = defineProps({
  lines: { type: Array, required: true },
  // Lines below this level are hidden, e.g. "WRN" for warnings and errors only.
  minimumLevel: { type: String, default: "DBG" }
});

const parsed = computed(() => {
  const now = new Date();
  return props.lines.map((line) => parseLogLine(line, now));
});
const visible = computed(() => parsed.value.filter((line) => isAtLeast(line.level, props.minimumLevel)));
</script>

<style scoped>
/* Meant for .log-surface, which is dark in both themes. */
.log-line { display: flex; gap: 10px; }
.log-time { flex-shrink: 0; color: #7d8794; }
.log-level { flex-shrink: 0; font-weight: 600; color: #8892a0; }
.log-level.inf { color: #4f9bff; }
.log-level.wrn { color: #e0b23e; }
.log-level.err, .log-level.ftl { color: #f07a7d; }
.log-text { min-width: 0; white-space: pre-wrap; overflow-wrap: anywhere; color: #c4cad4; }
.log-origin {
  margin-right: 6px;
  padding: 0 5px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.14);
  color: #e6e9ee;
  font-size: 0.92em;
}
.log-empty { margin: 0; color: #8892a0; }

@media (max-width: 640px) {
  .log-line { gap: 8px; }
}
</style>
