import ogSpecMd from "../../OG_SPEC.md";
import composingMd from "../../COMPOSING.md";
import {
  LP_ZAP_PROGRAM_ID,
  ORCA_FEE_AUTHORITY_12NQ,
  ORCA_WHIRLPOOL_PROGRAM_ID,
  RAKE_RECIPIENT_331N,
} from "../core/codec.ts";
import {
  FLAGSHIP_WSOL_USDC,
  RAKE_VAULT_PDA,
  STATIC_ALT_ADDRESS,
} from "../core/swap-lock-v2.ts";
import { VERIFIED_12NQ_TIERS } from "../core/tokens.ts";
import {
  HOLOSOL_CLAIM_URL,
  HOLOSOL_CREDITS_EST,
  HOLOSOL_RIDEALONG_LAMPORTS,
  HOLOSOL_RPC_URL,
  HOLOSOL_TREASURY,
} from "./solana.ts";
import type { Variant } from "./types.ts";

export const AGENTIC_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, accept, mcp-session-id, x-holosol-session",
};

export function siteOrigin(variant: Variant): string {
  return `https://${variant}.lping.fun`;
}

export function buildDiscoveryLinkHeader(variant: Variant): string {
  const o = siteOrigin(variant);
  return [
    `<${o}/.well-known/api-catalog>; rel="api-catalog"`,
    `<${o}/.well-known/agent-card.json>; rel="https://a2a-protocol.org/rel/agent-card"`,
    `<${o}/.well-known/mcp.json>; rel="https://modelcontextprotocol.io/rel/server"`,
    `<${o}/.well-known/x402.json>; rel="payment"`,
    `<${o}/openapi.json>; rel="service-desc"`,
    `<${o}/llms.txt>; rel="describedby"`,
  ].join(", ");
}

export function renderLlmsTxt(variant: Variant, full = false): string {
  const o = siteOrigin(variant);
  const tiersBlock = VERIFIED_12NQ_TIERS.map(
    (t) => `- \`${t.id}\`: ${t.label} | config \`${t.config}\` | feeTier \`${t.feeTier}\` | idx ${t.feeTierIndex} | ts ${t.tickSpacing} | base ${t.baseFeeBps} bps | poolCountHint ${t.poolCountHint}`,
  ).join("\n");

  const core = `# lping.fun (${variant}) — Swap & Lock Forever on Orca

> Atomic Solana swap-and-lock frontend + Worker API powered by upgraded \`lp-zap\` (\`${LP_ZAP_PROGRAM_ID}\`, SBPFv3), \`12Nq\` Orca Whirlpool dynamic fee tiers (382 of 384 configs as of 2026-12-20, 1,832 pools), real wallet-owned permanently-locked Orca Token-2022 position NFTs, persistent \`["rake_vault"]\` 10% savings rake for \`331n\`, pooled Holosol x402 v2 RPC funding, and multimodal \`TransactionV1 (0x81)\` / \`TransactionV0 (0x80)+ALT\`.

## Canonical Network
- Active variant: ${o}
- Siblings: https://jup.lping.fun | https://vault.lping.fun | https://arena.lping.fun
- Ecosystem: https://lping.fun | https://holosol.xyz | https://torosol.fun

## Verified On-Chain Addresses
- \`lp-zap\` Program (Tags 0/1/2/3/4 + SPL Token Metadata Interface): \`${LP_ZAP_PROGRAM_ID}\`
- Orca Whirlpools Program: \`${ORCA_WHIRLPOOL_PROGRAM_ID}\`
- Orca Fee Authority (\`12Nq\`): \`${ORCA_FEE_AUTHORITY_12NQ}\`
- Permanent Rake Recipient (\`331n\`): \`${RAKE_RECIPIENT_331N}\`
- \`["rake_vault"]\` PDA (10% rake, no withdraw/close/transfer ever): \`${RAKE_VAULT_PDA}\`
- Shared Mainnet Static ALT (58 addrs): \`${STATIC_ALT_ADDRESS}\`
- Flagship WSOL/USDC Whirlpool: \`${FLAGSHIP_WSOL_USDC.whirlpool}\`
- Holosol x402 Solana Treasury: \`${HOLOSOL_TREASURY}\`

## Live API Routes
- \`GET ${o}/health\` — service status & verified constants
- \`GET ${o}/api/state\` — live Jupiter v3 prices, 12Nq stats/tiers, shared \`SavingsHub\` totals/leaderboard/recentLocks, aggregate \`rpcPool\` stats (zero secret token leaks)
- \`GET ${o}/api/quote?inputMint=...&outputMint=...&amount=...&inBps=45&outBps=45&slippageBps=50&tierId=...\` — live Jupiter v1 quote + Orca lock math & tick ranges
- \`POST ${o}/api/build-tx\` — builds Tag 3 \`swap_and_lock_v2\` only if the requested locks are ready (otherwise HTTP 409 with protocol-only shared setup status and no swap), returns strict primary \`0x81\` \`v1WireBase64\`, \`v0WireBase64\`+ALT, \`txs[]\`, \`v0Txs[]\`, disclosure incl. Holosol ridealong (\`100000\` lamports = \`0.0001 SOL\` on locking swaps, \`0\` on \`0/0\`)
- \`POST ${o}/api/record-lock\` — verifies confirmed mainnet Tag 1/3 tx (\`meta.err === null\`, non-zero lock, closed wSOL ATA safe via \`OrcaCommon(V2)\`) and stores receipt in shared \`SavingsHub\`
- \`POST ${o}/api/holosol-claim\` — proxies \`${HOLOSOL_CLAIM_URL}\` (\`{"chain":"solana","txSig":"..."}\`), validates \`https://holosol.xyz/s/<token>\` origin, pools deduped credits inside shared \`SavingsHub\` (zero secret leakage in response)
- \`POST ${o}/api/rpc\` — Origin-allowlisted, rate-limited Solana JSON-RPC proxy (incl. \`simulateTransaction\` & \`sendTransaction\`, routed through funded Holosol pool -> \`X-Holosol-Trial: 1\` -> public RPC failover)
- \`GET ${o}/og/${variant}.svg\` & \`GET ${o}/favicon.svg\` — dynamic SVG OG card (anti-spoof) & variant brand icon

## Docs & Agentic Discovery
- \`${o}/OG_SPEC.md\` — dynamic SVG OG card spec
- \`${o}/COMPOSING.md\` — composing swap-lock instructions & wallet broadcasting
- \`${o}/.well-known/x402.json\` (alias \`/.well-known/x402\`) — x402 v2 payment & pooled RPC manifest
- \`${o}/.well-known/agent-card.json\` (alias \`/.well-known/agent.json\`) — A2A Agent Card
- \`${o}/.well-known/mcp.json\` & \`${o}/.well-known/mcp/server-card.json\` — MCP Server Card
- \`${o}/.well-known/api-catalog\` — RFC 9727 linkset+json catalog
- \`${o}/openapi.json\` — OpenAPI 3.1 schema
- \`POST ${o}/mcp\` (GET for metadata) — MCP Streamable HTTP JSON-RPC tools (\`lping_state\`, \`lping_quote\`, \`lping_build_tx\`, \`lping_record_lock\`, \`lping_holosol_claim\`)
`;

  if (!full) return core;

  return `${core}
## Verified 12Nq Permissionless AdaptiveFeeTiers
${tiersBlock}

## Instruction Tags on \`${LP_ZAP_PROGRAM_ID}\`
- Tag \`0\`: \`compose\` (backward-compatible multi-step composer)
- Tag \`1\`: \`swap_and_lock\` (legacy dual-sided lock; 10% rake transferred locked to \`331n\`)
- Tag \`2\`: \`init_vault_pos\` (44 B, 30 accts; idempotently initializes pool/TAs + permanently-locked \`["rake_vault"]\` bucket)
- Tag \`3\`: \`swap_and_lock_v2\` (default; real wallet-owned Orca T22 NFTs w/ \`with_token_metadata=true\`, \`FLAG_USE_SHARED_VAULT=0\`, \`FLAG_REUSE_IN_USER_POS=0x04\`, \`FLAG_REUSE_OUT_USER_POS=0x10\`, \`FLAG_SKIP_POS_METADATA=0x80\` ONLY for dual brand-new cold-wallet opens under 64 CPIs; emits \`lp_zap:v2:legs=<bitmask>\`)
- Tag \`4\`: \`collect_rake_fees\` (1 B \`[4]\`, 20 accts; permissionless strictly from \`["rake_vault"]\` -> \`331n\` canonical ATAs)
- SPL Token Metadata Interface: \`Initialize\` (4-acct or 6-acct PDA \`["metadata", mint]\`), \`UpdateField\`, \`RemoveKey\`, \`UpdateAuthority\`, \`Emit\`

## Pooled Holosol x402 v2 Ridealong
- Every non-\`0/0\` swap appends a 1-CPI \`SystemProgram::transfer(user -> ${HOLOSOL_TREASURY}, ${HOLOSOL_RIDEALONG_LAMPORTS})\` (~${HOLOSOL_CREDITS_EST} RPC credits).
- Claimed via \`POST ${o}/api/holosol-claim\` -> \`${HOLOSOL_CLAIM_URL}\` into the canonical shared \`SavingsHub\` SQLite Durable Object.
- Raw \`/s/<token>\` URLs are never exposed publicly. Read-only fallback uses \`X-Holosol-Trial: 1\` on \`${HOLOSOL_RPC_URL}\` before public RPC failover.
`;
}

export function buildX402Manifest(variant: Variant) {
  const o = siteOrigin(variant);
  return {
    x402Version: 2,
    service: `lping-${variant}`,
    url: o,
    description: "Atomic swap-and-lock on Orca 12Nq pools with pooled Holosol x402 v2 RPC ridealong.",
    programId: LP_ZAP_PROGRAM_ID,
    rakeRecipient: RAKE_RECIPIENT_331N,
    rakeSharePct: 10,
    holosol: {
      rpcUrl: HOLOSOL_RPC_URL,
      claimUrl: HOLOSOL_CLAIM_URL,
      proxyClaimEndpoint: `${o}/api/holosol-claim`,
      treasury: HOLOSOL_TREASURY,
      ridealongLamports: HOLOSOL_RIDEALONG_LAMPORTS.toString(),
      approxCredits: HOLOSOL_CREDITS_EST,
      pooled: true,
      chargedOnZeroLock: false,
      trialHeader: "X-Holosol-Trial: 1",
    },
    accepts: [
      {
        scheme: "ridealong",
        network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
        asset: "So11111111111111111111111111111111111111112",
        payTo: HOLOSOL_TREASURY,
        amount: HOLOSOL_RIDEALONG_LAMPORTS.toString(),
        description: "0.0001 SOL ridealong funding the shared platform Holosol RPC pool (~60 credits).",
      },
    ],
    endpoints: {
      free: [`${o}/health`, `${o}/api/state`, `${o}/api/quote`, `${o}/og/${variant}.svg`, `${o}/favicon.svg`],
      build: `${o}/api/build-tx`,
      record: `${o}/api/record-lock`,
      claim: `${o}/api/holosol-claim`,
      rpc: `${o}/api/rpc`,
      mcp: `${o}/mcp`,
    },
  };
}

export function buildAgentCard(variant: Variant) {
  const o = siteOrigin(variant);
  return {
    name: `lping-${variant}`,
    description: "Solana atomic swap-and-lock service (0.45% IN + 0.45% OUT forever on Orca 12Nq Whirlpools, 10% of locks to the rake vault, pooled Holosol x402 v2 RPC).",
    url: o,
    version: "1.0.0",
    provider: { organization: "lping.fun", url: "https://lping.fun" },
    documentationUrl: `${o}/llms.txt`,
    capabilities: { streaming: false, pushNotifications: false, stateTransitionHistory: true },
    defaultInputModes: ["application/json", "text/plain"],
    defaultOutputModes: ["application/json"],
    skills: [
      {
        id: "lping_state",
        name: "Get Live State & Leaderboard",
        description: "Fetch live Jupiter prices, verified 12Nq fee tiers, shared recorded receipts and house activity (wallets do not establish distinct users), and aggregate RPC pool stats.",
        tags: ["solana", "orca", "prices", "leaderboard"],
      },
      {
        id: "lping_quote",
        name: "Quote Swap & Lock",
        description: "Quote Jupiter v1 swap with dual-sided IN/OUT forever-lock math, single-sided tick ranges, rent, and tx byte estimate.",
        tags: ["solana", "jupiter", "orca", "quote"],
      },
      {
        id: "lping_build_tx",
        name: "Build Multimodal Swap-Lock Transaction",
        description: "Build unsigned atomic TransactionV1 (0x81) primary + TransactionV0 (0x80)+ALT fallback (Tag 3 swap_and_lock_v2). Missing pool or rake returns protocol-only shared setup status without a swap.",
        tags: ["solana", "transaction-v1", "transaction-v0", "alt", "swap"],
      },
      {
        id: "lping_record_lock",
        name: "Verify & Record On-Chain Lock",
        description: "Verify confirmed mainnet Tag 1/3 tx (non-zero lock) and record receipt in canonical shared SavingsHub.",
        tags: ["solana", "verification", "receipt"],
      },
      {
        id: "lping_holosol_claim",
        name: "Claim Holosol Ridealong Credits",
        description: "Proxy Holosol x402 claim and deposit claimed session credits into the shared platform RPC pool without leaking secrets.",
        tags: ["x402", "holosol", "rpc"],
      },
    ],
  };
}

export const MCP_TOOLS = [
  {
    name: "lping_state",
    description: "Get live Jupiter v3 prices, 12Nq Orca tier snapshot (2026-12-20), shared recorded receipts and house activity (wallets do not establish distinct users), and aggregate Holosol RPC pool stats.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "lping_quote",
    description: "Get a live Jupiter v1 swap-and-lock quote with dual-sided lock splits (0..255 bps) and Orca tick ranges.",
    inputSchema: {
      type: "object",
      required: ["inputMint", "outputMint", "amount"],
      properties: {
        inputMint: { type: "string", description: "Input SPL/T22 mint pubkey" },
        outputMint: { type: "string", description: "Output SPL/T22 mint pubkey" },
        amount: { type: "string", description: "Gross input amount in atomic units" },
        inBps: { type: "integer", minimum: 0, maximum: 255, default: 45 },
        outBps: { type: "integer", minimum: 0, maximum: 255, default: 45 },
        slippageBps: { type: "integer", minimum: 1, maximum: 5000, default: 50 },
        tierId: { type: "string" },
      },
    },
  },
  {
    name: "lping_build_tx",
    description: "Build unsigned Tag 3 swap_and_lock_v2 when ready, or protocol-only setup status without a swap. Ready builds include strict primary 0x81 v1WireBase64, v0WireBase64+ALT, txs[], v0Txs[], and truthful disclosure.",
    inputSchema: {
      type: "object",
      required: ["user", "inputMint", "outputMint", "amount"],
      properties: {
        user: { type: "string", description: "User fee-payer wallet pubkey" },
        inputMint: { type: "string" },
        outputMint: { type: "string" },
        amount: { type: "string" },
        inBps: { type: "integer", minimum: 0, maximum: 255, default: 45 },
        outBps: { type: "integer", minimum: 0, maximum: 255, default: 45 },
        slippageBps: { type: "integer", minimum: 1, maximum: 5000, default: 50 },
        tierId: { type: "string" },
        txFormat: { type: "string", enum: ["auto", "v1", "v0"], default: "v1" },
        ephemeral: { type: "object" },
      },
    },
  },
  {
    name: "lping_record_lock",
    description: "Verify a confirmed mainnet lp-zap Tag 1 or Tag 3 lock tx signature and persist it in canonical shared SavingsHub.",
    inputSchema: {
      type: "object",
      required: ["sig"],
      properties: {
        sig: { type: "string", description: "Base58 confirmed Solana transaction signature" },
        variant: { type: "string", enum: ["jup", "vault", "arena"] },
        tierId: { type: "string" },
      },
    },
  },
  {
    name: "lping_holosol_claim",
    description: "Claim a paid Holosol x402 Solana tx signature into the shared platform RPC pool (zero secret token returned).",
    inputSchema: {
      type: "object",
      required: ["txSig"],
      properties: {
        txSig: { type: "string", description: "Base58 Solana transaction signature paying Holosol treasury" },
      },
    },
  },
] as const;

export function buildMcpManifest(variant: Variant) {
  const o = siteOrigin(variant);
  return {
    name: `lping-${variant}`,
    version: "1.0.0",
    description: "MCP server for lping.fun swap-and-lock quoting, multimodal TxV1/TxV0 building, receipt verification, and Holosol RPC pool claiming.",
    endpoint: `${o}/mcp`,
    transport: "streamable-http",
    protocolVersion: "2025-03-26",
    tools: MCP_TOOLS,
  };
}

export function buildApiCatalog(variant: Variant) {
  const o = siteOrigin(variant);
  return {
    linkset: [
      {
        anchor: o,
        "service-desc": [{ href: `${o}/openapi.json`, type: "application/openapi+json" }],
        "service-doc": [{ href: `${o}/llms.txt`, type: "text/plain" }],
        describedby: [
          { href: `${o}/llms-full.txt`, type: "text/plain" },
          { href: `${o}/OG_SPEC.md`, type: "text/markdown" },
          { href: `${o}/COMPOSING.md`, type: "text/markdown" },
        ],
        payment: [{ href: `${o}/.well-known/x402.json`, type: "application/json" }],
        "https://a2a-protocol.org/rel/agent-card": [{ href: `${o}/.well-known/agent-card.json`, type: "application/json" }],
        "https://modelcontextprotocol.io/rel/server": [{ href: `${o}/.well-known/mcp.json`, type: "application/json" }],
      },
    ],
  };
}

export function buildOpenApi(variant: Variant) {
  const o = siteOrigin(variant);
  return {
    openapi: "3.1.0",
    info: {
      title: `lping.fun (${variant}) Swap-and-Lock API`,
      version: "1.0.0",
      description: `Atomic Orca 12Nq dual-sided forever-lock API powered by lp-zap (${LP_ZAP_PROGRAM_ID}), TransactionV1 (0x81) / TransactionV0 (0x80)+ALT, and pooled Holosol x402 v2 RPC.`,
    },
    servers: [{ url: o }],
    paths: {
      "/health": { get: { summary: "Service health & constants", responses: { "200": { description: "OK" } } } },
      "/api/state": { get: { summary: "Live prices, 12Nq stats/tiers, shared SavingsHub & aggregate rpcPool", responses: { "200": { description: "OK" } } } },
      "/api/quote": {
        get: {
          summary: "Live Jupiter v1 swap-and-lock quote",
          parameters: [
            { name: "inputMint", in: "query", required: true, schema: { type: "string" } },
            { name: "outputMint", in: "query", required: true, schema: { type: "string" } },
            { name: "amount", in: "query", required: true, schema: { type: "string" } },
            { name: "inBps", in: "query", schema: { type: "integer", minimum: 0, maximum: 255, default: 45 } },
            { name: "outBps", in: "query", schema: { type: "integer", minimum: 0, maximum: 255, default: 45 } },
            { name: "slippageBps", in: "query", schema: { type: "integer", minimum: 1, maximum: 5000, default: 50 } },
            { name: "tierId", in: "query", schema: { type: "string" } },
          ],
          responses: { "200": { description: "Quote payload" }, "400": { description: "Invalid input" } },
        },
      },
      "/api/build-tx": {
        post: {
          summary: "Build unsigned Tag 3 swap_and_lock_v2 or return protocol-only setup status",
          requestBody: { required: true, content: { "application/json": { schema: { type: "object" } } } },
          responses: { "200": { description: "One unsigned Tag 3 swap in v1 and v0 encodings" }, "400": { description: "Invalid parameters" }, "409": { description: "Missing protocol rake or tick moved, no user setup or swap" }, "503": { description: "Unable to verify the live pool or positions" } },
        },
      },
      "/api/record-lock": {
        post: {
          summary: "Verify confirmed mainnet Tag 1/3 lock tx and record in shared SavingsHub",
          requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["sig"], properties: { sig: { type: "string" }, variant: { type: "string" }, tierId: { type: "string" } } } } } },
          responses: { "200": { description: "Verified receipt stored or deduped" }, "400": { description: "Invalid or 0/0 tx" }, "404": { description: "Tx not confirmed" } },
        },
      },
      "/api/holosol-claim": {
        post: {
          summary: "Claim Holosol x402 txSig into the shared platform RPC pool (zero secrets returned)",
          requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["txSig"], properties: { txSig: { type: "string" } } } } } },
          responses: { "200": { description: "Claim result" }, "400": { description: "Invalid txSig" } },
        },
      },
      "/api/rpc": {
        post: {
          summary: "Origin-allowlisted rate-limited Solana JSON-RPC proxy (incl. simulateTransaction & sendTransaction)",
          responses: { "200": { description: "JSON-RPC response" }, "403": { description: "Origin or method forbidden" }, "429": { description: "Rate limit exceeded" } },
        },
      },
      "/mcp": {
        get: { summary: "MCP server metadata", responses: { "200": { description: "OK" } } },
        post: { summary: "MCP Streamable HTTP JSON-RPC endpoint", responses: { "200": { description: "JSON-RPC result" } } },
      },
      "/OG_SPEC.md": { get: { summary: "Dynamic SVG OG specification", responses: { "200": { description: "Markdown" } } } },
      "/COMPOSING.md": { get: { summary: "Instruction composition & broadcasting guide", responses: { "200": { description: "Markdown" } } } },
      "/llms.txt": { get: { summary: "LLM discovery summary", responses: { "200": { description: "Text" } } } },
      "/llms-full.txt": { get: { summary: "Full LLM discovery reference", responses: { "200": { description: "Text" } } } },
    },
  };
}

export function renderRobotsTxt(variant: Variant): string {
  const o = siteOrigin(variant);
  return `User-agent: *\nAllow: /\nSitemap: ${o}/sitemap.xml\n`;
}

export function renderSitemapXml(variant: Variant): string {
  const o = siteOrigin(variant);
  const paths = ["/", "/llms.txt", "/llms-full.txt", "/OG_SPEC.md", "/COMPOSING.md", "/openapi.json"];
  const urls = paths.map((p) => `  <url><loc>${o}${p}</loc></url>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export function getOgSpecMarkdown(): string {
  return ogSpecMd;
}

export function getComposingMarkdown(): string {
  return composingMd;
}
