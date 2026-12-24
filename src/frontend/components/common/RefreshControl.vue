<template>
  <select v-model.number="interval" class="native-select refresh-select" aria-label="自动刷新间隔">
    <option v-for="option in REFRESH_INTERVALS" :key="option.value" :value="option.value">{{ option.label }}</option>
  </select>
  <button type="button" class="icon-button" title="立即刷新" aria-label="立即刷新" :class="{ spinning }" @click="$emit('refresh')">
    <el-icon><Refresh /></el-icon>
  </button>
</template>

<script setup>
import { Refresh } from "@element-plus/icons-vue";
import { REFRESH_INTERVALS } from "../../composables/useAutoRefresh.js";

const interval = defineModel({ type: Number, required: true });
defineProps({ spinning: { type: Boolean, default: false } });
defineEmits(["refresh"]);
</script>

<style scoped>
.refresh-select { width: 104px; }
</style>
