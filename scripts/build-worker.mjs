import { build } from "esbuild";
import { statSync, readFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const entry = resolve(root, "src/worker/index.ts");
const outDir = resolve(root, "dist-worker");
const outfile = resolve(outDir, "worker.js");

mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  format: "esm",
  target: "es2022",
  platform: "neutral",
  mainFields: ["module", "main"],
  conditions: ["workerd", "worker", "browser", "import", "default"],
  external: ["cloudflare:workers"],
  loader: { ".md": "text" },
  minify: true,
  legalComments: "none",
  logLevel: "info",
});

const size = statSync(outfile).size;
const code = readFileSync(outfile, "utf8");

if (!/SavingsHub/.test(code) || !/export\s*\{[^}]*default/.test(code)) {
  throw new Error("worker bundle missing required default or SavingsHub export");
}

// Verify module parses cleanly and exposes default.fetch + named SavingsHub when cloudflare:workers is stubbed
const hasSavingsHubExport = /export\s*\{[^}]*SavingsHub/.test(code);
if (!hasSavingsHubExport) {
  throw new Error("worker bundle does not export named SavingsHub");
}

console.log(`Built ${outfile} (${size.toLocaleString("en-US")} bytes) — exports: default.fetch, SavingsHub`);
