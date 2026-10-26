import { reactive } from "vue";

const MAX_TOASTS = 3;
const state = reactive({ toasts: [] });
const timers = new Map();
let counter = 0;

function dismissToast(id) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  const idx = state.toasts.findIndex((t) => t.id === id);
  if (idx !== -1) state.toasts.splice(idx, 1);
}

function scheduleDismiss(id, ms) {
  clearTimeout(timers.get(id));
  timers.set(id, setTimeout(() => dismissToast(id), ms));
}

function pushToast(text, kind = "info", extra = {}) {
  const duration = extra.sticky ? 6000 : kind === "danger" ? 5000 : 3400;

  // Repeated identical messages (e.g. a failing poll) refresh the existing
  // toast instead of stacking copies.
  const existing = state.toasts.find((t) => t.text === text && t.kind === kind && !t.actionLabel);
  if (existing && !extra.actionLabel) {
    existing.repeat = (existing.repeat || 1) + 1;
    scheduleDismiss(existing.id, duration);
    return existing.id;
  }

  const id = `toast-${Date.now()}-${counter++}`;
  state.toasts.push({ id, text, kind, ...extra });
  while (state.toasts.length > MAX_TOASTS) {
    dismissToast(state.toasts[0].id);
  }
  scheduleDismiss(id, duration);
  return id;
}

export function useToast() {
  return { state, pushToast, dismissToast };
}
