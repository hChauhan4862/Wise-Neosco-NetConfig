import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  // Relative paths so the same build works on GitHub Pages (/repo/) and inside Tauri.
  base: "./",
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1430,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1431 } : undefined,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: { outDir: "dist", emptyOutDir: true, target: "es2022", chunkSizeWarningLimit: 2000 },
  // Simulated switches answer in real time (the login waits for silence), so allow 30 s per test.
  test: { environment: "node", include: ["src/**/*.test.ts"], testTimeout: 30_000 },
});
