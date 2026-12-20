import { StrictMode, type ComponentType } from "react";
import { createRoot } from "react-dom/client";

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("Missing #root mount element");
}
const root = createRoot(rootEl);

function mount(App: ComponentType, title: string, variant: "jup" | "vault" | "arena") {
  document.title = title;
  const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (icon) icon.href = "/favicon.svg";
  const apple = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
  if (apple) apple.href = "/favicon.svg";
  const ogImg = document.querySelector<HTMLMetaElement>('meta[property="og:image"]');
  if (ogImg) ogImg.content = `https://${variant}.lping.fun/og/${variant}.svg`;
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

// Compile-time branch on VITE_VARIANT so Rollup tree-shakes unused variant JS + CSS completely.
if (import.meta.env.VITE_VARIANT === "vault") {
  void import("./ui/vault/VaultApp.tsx").then((m) =>
    mount(m.default, "vault.lping.fun — 1-Tap Savings Swap", "vault"),
  );
} else if (import.meta.env.VITE_VARIANT === "arena") {
  void import("./ui/arena/ArenaApp.tsx").then((m) =>
    mount(m.default, "LPING Arena — Swap & Lock on Orca", "arena"),
  );
} else {
  void import("./ui/jup/JupApp.tsx").then((m) =>
    mount(m.default, "lping.jup — Swap & Lock Forever on Orca", "jup"),
  );
}
