// Runs synchronously in <head> so the first paint already uses the right
// theme (no white flash in dark mode). Mirrors useTheme.js.
(function () {
  var mode = "system";
  try {
    mode = localStorage.getItem("cf_tunnel_xui.theme") || "system";
  } catch (_) {}
  var dark = mode === "dark" ||
    (mode !== "light" && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
})();
