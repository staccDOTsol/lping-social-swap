/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_VARIANT?: "jup" | "vault" | "arena";
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
