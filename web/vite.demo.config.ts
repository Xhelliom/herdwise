import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// The playable demo (src/demo/): the same app, its /api answered in the browser by MSW, published on
// GitHub Pages under /herdwise/demo/ (.github/workflows/pages.yml). Its own config and output, so the
// app's build (vite.config.ts → dist/) never sees it: no PWA, no bridge, no build stamp to compare.
//   bunx vite build -c vite.demo.config.ts   → dist-demo/
const version = (JSON.parse(readFileSync(resolve(import.meta.dirname, "package.json"), "utf8")) as { version: string }).version;

const demoEntry: Plugin = {
  name: "herdwise-demo",
  transformIndexHtml: { order: "pre", handler: (html) => html.replace("/src/main.tsx", "/src/demo/main.tsx") },
  generateBundle() {
    // MSW's worker, served beside the page so it can answer every request the page makes.
    this.emitFile({ type: "asset", fileName: "mockServiceWorker.js", source: readFileSync(resolve(import.meta.dirname, "node_modules/msw/lib/mockServiceWorker.js")) });
  },
};

export default defineConfig({
  base: "/herdwise/demo/",
  define: { __BUILD_INFO__: JSON.stringify({ version, sha: "demo", time: "1970-01-01T00:00:00.000Z", id: `${version}+demo` }) },
  plugins: [react(), tailwindcss(), demoEntry],
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "src"),
      // No PWA in the demo: MSW's worker owns the scope.
      "virtual:pwa-register": resolve(import.meta.dirname, "src/test/pwa-register-stub.ts"),
    },
  },
  build: { outDir: "dist-demo", emptyOutDir: true, chunkSizeWarningLimit: 900 },
});
