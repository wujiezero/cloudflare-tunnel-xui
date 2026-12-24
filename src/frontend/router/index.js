import { createRouter, createWebHistory } from "vue-router";

const routes = [
  { path: "/", redirect: "/dashboard" },
  {
    path: "/dashboard",
    name: "dashboard",
    meta: { title: "首页" },
    component: () => import("../views/DashboardView.vue")
  },
  {
    path: "/tunnels",
    name: "tunnels",
    meta: { title: "Tunnels" },
    component: () => import("../views/TunnelListView.vue")
  },
  {
    // Creating now happens in an in-context modal on the tunnel list.
    // Keep the legacy path working by redirecting to the list with ?create=1.
    path: "/tunnels/create",
    redirect: { path: "/tunnels", query: { create: "1" } }
  },
  {
    // Editing now happens in an in-context drawer on the tunnel list.
    // Keep the legacy path working by redirecting to the list with ?edit=<id>.
    path: "/tunnels/:id/edit",
    redirect: (to) => ({ path: "/tunnels", query: { edit: to.params.id } })
  },
  {
    path: "/settings",
    name: "settings",
    meta: { title: "配置" },
    component: () => import("../views/SettingsView.vue")
  },
  {
    path: "/about",
    name: "about",
    meta: { title: "运行说明" },
    component: () => import("../views/AboutView.vue")
  },
  { path: "/:pathMatch(.*)*", redirect: "/dashboard" }
];

function normalizeLegacyHashRoute() {
  if (!window.location.hash.startsWith("#/")) {
    return;
  }

  const legacyPath = window.location.hash.slice(1);
  window.history.replaceState(null, "", `${legacyPath}${window.location.search}`);
}

normalizeLegacyHashRoute();

const router = createRouter({
  history: createWebHistory(),
  routes,
  // The document is the scroll container: restore position on back/forward,
  // otherwise start each page at the top (query-only changes keep position).
  scrollBehavior(to, from, savedPosition) {
    if (savedPosition) return savedPosition;
    if (to.hash) return { el: to.hash, top: 72 }; // clear of the phone's top bar
    if (to.path === from.path) return false;
    return { top: 0 };
  }
});

router.afterEach((to) => {
  document.title = to.meta?.title ? `${to.meta.title} · Tunnel XUI` : "Cloudflare Tunnel XUI";
});

export default router;
