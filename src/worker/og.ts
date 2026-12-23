import type { HubSummary, Variant } from "./types.ts";

function esc(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function fmtUsdCompact(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "$0.00";
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(2)}K`;
  if (n < 0.0001) return "<$0.0001";
  return `$${n.toFixed(n < 0.01 ? 4 : 2)}`;
}

export function renderFaviconSvg(variant: Variant): string {
  if (variant === "vault") {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="18" fill="#f5f6f0"/><circle cx="32" cy="32" r="24" fill="#00c853"/><circle cx="32" cy="32" r="18" fill="none" stroke="#e8faee" stroke-width="2.5" stroke-dasharray="4 3"/><circle cx="32" cy="32" r="11" fill="#0e1412"/><rect x="29.5" y="25" width="5" height="14" rx="2" fill="#f5b700"/><rect x="25" y="29.5" width="14" height="5" rx="2" fill="#f5b700"/></svg>`;
  }
  if (variant === "arena") {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#07080c"/><polygon points="32,6 55,19 55,45 32,58 9,45 9,19" fill="#0c0e13" stroke="#d6ff3f" stroke-width="4"/><polygon points="32,16 46,24 46,40 32,48 18,40 18,24" fill="none" stroke="#ff3d8a" stroke-width="3"/><rect x="27" y="27" width="10" height="10" fill="#d6ff3f"/></svg>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#0b1118"/><circle cx="32" cy="32" r="21" fill="none" stroke="#1f2f42" stroke-width="5"/><path d="M18 28a15 15 0 0 1 25-8" fill="none" stroke="#c7f284" stroke-width="5" stroke-linecap="round"/><polygon points="45,14 49,25 38,24" fill="#c7f284"/><path d="M46 36a15 15 0 0 1-25 8" fill="none" stroke="#22d3ee" stroke-width="5" stroke-linecap="round"/><polygon points="19,50 15,39 26,40" fill="#22d3ee"/><circle cx="32" cy="32" r="4.5" fill="#c7f284"/></svg>`;
}

export function renderOgSvg(params: {
  variant: Variant;
  hub: HubSummary;
  configsLive: number;
  configsIndexed: number;
  poolsIndexed: number;
  activePools: number;
  programShort: string;
}): string {
  const { variant, hub, configsLive, configsIndexed, poolsIndexed, activePools, programShort } = params;
  const lockedLabel = hub.available ? "~" + fmtUsdCompact(hub.totalLockedUsd) : "—";
  const locksCount = hub.available ? String(hub.totalLocks) : "—";
  const houseCount = hub.available && hub.uptake ? String(hub.uptake.houseLocks) : "—";
  const cfgLabel = `${configsLive}/${configsIndexed}`;
  const poolsLabel = `${poolsIndexed.toLocaleString("en-US")}`;

  if (variant === "vault") {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="#f5f6f0"/>
  <rect x="44" y="44" width="1112" height="542" rx="32" fill="#ffffff" stroke="#e4e7dc" stroke-width="2"/>
  <circle cx="1060" cy="120" r="180" fill="#00c853" opacity="0.09"/>
  <circle cx="180" cy="540" r="160" fill="#f5b700" opacity="0.10"/>
  <rect x="92" y="92" width="180" height="44" rx="22" fill="#e8faee" stroke="#00c853" stroke-width="1.5"/>
  <circle cx="118" cy="114" r="6" fill="#00c853"/>
  <text x="134" y="121" font-family="Plus Jakarta Sans, Inter, sans-serif" font-size="18" font-weight="800" fill="#0e1412">vault.lping.fun</text>
  <text x="92" y="218" font-family="Plus Jakarta Sans, Inter, sans-serif" font-size="68" font-weight="800" fill="#0e1412" letter-spacing="-2">Save while you swap.</text>
  <text x="92" y="280" font-family="IBM Plex Mono, monospace" font-size="30" font-weight="700" fill="#00a846">0.45% IN + 0.45% OUT LOCKED FOREVER</text>
  <rect x="92" y="340" width="320" height="140" rx="20" fill="#f5f6f0" stroke="#e4e7dc" stroke-width="2"/>
  <text x="120" y="388" font-family="IBM Plex Mono, monospace" font-size="15" font-weight="600" fill="#526059">RECORDED VALUE</text>
  <text x="120" y="446" font-family="IBM Plex Mono, monospace" font-size="48" font-weight="700" fill="#0e1412">${esc(lockedLabel)}</text>
  <rect x="436" y="340" width="320" height="140" rx="20" fill="#f5f6f0" stroke="#e4e7dc" stroke-width="2"/>
  <text x="464" y="388" font-family="IBM Plex Mono, monospace" font-size="15" font-weight="600" fill="#526059">12Nq ORCA VAULTS</text>
  <text x="464" y="446" font-family="IBM Plex Mono, monospace" font-size="48" font-weight="700" fill="#0e1412">${esc(cfgLabel)}</text>
  <rect x="780" y="340" width="328" height="140" rx="20" fill="#0e1412"/>
  <text x="808" y="388" font-family="IBM Plex Mono, monospace" font-size="15" font-weight="600" fill="#a0b0a8">LOCKS · HOUSE LOCKS</text>
  <text x="808" y="446" font-family="IBM Plex Mono, monospace" font-size="44" font-weight="700" fill="#00e676">${esc(locksCount)} · ${esc(houseCount)}</text>
  <text x="92" y="538" font-family="IBM Plex Mono, monospace" font-size="16" fill="#526059">IN/OUT · 10% rake forever · ${esc(poolsLabel)} pools as of Dec 20 (${esc(String(activePools))} active) · prog ${esc(programShort)} · tx v1 (0x81)</text>
  <rect x="752" y="92" width="110" height="40" rx="20" fill="#e8faee" stroke="#00c853" stroke-width="1.5"/>
  <text x="807" y="118" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="14" font-weight="700" fill="#00a846">IN/OUT</text>
  <rect x="874" y="92" width="116" height="40" rx="20" fill="#fff4eb" stroke="#ff6b35" stroke-width="1.5"/>
  <text x="932" y="118" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="14" font-weight="700" fill="#c94a1c">toroSOL</text>
  <rect x="1002" y="92" width="106" height="40" rx="20" fill="#0e1412"/>
  <text x="1055" y="118" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="14" font-weight="700" fill="#00e676">10% rake</text>
</svg>`;
  }

  if (variant === "arena") {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="#07080c"/>
  <rect x="32" y="32" width="1136" height="566" fill="#0c0e13" stroke="#1c222c" stroke-width="2"/>
  <rect x="32" y="32" width="1136" height="58" fill="#12161f" stroke="#1c222c" stroke-width="2"/>
  <rect x="64" y="54" width="14" height="14" fill="#d6ff3f"/>
  <text x="92" y="68" font-family="IBM Plex Mono, monospace" font-size="20" font-weight="700" fill="#d6ff3f">LPING.ARENA</text>
  <rect x="460" y="42" width="110" height="38" fill="#182012" stroke="#d6ff3f" stroke-width="1.5"/>
  <text x="515" y="67" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="13" font-weight="700" fill="#d6ff3f">IN/OUT</text>
  <rect x="582" y="42" width="120" height="38" fill="#231610" stroke="#ff6b35" stroke-width="1.5"/>
  <text x="642" y="67" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="13" font-weight="700" fill="#ff8f66">toroSOL</text>
  <rect x="714" y="42" width="126" height="38" fill="#22101a" stroke="#ff3d8a" stroke-width="1.5"/>
  <text x="777" y="67" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="13" font-weight="700" fill="#ff3d8a">10% rake</text>
  <text x="860" y="68" font-family="IBM Plex Mono, monospace" font-size="16" font-weight="600" fill="#79f6ff">TX V1 · 0x81 · 4096 B</text>
  <text x="64" y="196" font-family="Syne, Inter, sans-serif" font-size="76" font-weight="800" fill="#ffffff" letter-spacing="-2">SWAP &amp; LOCK</text>
  <text x="64" y="254" font-family="IBM Plex Mono, monospace" font-size="28" font-weight="700" fill="#d6ff3f">0.45% IN  //  0.45% OUT  //  10% RAKE → VAULT</text>
  <rect x="64" y="316" width="260" height="168" fill="#07080c" stroke="#1c222c" stroke-width="2"/>
  <rect x="64" y="316" width="260" height="4" fill="#d6ff3f"/>
  <text x="88" y="366" font-family="IBM Plex Mono, monospace" font-size="14" fill="#7c8798">12Nq CONFIGS</text>
  <text x="88" y="428" font-family="IBM Plex Mono, monospace" font-size="44" font-weight="700" fill="#ffffff">${esc(cfgLabel)}</text>
  <text x="88" y="460" font-family="IBM Plex Mono, monospace" font-size="13" fill="#d6ff3f">SNAPSHOT · DEC 20</text>
  <rect x="340" y="316" width="260" height="168" fill="#07080c" stroke="#1c222c" stroke-width="2"/>
  <rect x="340" y="316" width="260" height="4" fill="#79f6ff"/>
  <text x="364" y="366" font-family="IBM Plex Mono, monospace" font-size="14" fill="#7c8798">POOLS INDEXED</text>
  <text x="364" y="428" font-family="IBM Plex Mono, monospace" font-size="44" font-weight="700" fill="#79f6ff">${esc(poolsLabel)}</text>
  <text x="364" y="460" font-family="IBM Plex Mono, monospace" font-size="13" fill="#9fb0c4">${esc(String(activePools))} ACTIVE</text>
  <rect x="616" y="316" width="260" height="168" fill="#07080c" stroke="#1c222c" stroke-width="2"/>
  <rect x="616" y="316" width="260" height="4" fill="#ff3d8a"/>
  <text x="640" y="366" font-family="IBM Plex Mono, monospace" font-size="14" fill="#7c8798">RECORDED VALUE</text>
  <text x="640" y="428" font-family="IBM Plex Mono, monospace" font-size="44" font-weight="700" fill="#ffffff">${esc(lockedLabel)}</text>
  <text x="640" y="460" font-family="IBM Plex Mono, monospace" font-size="13" fill="#ff3d8a">${esc(locksCount)} CONFIRMED</text>
  <rect x="892" y="316" width="244" height="168" fill="#07080c" stroke="#1c222c" stroke-width="2"/>
  <rect x="892" y="316" width="244" height="4" fill="#ffb84d"/>
  <text x="916" y="366" font-family="IBM Plex Mono, monospace" font-size="14" fill="#7c8798">HOUSE LOCKS</text>
  <text x="916" y="428" font-family="IBM Plex Mono, monospace" font-size="44" font-weight="700" fill="#ffb84d">${esc(houseCount)}</text>
  <text x="916" y="460" font-family="IBM Plex Mono, monospace" font-size="13" fill="#9fb0c4">WALLETS</text>
  <text x="64" y="550" font-family="IBM Plex Mono, monospace" font-size="16" fill="#7c8798">PROG ${esc(programShort)}  |  AUTH 12Nqk2jy…WNm2  |  RAKE 331nEBz4…6Mth  |  arena.lping.fun</text>
</svg>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <radialGradient id="g" cx="80%" cy="15%" r="60%">
      <stop offset="0%" stop-color="#c7f284" stop-opacity="0.22"/>
      <stop offset="60%" stop-color="#22d3ee" stop-opacity="0.08"/>
      <stop offset="100%" stop-color="#0b1118" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1200" height="630" fill="#0b1118"/>
  <rect width="1200" height="630" fill="url(#g)"/>
  <rect x="48" y="48" width="1104" height="534" rx="28" fill="#131b26" stroke="#223042" stroke-width="2"/>
  <rect x="92" y="96" width="210" height="44" rx="22" fill="#1a2636" stroke="#2f435c" stroke-width="1.5"/>
  <circle cx="118" cy="118" r="6" fill="#c7f284"/>
  <text x="136" y="125" font-family="Inter, sans-serif" font-size="18" font-weight="700" fill="#eef4fa">jup.lping.fun</text>
  <rect x="748" y="96" width="110" height="40" rx="20" fill="#172419" stroke="#c7f284" stroke-width="1.5"/>
  <text x="803" y="122" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="14" font-weight="700" fill="#c7f284">IN/OUT</text>
  <rect x="870" y="96" width="116" height="40" rx="20" fill="#281a14" stroke="#ff6b35" stroke-width="1.5"/>
  <text x="928" y="122" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="14" font-weight="700" fill="#ff8f66">toroSOL</text>
  <rect x="998" y="96" width="110" height="40" rx="20" fill="#112430" stroke="#22d3ee" stroke-width="1.5"/>
  <text x="1053" y="122" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="14" font-weight="700" fill="#22d3ee">10% rake</text>
  <text x="92" y="226" font-family="Inter, sans-serif" font-size="68" font-weight="800" fill="#eef4fa" letter-spacing="-2">Swap &amp; Lock Forever.</text>
  <text x="92" y="286" font-family="IBM Plex Mono, monospace" font-size="28" font-weight="600" fill="#c7f284">0.45% IN  +  0.45% OUT  ·  Orca 12Nq Tiers</text>
  <rect x="92" y="346" width="320" height="132" rx="18" fill="#0b1118" stroke="#223042" stroke-width="2"/>
  <text x="120" y="392" font-family="IBM Plex Mono, monospace" font-size="14" fill="#8ea0b5">RECORDED VALUE</text>
  <text x="120" y="446" font-family="IBM Plex Mono, monospace" font-size="44" font-weight="700" fill="#c7f284">${esc(lockedLabel)}</text>
  <rect x="436" y="346" width="320" height="132" rx="18" fill="#0b1118" stroke="#223042" stroke-width="2"/>
  <text x="464" y="392" font-family="IBM Plex Mono, monospace" font-size="14" fill="#8ea0b5">12Nq · 2026-12-20</text>
  <text x="464" y="446" font-family="IBM Plex Mono, monospace" font-size="44" font-weight="700" fill="#22d3ee">${esc(cfgLabel)}</text>
  <rect x="780" y="346" width="328" height="132" rx="18" fill="#0b1118" stroke="#223042" stroke-width="2"/>
  <text x="808" y="392" font-family="IBM Plex Mono, monospace" font-size="14" fill="#8ea0b5">RECORDED LOCKS</text>
  <text x="808" y="446" font-family="IBM Plex Mono, monospace" font-size="44" font-weight="700" fill="#eef4fa">${esc(locksCount)}</text>
  <text x="92" y="534" font-family="IBM Plex Mono, monospace" font-size="17" fill="#8ea0b5">10% savings rake → vault (locked forever) · ${esc(poolsLabel)} pools · lp-zap ${esc(programShort)} · TransactionV1 (0x81)</text>
</svg>`;
}
