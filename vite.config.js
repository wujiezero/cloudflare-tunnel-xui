import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

export default defineConfig({
  plugins: [vue()],
  define: {
    __APP_VERSION__: JSON.stringify(version)
  },
  resolve: {
    dedupe: ["vue"]
  },
  server: {
    proxy: {
      "/api": {
        target: process.env.PANEL_URL || "http://localhost:8866",
        changeOrigin: false
      }
    }
  },
  build: {
    outDir: "dist"
  }
});
