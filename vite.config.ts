import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const variant = process.env.VITE_VARIANT || "jup";

export default defineConfig({
  plugins: [react()],
  define: {
    global: "globalThis",
    "import.meta.env.VITE_VARIANT": JSON.stringify(variant),
  },
  build: {
    outDir: `dist-${variant}`,
    emptyOutDir: true,
    target: "es2022",
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ["react", "react-dom"],
        },
      },
    },
  },
  server: {
    port: 5175,
    proxy: {
      "/api": "http://127.0.0.1:8788",
      "/og": "http://127.0.0.1:8788",
    },
  },
});
