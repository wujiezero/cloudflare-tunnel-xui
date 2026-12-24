<template>
  <!-- On <body>, because #app is a stacking context of its own: in there the
       toasts stay below every drawer and dialog, whatever their z-index. -->
  <Teleport to="body">
    <div class="toast-stack" aria-live="polite">
      <transition-group name="toast">
        <div
          v-for="t in state.toasts"
          :key="t.id"
          class="toast-item"
          :class="t.kind"
          role="status"
          @click="viewport.isTouch && !t.actionLabel && dismissToast(t.id)"
        >
          <span class="toast-icon" :class="t.kind">
            <el-icon v-if="t.kind === 'success'"><Check /></el-icon>
            <el-icon v-else-if="t.kind === 'danger'"><Close /></el-icon>
            <template v-else-if="t.kind === 'warning'">!</template>
            <template v-else>i</template>
          </span>
          <span class="toast-text">
            {{ t.text }}<span v-if="t.repeat > 1" class="toast-repeat mono">×{{ t.repeat }}</span>
          </span>
          <button v-if="t.actionLabel" class="toast-action" type="button" @click.stop="handleAction(t)">
            {{ t.actionLabel }}
          </button>
          <button v-if="!viewport.isTouch || t.actionLabel" class="toast-dismiss" type="button" aria-label="关闭" @click.stop="dismissToast(t.id)">
            <el-icon><Close /></el-icon>
          </button>
        </div>
      </transition-group>
    </div>
  </Teleport>
</template>

<script setup>
import { Check, Close } from "@element-plus/icons-vue";
import { useToast } from "../../composables/useToast.js";
import { useViewport } from "../../composables/useViewport.js";

const { state, dismissToast } = useToast();
const { viewport } = useViewport();

function handleAction(toast) {
  toast.onAction?.();
  dismissToast(toast.id);
}
</script>

<style scoped>
.toast-stack {
  position: fixed;
  bottom: 24px;
  left: 50%; /* in the middle, clear of the buttons at the end of dialogs and the editor */
  z-index: 9999; /* Element's overlays count up from 2000 */
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: min(400px, calc(100vw - 32px));
  transform: translateX(-50%);
  pointer-events: none;
}
.toast-item {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: 100%;
  padding: 12px 14px;
  border: 1px solid var(--border-strong);
  border-radius: 12px;
  background: var(--card);
  box-shadow: var(--shadow-toast);
  pointer-events: auto;
}
.toast-icon {
  flex-shrink: 0;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-top: 1px;
  font-size: 12px;
  font-weight: 700;
}
.toast-icon .el-icon { font-size: 10px; }
.toast-icon.success { background: var(--success-soft); color: var(--success); }
.toast-icon.warning { background: var(--warning-soft); color: var(--warning); }
.toast-icon.danger  { background: var(--danger-soft);  color: var(--danger); }
.toast-icon.info    { background: var(--accent-soft);  color: var(--accent); }
.toast-text {
  flex: 1;
  min-width: 0;
  font-size: var(--fs-sm);
  color: var(--text);
  padding-top: 1px;
  line-height: var(--lh-base);
  overflow-wrap: anywhere;
  white-space: pre-line;
}
.toast-repeat { margin-left: 6px; font-size: 11px; color: var(--text-3); }
.toast-action {
  flex-shrink: 0;
  padding: 2px 10px;
  border-radius: 6px;
  border: 1px solid var(--border-strong);
  background: transparent;
  color: var(--accent);
  font-size: 12.5px;
  font-weight: 700;
  cursor: pointer;
}
.toast-action:hover { border-color: var(--accent); }
.toast-dismiss {
  flex-shrink: 0;
  display: flex;
  padding: 2px;
  border: none;
  background: transparent;
  color: var(--text-3);
  cursor: pointer;
}
.toast-dismiss:hover { color: var(--text-2); }
.toast-dismiss .el-icon { font-size: 12px; }

.toast-enter-active { transition: opacity var(--motion-normal) var(--motion-ease), transform var(--motion-slow) var(--spring); }
.toast-enter-from { opacity: 0; transform: translateY(12px) scale(0.96); }
.toast-leave-active { transition: opacity var(--motion-fast) ease, transform var(--motion-fast) ease; position: absolute; }
.toast-leave-to { opacity: 0; transform: translateY(8px); }
.toast-move { transition: transform var(--motion-normal) var(--motion-ease); }

/* Phones: iOS banner style at the top, under the notch / Dynamic Island. */
@media (max-width: 760px) {
  .toast-stack {
    top: calc(var(--safe-top) + 8px);
    bottom: auto;
    width: min(420px, calc(100vw - 24px));
  }
  .toast-item {
    align-items: center;
    padding: 12px 14px;
    border-radius: 16px;
    background: var(--chrome);
    -webkit-backdrop-filter: saturate(180%) blur(20px);
    backdrop-filter: saturate(180%) blur(20px);
  }
  .toast-text { font-size: 14px; font-weight: 500; }
  .toast-enter-from { transform: translateY(-24px) scale(0.96); }
  .toast-leave-to { transform: translateY(-24px); }
}
</style>
