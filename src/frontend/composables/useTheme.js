import { reactive } from "vue";

const STORAGE_KEY = "cf_tunnel_xui.theme";
const THEME_COLORS = { light: "#f2f4f8", dark: "#0a0d12" };
const MODES = ["system", "light", "dark"];

const state = reactive({
  // "system" follows prefers-color-scheme live; "light"/"dark" are explicit.
  mode: "system",
  darkMode: false
});

let systemQuery = null;
let initialized = false;

function readSavedMode() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return MODES.includes(saved) ? saved : "system";
  } catch (_) {
    return "system";
  }
}

function applyTheme() {
  const dark = state.mode === "dark" || (state.mode === "system" && Boolean(systemQuery?.matches));
  state.darkMode = dark;
  const root = document.documentElement;
  root.setAttribute("data-theme", dark ? "dark" : "light");

  // Keep the iOS status bar / Safari toolbar tint in sync with the app
  // theme, not only with the OS theme the <meta media> tags assume.
  document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
    meta.setAttribute("content", THEME_COLORS[dark ? "dark" : "light"]);
  });
}

function init() {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  systemQuery = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  const onSystemChange = () => { if (state.mode === "system") applyTheme(); };
  if (systemQuery?.addEventListener) systemQuery.addEventListener("change", onSystemChange);
  else systemQuery?.addListener?.(onSystemChange);
  state.mode = readSavedMode();
  applyTheme();
}

export function useTheme() {
  init();

  function setThemeMode(mode) {
    state.mode = MODES.includes(mode) ? mode : "system";
    try { localStorage.setItem(STORAGE_KEY, state.mode); } catch (_) {}
    applyTheme();
  }

  function cycleThemeMode() {
    setThemeMode(MODES[(MODES.indexOf(state.mode) + 1) % MODES.length]);
  }

  return { state, setThemeMode, cycleThemeMode, initTheme: init };
}
