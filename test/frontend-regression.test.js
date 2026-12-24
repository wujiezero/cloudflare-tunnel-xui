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
  const list = read("src/frontend/views/TunnelListView.vue");
  const row = read("src/frontend/components/tunnels/TunnelRow.vue");

  assert.match(list, /:pending="cfState\.pending\[t\.id\]"/);
  assert.match(row, /:loading="Boolean\(pending\)"/);
  assert.match(row, /is-action-running/);
  assert.match(row, /tunnel-action-sweep/);
  assert.match(row, /prefers-reduced-motion:\s*reduce/);
});

test("stop actions require explicit confirmation before execution", () => {
  const actions = read("src/frontend/composables/useConnectorActions.js");
  const tunnels = read("src/frontend/composables/useTunnels.js");
  const body = (name) => actions.slice(actions.indexOf(`function ${name}(`)).split("\n}\n")[0];

  for (const [name, title, request] of [
    ["stopTunnel", "确认停止 Tunnel", 'request(tunnelId, "stop")'],
    ["stopTunnels", "确认批量停止", 'batchAction("stop"'],
    ["deleteTunnels", "批量删除 Tunnel", 'batchAction("delete"']
  ]) {
    const source = body(name);
    assert.ok(source.includes(title), `${name} should ask first`);
    assert.ok(source.indexOf("confirmAction(") < source.indexOf(request), `${name} should ask before it acts`);
    assert.match(source, /if \(!?confirmed\)/);
  }
  assert.match(tunnels, /tunnelIds:\s*ids/);

  // Every page goes through these functions instead of calling the API itself.
  const offenders = listFrontendFiles()
    .map((file) => path.relative(root, file))
    .filter((file) => !file.endsWith("useConnectorActions.js") && /\/stop[`"']|batchAction\(/.test(read(file)))
    .filter((file) => !file.endsWith("useTunnels.js"));
  assert.deepEqual(offenders, []);
});

test("log and metrics dialog keeps its footer visible while the content scrolls", () => {
  const runtimeViewer = read("src/frontend/components/monitoring/RuntimeViewer.vue");
  const globalCss = read("src/frontend/styles/global.css");

  assert.match(runtimeViewer, /class="[^"]*runtime-dialog/);
  assert.match(globalCss, /\.runtime-dialog\.el-dialog\s*\{[^}]*display:\s*flex/s);
  assert.match(globalCss, /\.runtime-dialog \.el-dialog__body\s*\{[^}]*overflow:\s*auto/s);
  assert.match(globalCss, /\.runtime-dialog \.el-dialog__footer\s*\{[^}]*flex:\s*0 0 auto/s);
});

test("logs and metrics offer manual and timed refresh", () => {
  const refresh = read("src/frontend/composables/useAutoRefresh.js");
  const control = read("src/frontend/components/common/RefreshControl.vue");

  assert.match(refresh, /value:\s*0,\s*label:\s*"手动"/);
  for (const interval of [1000, 3000, 5000, 10000, 30000, 60000]) {
    assert.match(refresh, new RegExp(`value:\\s*${interval}\\b`));
  }
  assert.match(refresh, /onBeforeUnmount|onScopeDispose/); // no timer outlives its panel
  assert.match(control, /REFRESH_INTERVALS/);
  for (const panel of ["ConnectorLogs", "ConnectorMetrics"]) {
    const source = read(`src/frontend/components/monitoring/${panel}.vue`);
    assert.match(source, /useAutoRefresh\(/);
    assert.match(source, /<RefreshControl v-model="interval"/);
  }
});

test("log viewer follows new lines until the user scrolls up", () => {
  const viewer = read("src/frontend/components/monitoring/ConnectorLogs.vue");
  const manager = read("src/cloudflared-manager.js");

  assert.match(viewer, /@scroll\.passive="onScroll"/);
  assert.match(viewer, /if \(following\.value\) scrollToEnd\(\)/);
  assert.match(viewer, /:aria-pressed="following"/);
  assert.match(manager, /maxLines\s*=\s*1000/);
  assert.match(manager, /maxBytes\s*=\s*512\s*\*\s*1024/);
});

test("live updates start with the sign-in itself, not with an event of the login form", () => {
  // The form is gone by the time login() returns, and Vue drops what a removed
  // component emits: the status stood still until the page was reloaded.
  assert.match(read("src/frontend/App.vue"), /useLiveUpdates\(authenticated\)/);
  assert.doesNotMatch(read("src/frontend/views/LoginView.vue"), /defineEmits|emit\(/);
  assert.match(read("src/frontend/composables/useLiveUpdates.js"), /watch\(active,/);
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
  const row = read("src/frontend/components/tunnels/MappingRow.vue");
  const login = read("src/frontend/views/LoginView.vue");
  const fields = row.match(/<input\s[^>]*class="bare-input mono"[\s\S]*?\/>/g);

  assert.equal(fields.length, 3); // hostname, service, path
  for (const field of fields) {
    assert.match(field, /autocapitalize="off"/);
    assert.match(field, /autocorrect="off"/);
  }
  assert.match(login, /autocomplete="username"/);
  assert.match(login, /autocomplete="current-password"/);
});

test("api helper keeps the CSRF header when callers pass extra headers", () => {
  const apiSource = read("src/frontend/composables/useApi.js");

  assert.match(apiSource, /headers: extraHeaders, \.\.\.fetchOptions/);
  assert.doesNotMatch(apiSource, /credentials: "same-origin",\s*\.\.\.options/);
});

test("every component a template uses is registered or imported", () => {
  const { compileScript, parse } = require("@vue/compiler-sfc");
  const elementPlus = read("src/frontend/elementPlus.js");
  const kebab = (name) => name.replace(/\B[A-Z]/g, (letter) => `-${letter}`).toLowerCase();
  const registered = new Set(
    [.../const components = \[([^\]]*)\]/.exec(elementPlus)[1].matchAll(/El\w+/g)].map(([name]) => kebab(name))
  );
  const imported = [...elementPlus.matchAll(/components\/([\w-]+)\/style\/css/g)].map((match) => `el-${match[1]}`);

  assert.ok(registered.size > 0);
  assert.deepEqual([...registered].filter((name) => !imported.includes(name)), [], "components without their styles");

  const missing = [];
  for (const file of listFrontendFiles().filter((name) => name.endsWith(".vue"))) {
    const { descriptor, errors } = parse(fs.readFileSync(file, "utf8"), { filename: file });
    assert.deepEqual(errors, []);
    const { content } = compileScript(descriptor, { id: "test", inlineTemplate: true });
    for (const [, name] of content.matchAll(/_resolveComponent\("([^"]+)"\)/g)) {
      if (!registered.has(name) && !["router-link", "router-view"].includes(name)) {
        missing.push(`${path.relative(root, file)}: ${name}`);
      }
    }
    // Icons are no longer registered by name, so `:icon="Name"` only works with an import.
    for (const [, name] of content.matchAll(/_resolveDynamicComponent\("([^"]+)"\)/g)) {
      missing.push(`${path.relative(root, file)}: ${name}`);
    }
  }
  assert.deepEqual(missing, []);
});
