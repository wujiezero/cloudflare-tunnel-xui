import { onBeforeUnmount, watch } from "vue";
import { useCloudflared } from "./useCloudflared.js";
import { useTunnels } from "./useTunnels.js";
import { useUpgrade } from "./useUpgrade.js";

// What Cloudflare reports (healthy/degraded, connection counts) only changes
// when the list is loaded again.
const TUNNEL_REFRESH_MS = 60000;

/**
 * Keeps connectors and tunnels up to date while `active` is true, and rests
 * while the page is hidden.
 * @param {import("vue").Ref<boolean>} active
 */
export function useLiveUpdates(active) {
  const { refreshStatus, startPolling, stopPolling } = useCloudflared();
  const { state: tunnelsState, loadTunnels } = useTunnels();
  const { checkRelease } = useUpgrade();
  let tunnelTimer = null;

  function onVisibilityChange() {
    if (document.hidden) {
      stopPolling();
      return;
    }
    // Coming back to the tab (or unlocking the phone): catch up right away.
    refreshStatus();
    startPolling();
    if (Date.now() - tunnelsState.lastLoadedAt > TUNNEL_REFRESH_MS / 2) {
      loadTunnels({ silent: true });
    }
  }

  function start() {
    refreshStatus();
    loadTunnels();
    checkRelease(); // cheap: the server only asks Cloudflare every few hours
    startPolling();
    tunnelTimer = setInterval(() => {
      if (!document.hidden) loadTunnels({ silent: true });
    }, TUNNEL_REFRESH_MS);
    document.addEventListener("visibilitychange", onVisibilityChange);
  }

  function stop() {
    stopPolling();
    clearInterval(tunnelTimer);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  }

  watch(active, (isActive) => (isActive ? start() : stop()), { immediate: true });
  onBeforeUnmount(stop);
}
