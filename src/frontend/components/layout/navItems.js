import { Connection, HomeFilled, InfoFilled, Monitor, Moon, Setting, Sunny } from "@element-plus/icons-vue";

// Shared by the desktop sidebar and the mobile tab bar.
export const NAV_ITEMS = [
  { key: "dashboard", label: "首页", shortLabel: "首页", to: "/dashboard", icon: HomeFilled },
  { key: "tunnels", label: "Tunnels", shortLabel: "Tunnels", to: "/tunnels", icon: Connection },
  { key: "settings", label: "Cloudflare 配置", shortLabel: "配置", to: "/settings", icon: Setting },
  { key: "about", label: "运行说明", shortLabel: "说明", to: "/about", icon: InfoFilled }
];

export function isNavActive(route, to) {
  if (to === "/dashboard") return route.path === "/" || route.path.startsWith("/dashboard");
  return route.path.startsWith(to);
}

export const THEME_OPTIONS = [
  { value: "system", label: "自动", icon: Monitor },
  { value: "light", label: "浅色", icon: Sunny },
  { value: "dark", label: "深色", icon: Moon }
];
