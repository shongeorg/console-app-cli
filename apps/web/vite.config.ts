import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

const target = "http://127.0.0.1:8080";
const proxy = {
  target,
  changeOrigin: true,
};

export default defineConfig({
  plugins: [vue()],
  server: {
    port: 5173,
    proxy: {
      "/api": proxy,
      "/health": proxy,
      "/ready": proxy,
      "/services": proxy,
      "/metrics": proxy,
    },
  },
  preview: {
    port: 4173,
  },
});
