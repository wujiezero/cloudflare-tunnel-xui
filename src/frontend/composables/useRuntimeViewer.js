import { reactive } from "vue";

// Which connector's logs or metrics are open. The dialog exists once, in the
// app layout, and can be opened from every page.
const viewer = reactive({ open: false, tunnelId: "", mode: "logs" });

function openRuntime(tunnelId, mode = "logs") {
  Object.assign(viewer, { open: true, tunnelId, mode });
}

export function useRuntimeViewer() {
  return { viewer, openRuntime };
}
