const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

function listFrontendFiles(dir = path.join(root, "src/frontend")) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return listFrontendFiles(fullPath);
    }
    if (!/\.(js|vue)$/.test(entry.name)) {
      return [];
    }
    return fullPath;
  });
}

test("frontend uses imported Element Plus feedback APIs", () => {
  const offenders = listFrontendFiles()
    .filter((file) => read(path.relative(root, file)).includes("window.ElementPlus"))
    .map((file) => path.relative(root, file));

  assert.deepEqual(offenders, []);
});

test("app authentication visibility is derived from shared auth state", () => {
  const app = read("src/frontend/App.vue");

  assert.match(app, /computed/);
  assert.match(app, /authState\.authenticated/);
  assert.doesNotMatch(app, /const\s+authenticated\s*=\s*ref\(/);
});

test("login view uses the shared auth composable", () => {
  const login = read("src/frontend/views/LoginView.vue");

  assert.match(login, /useAuth/);
  assert.match(login, /login\(\)/);
  assert.doesNotMatch(login, /const\s+authState\s*=\s*reactive\(/);
});

test("Docker image installs dependencies from the lockfile", () => {
  const dockerfile = read("Dockerfile");

  assert.match(dockerfile, /COPY\s+package\.json\s+package-lock\.json\s+\.\//);
  assert.match(dockerfile, /npm\s+ci\s+--omit=dev/);
});

test("dead global loading overlay is gone and the layout scrolls the document", () => {
  const layout = read("src/frontend/components/layout/AppLayout.vue");

  assert.ok(!fs.existsSync(path.join(root, "src/frontend/components/common/GlobalLoading.vue")));
  assert.doesNotMatch(layout, /GlobalLoading/);
  assert.match(layout, /class="content-area content-texture"/);
});

test("dashboard uses skeleton loading instead of a full loading mask", () => {
  const dashboard = read("src/frontend/views/DashboardView.vue");

  assert.doesNotMatch(dashboard, /v-loading="dashboardLoading"/);
  assert.match(dashboard, /dashboard-skeleton/);
  assert.match(dashboard, /skeleton-card/);
});

test("dashboard page uses one spacing system for cards and sections", () => {
  const dashboard = read("src/frontend/views/DashboardView.vue");

  assert.match(dashboard, /--dashboard-gap:\s*20px/);
  assert.match(dashboard, /--dashboard-card-gap:\s*14px/);
  assert.match(dashboard, /\.dashboard-page\s*\{[^}]*gap:\s*var\(--dashboard-gap\)/s);
  assert.match(dashboard, /\.status-grid\s*\{[^}]*margin:\s*0/s);
  assert.match(dashboard, /\.tunnel-overview\s*\{[^}]*gap:\s*var\(--dashboard-card-gap\)/s);
  assert.doesNotMatch(dashboard, /<el-divider\s*\/>/);
});

test("authenticated shell lets the document scroll (iOS toolbar collapse, tap-to-top)", () => {
  const layout = read("src/frontend/components/layout/AppLayout.vue");
  const globalCss = read("src/frontend/styles/global.css");
  const sidebar = read("src/frontend/components/layout/AppSidebar.vue");

  assert.doesNotMatch(globalCss, /html,\s*body,\s*#app\s*\{[^}]*overflow:\s*hidden/s);
  assert.doesNotMatch(layout, /\.content-area\s*\{[^}]*overflow-y:\s*auto/s);
  assert.match(sidebar, /\.sidebar\s*\{[^}]*position:\s*sticky/s);
  assert.match(layout, /var\(--safe-bottom\)/);
});

test("tunnel list uses skeleton loading instead of a full page loading mask", () => {
  const tunnelList = read("src/frontend/views/TunnelListView.vue");

  assert.doesNotMatch(tunnelList, /class="tunnels-page"\s+v-loading=/);
  assert.match(tunnelList, /v-if="showSkeleton"/);
  assert.match(tunnelList, /skeleton-tunnel-card/);
});

test("tunnel start and stop actions expose pending motion state", () => {
  const tunnelList = read("src/frontend/views/TunnelListView.vue");

  assert.match(tunnelList, /actionState\s*=\s*ref/);
  assert.match(tunnelList, /handleTunnelAction\(t\)/);
  assert.match(tunnelList, /is-action-running/);
  assert.match(tunnelList, /tunnel-action-sweep/);
  assert.match(tunnelList, /prefers-reduced-motion:\s*reduce/);
});

test("stop actions require explicit confirmation before execution", () => {
  const tunnelList = read("src/frontend/views/TunnelListView.vue");
  const runtimeViewer = read("src/frontend/components/monitoring/RuntimeViewer.vue");
  const dashboard = read("src/frontend/views/DashboardView.vue");
  const tunnels = read("src/frontend/composables/useTunnels.js");

  assert.match(tunnelList, /ElMessageBox/);
  assert.match(tunnelList, /confirmAction/);
  assert.match(tunnelList, /确认停止 Tunnel/);
  assert.match(tunnelList, /确认批量停止/);
  assert.match(runtimeViewer, /ElMessageBox/);
  assert.match(runtimeViewer, /确认停止 Tunnel/);
  assert.match(dashboard, /确认停止 Tunnel/);
  assert.match(tunnels, /tunnelIds:\s*ids/);
});

test("runtime dialog footer uses a non-overlapping flex layout", () => {
  const runtimeViewer = read("src/frontend/components/monitoring/RuntimeViewer.vue");
  const globalCss = read("src/frontend/styles/global.css");

  assert.match(runtimeViewer, /runtime-dialog-footer/);
  assert.match(runtimeViewer, /runtime-close-button/);
  assert.match(runtimeViewer, /white-space:\s*nowrap/);
  assert.match(globalCss, /\.runtime-dialog \.el-dialog__footer\s*\{[^}]*display:\s*flex/s);
});

test("runtime metrics viewer exposes manual and timed refresh intervals", () => {
  const runtimeViewer = read("src/frontend/components/monitoring/RuntimeViewer.vue");

  assert.match(runtimeViewer, /METRICS_REFRESH_OPTIONS/);
  assert.match(runtimeViewer, /value:\s*0,\s*label:\s*"手动"/);
  for (const interval of [1000, 3000, 5000, 10000, 30000, 60000]) {
    assert.match(runtimeViewer, new RegExp(`value:\\s*${interval}`));
  }
  assert.match(runtimeViewer, /metricsRefreshTimer/);
  assert.match(runtimeViewer, /startMetricsRefreshTimer/);
  assert.match(runtimeViewer, /clearMetricsRefreshTimer/);
  assert.match(runtimeViewer, /runtime-refresh-select/);
});

test("runtime log viewer supports timed refresh and pausable auto scroll", () => {
  const runtimeViewer = read("src/frontend/components/monitoring/RuntimeViewer.vue");
  const cloudflared = read("src/cloudflared-manager.js");
  const formatters = read("src/frontend/utils/formatters.js");

  assert.match(runtimeViewer, /LOG_REFRESH_OPTIONS/);
  assert.match(runtimeViewer, /value:\s*0,\s*label:\s*"手动"/);
  for (const interval of [1000, 3000, 5000, 10000, 30000, 60000]) {
    assert.match(runtimeViewer, new RegExp(`value:\\s*${interval}`));
  }
  assert.match(runtimeViewer, /logRefreshTimer/);
  assert.match(runtimeViewer, /logAutoScroll/);
  assert.match(runtimeViewer, /scrollLogToBottom/);
  assert.match(runtimeViewer, /runtime-log-autoscroll/);
  assert.match(cloudflared, /maxLines\s*=\s*1000/);
  assert.match(cloudflared, /maxBytes\s*=\s*512\s*\*\s*1024/);
  assert.match(formatters, /mergeLineSnapshots\(prev,\s*next,\s*maxLines\s*=\s*1000\)/);
  assert.doesNotMatch(formatters, /return\s+next\.slice\(overlapStart\)/);
});

test("metrics parser supports current and legacy cloudflared metric names", () => {
  const formatters = read("src/frontend/utils/formatters.js");
  const chart = read("src/frontend/components/monitoring/MetricsChart.vue");

  assert.match(formatters, /cloudflared_tunnel_active_connections/);
  assert.match(formatters, /cloudflared_tunnel_requests/);
  assert.match(formatters, /cloudflared_tunnel_request_errors/);
  assert.match(formatters, /cloudflared_tunnel_total_bytes/);
  assert.match(formatters, /cloudflared_tunnel_received_bytes/);
  assert.match(formatters, /process_start_time_seconds/);
  assert.doesNotMatch(formatters, /activeConnections:\s*metrics\.activeConnections\s*\|\|/);
  assert.match(chart, /parseMetricNumber/);
  assert.match(chart, /KB:\s*1024/);
});

test("initial dashboard hydration does not trigger the global content overlay", () => {
  const app = read("src/frontend/App.vue");

  assert.doesNotMatch(app, /useGlobalLoading/);
  assert.doesNotMatch(app, /withGlobalLoading/);
});

test("authenticated hydration does not force dashboard navigation", () => {
  const app = read("src/frontend/App.vue");

  assert.doesNotMatch(app, /router\.push\(["']\/dashboard["']\)/);
});

test("app root renders above the fixed body visual overlay", () => {
  const globalCss = read("src/frontend/styles/global.css");

  assert.match(globalCss, /#app\s*\{[^}]*position:\s*relative[^}]*z-index:\s*1/s);
});

test("runtime viewer dark scrollbar styles do not collapse onto the theme root", () => {
  const runtimeViewer = read("src/frontend/components/monitoring/RuntimeViewer.vue");

  assert.doesNotMatch(runtimeViewer, /:global\(\[data-theme="dark"\]\)\s+\.runtime-textarea-wrapper::/);
});

test("frontend entry does not rely on top-level await", () => {
  const main = read("src/frontend/main.js");

  assert.match(main, /async function bootstrap\(\)/);
  assert.doesNotMatch(main, /(^|\n)await\s+import\(/);
  assert.match(main, /function renderFatalError/);
});

test("vite entry html does not ship debug scaffolding", () => {
  const entry = read("index.html");

  assert.doesNotMatch(entry, /debug-panel/);
  assert.doesNotMatch(entry, /window\.__dbg/);
});

test("vite entry uses CSP-safe boot status script", () => {
  const entry = read("index.html");
  const bootScript = read("public/boot-status.js");

  assert.doesNotMatch(entry, /<script>\s*window\.setTimeout/);
  assert.match(entry, /<script\s+src="\/boot-status\.js"\s+defer><\/script>/);
  assert.match(bootScript, /document\.getElementById\("boot-status"\)/);
});

test("login feature list does not use emoji icons", () => {
  const login = read("src/frontend/views/LoginView.vue");

  assert.doesNotMatch(login, /🔒|🚀|📊/);
  // Feature list uses Element Plus icon components, not emoji or ad-hoc marks.
  assert.match(login, /class="login-features"/);
  assert.match(login, /<el-icon>/);
});

test("router supports direct tunnels paths and legacy hash URLs", () => {
  const router = read("src/frontend/router/index.js");

  assert.match(router, /createWebHistory/);
  assert.doesNotMatch(router, /createWebHashHistory/);
  assert.match(router, /normalizeLegacyHashRoute\(\)/);
});

test("global design system exposes shared motion and surface primitives", () => {
  const globalCss = read("src/frontend/styles/global.css");

  assert.match(globalCss, /--motion-fast:\s*150ms/);
  assert.match(globalCss, /--motion-normal:\s*220ms/);
  assert.match(globalCss, /--surface-radius:\s*var\(--radius-lg\)/);
  assert.match(globalCss, /\.page-shell\s*\{/);
  assert.match(globalCss, /\.surface-card\s*\{/);
  assert.match(globalCss, /\.interactive-surface\s*\{/);
  assert.match(globalCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
});

test("authenticated shell switches to top bar + tab bar on phones", () => {
  const layout = read("src/frontend/components/layout/AppLayout.vue");
  const tabbar = read("src/frontend/components/layout/AppTabbar.vue");

  assert.match(layout, /class="app-shell"/);
  assert.match(layout, /<AppSidebar v-if="!viewport\.isMobile"/);
  assert.match(layout, /<AppTopbar v-if="viewport\.isMobile"/);
  assert.match(layout, /<AppTabbar v-if="viewport\.isMobile"/);
  // Page entrance is a CSS keyframe, not a rAF-driven Vue <transition>.
  assert.doesNotMatch(layout, /<transition\s/);
  assert.match(read("src/frontend/styles/global.css"), /\.page-shell\s*\{[^}]*animation:\s*page-enter/s);
  assert.match(tabbar, /var\(--safe-bottom\)/);
  assert.match(tabbar, /keyboardOpen/);
});

test("sidebar uses text-safe controls and active motion indicator", () => {
  const sidebar = read("src/frontend/components/layout/AppSidebar.vue");

  assert.doesNotMatch(sidebar, /☀️|🌙|🔧|🚀|⚙️/);
  assert.match(sidebar, /class="nav-indicator"/);
  assert.match(sidebar, /THEME_OPTIONS/);
  assert.match(sidebar, /class="logout-btn"/);
});

test("main pages use shared page and surface classes", () => {
  const pageFiles = [
    "src/frontend/views/DashboardView.vue",
    "src/frontend/views/TunnelListView.vue",
    "src/frontend/views/SettingsView.vue",
    "src/frontend/views/AboutView.vue"
  ];

  for (const file of pageFiles) {
    const source = read(file);
    assert.match(source, /page-shell/, `${file} should use shared page-shell spacing`);
    assert.match(source, /surface-card/, `${file} should use shared surface-card styling`);
  }
});

test("tunnel editing happens in an in-context drawer instead of a separate page", () => {
  const drawer = read("src/frontend/components/tunnels/TunnelEditorDrawer.vue");
  const list = read("src/frontend/views/TunnelListView.vue");
  const router = read("src/frontend/router/index.js");
  const globalCss = read("src/frontend/styles/global.css");

  // The editor is a drawer surface, not a routed full page.
  assert.match(drawer, /<el-drawer/);
  assert.match(drawer, /surface-card/);
  assert.match(drawer, /before-close/);
  assert.match(globalCss, /\.panel-drawer\.el-drawer\s*\{/s);

  // The list opens the drawer locally rather than navigating away.
  assert.match(list, /TunnelEditorDrawer/);
  assert.match(list, /v-model="showEditor"/);
  assert.doesNotMatch(list, /router\.push\(`\/tunnels\/\$\{[^}]*\}\/edit`\)/);

  // The legacy edit path stays usable as a redirect into the drawer.
  assert.doesNotMatch(router, /TunnelEditorView/);
  assert.match(router, /path:\s*"\/tunnels\/:id\/edit"/);
  assert.match(router, /redirect:/);
});

test("dashboard tunnel loading handles missing Cloudflare credentials", () => {
  const server = read("src/server.js");
  const tunnels = read("src/frontend/composables/useTunnels.js");

  assert.match(server, /hasCloudflareCredentials/);
  assert.match(server, /configured:\s*false/);
  assert.match(server, /请先在设置里填写 Cloudflare Account ID 和 API Token/);
  assert.match(tunnels, /catch\s*\(error\)/);
  assert.match(tunnels, /state\.configured\s*=\s*payload\.configured\s*!==\s*false/);
});

test("Cloudflare credential test can fall back to real API capability checks", () => {
  const cloudflare = read("src/cloudflare-service.js");

  assert.match(cloudflare, /无法执行 Token 自检，将按实际接口能力判断/);
  assert.match(cloudflare, /verifyResult\s*=\s*\{\s*status:\s*"unknown"\s*\}/);
  assert.match(cloudflare, /verifyResult\.status\s*===\s*"unknown"/);
});

test("Docker build context excludes local secrets and runtime state", () => {
  const dockerignore = read(".dockerignore");

  assert.match(dockerignore, /^config\.json$/m);
  assert.match(dockerignore, /^\.cloudflared$/m);
});

test("iOS: viewport, safe areas, PWA metadata and no zoom-on-focus", () => {
  const entry = read("index.html");
  const globalCss = read("src/frontend/styles/global.css");

  assert.match(entry, /viewport-fit=cover/);
  assert.match(entry, /apple-mobile-web-app-capable/);
  assert.match(entry, /rel="apple-touch-icon"/);
  assert.match(entry, /rel="manifest"/);
  assert.match(entry, /<script src="\/theme-init\.js"><\/script>/);
  assert.ok(fs.existsSync(path.join(root, "public/icons/apple-touch-icon.png")));
  assert.match(globalCss, /env\(safe-area-inset-bottom/);
  assert.match(globalCss, /@media \(pointer: coarse\)\s*\{[^}]*input,[^}]*font-size:\s*16px/s);
  assert.match(globalCss, /-webkit-text-size-adjust:\s*100%/);
});

test("hover-only effects are guarded so they do not stick after a tap", () => {
  const globalCss = read("src/frontend/styles/global.css");

  assert.match(globalCss, /@media \(hover: hover\)\s*\{\s*\.interactive-surface:hover/);
  assert.doesNotMatch(globalCss, /^\.interactive-surface:hover/m);
});

test("text fields for hostnames and services disable iOS auto-capitalisation", () => {
  const drawer = read("src/frontend/components/tunnels/TunnelEditorDrawer.vue");
  const login = read("src/frontend/views/LoginView.vue");

  assert.match(drawer, /placeholder="sub\.example\.com"[\s\S]*?autocapitalize="off"/);
  assert.match(login, /autocomplete="username"/);
  assert.match(login, /autocomplete="current-password"/);
});

test("api helper keeps the CSRF header when callers pass extra headers", () => {
  const apiSource = read("src/frontend/composables/useApi.js");

  assert.match(apiSource, /headers: extraHeaders, \.\.\.fetchOptions/);
  assert.doesNotMatch(apiSource, /credentials: "same-origin",\s*\.\.\.options/);
});
