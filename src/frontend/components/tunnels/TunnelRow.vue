<template>
  <article class="tunnel-row surface-card" :class="{ selected, 'select-mode': selectable, 'is-action-running': pending }">
    <label v-if="selectable" class="row-check-hit" :aria-label="`选择 ${tunnel.name}`">
      <input type="checkbox" class="row-check" :checked="selected" @change="$emit('select')" />
    </label>

    <button type="button" class="row-identity" @click="$emit(picking ? 'select' : 'edit')">
      <span class="row-name-line">
        <span class="status-dot" :class="[health.level, { pulse: health.online }]"></span>
        <span class="row-name" :title="tunnel.name">{{ tunnel.name }}</span>
        <el-tag :type="health.tag" size="small" round>{{ health.label }}</el-tag>
      </span>
      <span class="row-meta mono">{{ facts }}</span>
    </button>

    <div class="row-chips" :class="{ 'scroll-x': viewport.isMobile }">
      <button
        v-for="domain in chips.shown"
        :key="domain"
        type="button"
        class="domain-chip mono"
        :title="`复制 ${domain}`"
        @click="copyText(domain, '域名')"
      ><el-icon><Link /></el-icon><span class="domain-chip-text">{{ domain }}</span></button>
      <button v-if="chips.hasMore" type="button" class="domain-chip more" @click="expanded = !expanded">{{ chips.label }}</button>
      <span v-if="routesError" class="row-empty unread" :title="routesError">路由读取失败</span>
      <span v-else-if="!domains.length" class="row-empty">未配置路由</span>
    </div>

    <div v-if="!picking" class="row-actions">
      <el-button
        :size="viewport.isMobile ? undefined : 'small'"
        :type="main.type"
        plain
        class="row-main-action"
        :icon="main.action === 'stop' ? VideoPause : VideoPlay"
        :loading="Boolean(pending)"
        @click="$emit(main.action)"
      >{{ main.label }}</el-button>
      <button
        type="button"
        class="icon-button"
        :disabled="!connector"
        :title="connector ? '日志与指标' : '没有在本机运行，没有日志'"
        aria-label="日志与指标"
        @click="$emit('inspect')"
      >
        <el-icon><Document /></el-icon>
      </button>
      <button type="button" class="icon-button" title="编辑路由" aria-label="编辑路由" @click="$emit('edit')">
        <el-icon><Edit /></el-icon>
      </button>
      <el-dropdown trigger="click" placement="bottom-end" @command="(event) => $emit(event)">
        <button type="button" class="icon-button" title="更多" aria-label="更多">
          <el-icon><MoreFilled /></el-icon>
        </button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item v-if="connector?.running" command="restart" :icon="RefreshRight" :disabled="Boolean(pending)">重启连接器</el-dropdown-item>
            <el-dropdown-item command="copy-id" :icon="CopyDocument">复制 Tunnel ID</el-dropdown-item>
            <el-dropdown-item v-if="viewport.isMobile" command="select" :icon="Finished">选择</el-dropdown-item>
            <el-dropdown-item command="delete" :icon="Delete" divided class="is-danger" :disabled="inUse">
              {{ inUse ? "运行中，无法删除" : "删除 Tunnel" }}
            </el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
    </div>

    <p v-if="problem" class="row-problem" :class="health.level">
      <el-icon><WarningFilled /></el-icon><span>{{ problem }}</span>
    </p>
  </article>
</template>

<script setup>
import { computed, shallowRef } from "vue";
import {
  CopyDocument, Delete, Document, Edit, Finished, Link, MoreFilled, RefreshRight, VideoPause, VideoPlay, WarningFilled
} from "@element-plus/icons-vue";
import { useClipboard } from "../../composables/useClipboard.js";
import { useNow } from "../../composables/useNow.js";
import { useViewport } from "../../composables/useViewport.js";
import { describeAction, describeProblem } from "../../utils/connectors.js";
import { formatDuration, getDomainChips, getMappingDomains } from "../../utils/formatters.js";

const props = defineProps({
  tunnel: { type: Object, required: true },
  health: { type: Object, required: true },
  // The connector of this tunnel on this host, if there is one.
  connector: { type: Object, default: null },
  // "start" | "stop" | "restart" while the user's request is being carried out.
  pending: { type: String, default: "" },
  selectable: { type: Boolean, default: false },
  selected: { type: Boolean, default: false }
});
defineEmits(["select", "edit", "start", "stop", "restart", "inspect", "copy-id", "delete"]);

const { viewport } = useViewport();
const { copyText } = useClipboard();
const now = useNow();
const expanded = shallowRef(false);

/** On phones, choosing several rows is a mode of its own: a tap selects, the buttons are gone. */
const picking = computed(() => props.selectable && viewport.isMobile);
const main = computed(() => describeAction(props.health, props.pending));
const inUse = computed(() => props.health.runningLocally || props.health.connections > 0);
const problem = computed(() => describeProblem(props.connector, now.value));
const domains = computed(() => getMappingDomains(props.tunnel));
const routesError = computed(() => props.tunnel.configuration?.error || "");
const chips = computed(() =>
  // Phones scroll the chips sideways, so nothing has to be left out there.
  viewport.isMobile ? getDomainChips(domains.value, Infinity, false) : getDomainChips(domains.value, 3, expanded.value)
);

const facts = computed(() => {
  const { connections, elsewhere, runningLocally } = props.health;
  const others = runningLocally ? `别处 ${elsewhere} 个副本` : "在别处运行";
  return [
    `${connections} 连接`,
    !routesError.value && `${domains.value.length} 路由`,
    props.connector?.startedAt && `本机 ${formatDuration(props.connector.startedAt, now.value)}`,
    elsewhere && others
  ].filter(Boolean).join(" · ");
});
</script>

<style scoped>
.tunnel-row {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  padding: 14px 16px;
  transition: border-color var(--motion-fast) var(--motion-ease), background-color var(--motion-fast) var(--motion-ease);
}
.tunnel-row.is-action-running { border-color: var(--accent-ring); }
.tunnel-row.selected { border-color: var(--accent); background: color-mix(in oklab, var(--card) 92%, var(--accent)); }

.row-check-hit {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  margin: -6px -6px -6px -8px;
  flex-shrink: 0;
  cursor: pointer;
}
.row-check { width: 17px; height: 17px; margin: 0; accent-color: var(--accent); cursor: pointer; }

.row-identity {
  min-width: 170px;
  flex: 1 1 200px;
  display: grid;
  gap: 4px;
  padding: 4px 0;
  border: none;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.row-name-line { display: flex; align-items: center; gap: 8px; min-width: 0; }
.row-name { font-weight: 650; font-size: 14.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text); }
.row-name-line .el-tag { flex-shrink: 0; }
@media (hover: hover) {
  .row-identity:hover .row-name { color: var(--accent); }
}
.row-meta { font-size: 12px; color: var(--text-2); }

.row-chips { display: flex; flex-wrap: wrap; gap: 6px; flex: 2 1 260px; min-width: 0; }
.row-empty { align-self: center; font-size: 12.5px; color: var(--text-3); }
.row-empty.unread { color: var(--warning); }

.row-actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; margin-left: auto; }
.row-main-action { position: relative; overflow: hidden; min-width: 96px; }
.is-action-running .row-main-action::after {
  content: "";
  position: absolute;
  inset: -1px;
  border-radius: inherit;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.32), transparent);
  transform: translateX(-110%);
  animation: tunnel-action-sweep 1.05s ease-in-out infinite;
}
@keyframes tunnel-action-sweep { 100% { transform: translateX(110%); } }

.row-problem {
  flex-basis: 100%;
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 0;
  padding-top: 10px;
  border-top: 1px solid var(--border);
  font-size: 12.5px;
  line-height: var(--lh-base);
  color: var(--warning);
  overflow-wrap: anywhere;
}
.row-problem.err { color: var(--danger); }
.row-problem .el-icon { flex-shrink: 0; margin-top: 2px; font-size: 14px; }

@media (max-width: 760px) {
  .tunnel-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
    padding: 14px;
    border-radius: 16px;
  }
  .tunnel-row.select-mode { grid-template-columns: auto minmax(0, 1fr); column-gap: 12px; }
  .tunnel-row.select-mode .row-chips, .tunnel-row.select-mode .row-problem { grid-column: 2; }
  .row-check-hit { margin: 0; width: 32px; height: 32px; }
  .row-check { width: 22px; height: 22px; }
  .row-identity { min-width: 0; padding: 0; }
  .row-name { font-size: 16px; }
  .row-chips { flex-wrap: nowrap; margin: 0 -14px; padding: 0 14px; scroll-padding: 0 14px; }
  .row-actions { width: 100%; margin-left: 0; gap: 8px; }
  .row-main-action { flex: 1; height: 40px; }
}
@media (prefers-reduced-motion: reduce) {
  .is-action-running .row-main-action::after { display: none; }
}
</style>
