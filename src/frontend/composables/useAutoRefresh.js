import { onBeforeUnmount, onMounted, shallowRef, watch } from "vue";

export const REFRESH_INTERVALS = [
  { value: 0, label: "手动" },
  { value: 1000, label: "每 1 秒" },
  { value: 3000, label: "每 3 秒" },
  { value: 5000, label: "每 5 秒" },
  { value: 10000, label: "每 10 秒" },
  { value: 30000, label: "每 30 秒" },
  { value: 60000, label: "每 60 秒" }
];

/**
 * Calls `load` when the component appears and then every `interval` ms (0 = only
 * on request) for as long as it exists. Never overlaps two calls, and rests
 * while the page is hidden (locked phone, background tab).
 */
export function useAutoRefresh(load, initialInterval = 5000) {
  const interval = shallowRef(initialInterval);
  const refreshing = shallowRef(false); // only for refreshes the user asked for
  let running = null;
  let timer = null;
  let mounted = false;

  function run() {
    running ??= Promise.resolve(load()).finally(() => {
      running = null;
    });
    return running;
  }

  function schedule() {
    clearTimeout(timer);
    if (!mounted || !interval.value) return;
    timer = setTimeout(async () => {
      if (!document.hidden) await run();
      schedule();
    }, interval.value);
  }

  async function refresh() {
    refreshing.value = true;
    try {
      await run();
    } finally {
      refreshing.value = false;
    }
  }

  watch(interval, (value) => {
    if (value) run();
    schedule();
  });
  onMounted(() => {
    mounted = true;
    run();
    schedule();
  });
  onBeforeUnmount(() => {
    mounted = false;
    clearTimeout(timer);
  });

  return { interval, refreshing, refresh };
}
