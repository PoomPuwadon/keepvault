import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  build: { target: "es2022", sourcemap: false },
  // exifr's ESM build trips Vite's dev pre-bundler; serve it as-is in dev.
  optimizeDeps: { exclude: ["exifr"] },
  server: {
    // `npm run dev` + `wrangler dev` (port 8787): proxy the API so it's same-origin.
    proxy: { "/api": "http://127.0.0.1:8787" },
  },
});
