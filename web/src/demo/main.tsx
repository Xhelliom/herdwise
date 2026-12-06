import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { setupWorker } from "msw/browser";

import { demoHandlers } from "./handlers";
import "../index.css";

// The demo's entry (vite.demo.config.ts swaps it in for src/main.tsx): no PWA, no bridge — MSW's
// service worker answers every /api request in the page, and nothing else leaves the browser.
const root = document.getElementById("root");
if (!root) throw new Error("missing #root");

void setupWorker(...demoHandlers())
  .start({ serviceWorker: { url: `${import.meta.env.BASE_URL}mockServiceWorker.js` }, onUnhandledRequest: "bypass", quiet: true })
  // Imported only now: the router runs its loaders the moment its module loads (router.tsx).
  .then(() => import("./app"))
  .then(({ DemoApp }) =>
    createRoot(root).render(
      <StrictMode>
        <DemoApp />
      </StrictMode>,
    ),
  );
