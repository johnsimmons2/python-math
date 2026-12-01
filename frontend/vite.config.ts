import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const backend = process.env.NUMLAB_BACKEND ?? "http://127.0.0.1:8765";

export default defineConfig({
  plugins: [react()],
  server: {
    port: Number(process.env.NUMLAB_FRONTEND_PORT ?? 5173),
    strictPort: true,
    proxy: {
      "/api": backend,
      "/ws": { target: backend.replace(/^http/, "ws"), ws: true },
    },
  },
});
