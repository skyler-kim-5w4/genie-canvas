import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const ORCHESTRATOR_PORT = process.env.ORCHESTRATOR_PORT ?? "8787";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // localhost-only: the dev server is NOT exposed on the LAN.
    // (To allow same-Wi-Fi devices again, set host: true.)
    host: "localhost",
    proxy: {
      "/api": {
        target: `http://localhost:${ORCHESTRATOR_PORT}`,
        changeOrigin: true,
      },
      "/health": {
        target: `http://localhost:${ORCHESTRATOR_PORT}`,
        changeOrigin: true,
      },
    },
  },
});
