import {
  LP_ZAP_PROGRAM_ID,
  ORCA_FEE_AUTHORITY_12NQ,
  ORCA_WHIRLPOOL_PROGRAM_ID,
  RAKE_RECIPIENT_331N,
  TOKEN_PROGRAM_ID,
  ataAddress,
  decodeBase58,
  orderWhirlpoolMints,
  shortAddr,
  singleSidedTickRange,
  sqrtPriceX64FromPrice,
  tickArrayPda,
  tickFromPriceBPerAAtomic,
  whirlpoolPda,
} from "../core/codec.ts";
import {
  DEFAULT_IN_LOCK_BPS,
  DEFAULT_OUT_LOCK_BPS,
  MAX_LOCK_BPS,
  calcLockSplit,
  computeSwapLockBreakdown,
  isValidPubkey,
  randomPlaceholderPubkey,
} from "../core/swap-lock.ts";
import {
  FLAGSHIP_WSOL_USDC,
  RAKE_VAULT_PDA,
  STATIC_ALT_ADDRESS,
  buildInitVaultPosInstruction,
  buildSwapAndLockV2Instruction,
  type VaultPosMeta,
} from "../core/swap-lock-v2.ts";
import {
  DEFAULT_TIER,
  POPULAR_TOKENS,
  VERIFIED_12NQ_TIERS,
  findToken,
  type OrcaTierConfig,
} from "../core/tokens.ts";
import { V0_MAX_TX_BYTES, compileUnsignedTransactionV0 } from "../core/txv0.ts";
import { V1_MAX_TX_BYTES, compileUnsignedTransactionV1 } from "../core/txv1.ts";
import {
  AGENTIC_HEADERS,
  MCP_TOOLS,
  buildAgentCard,
  buildApiCatalog,
  buildDiscoveryLinkHeader,
  buildMcpManifest,
  buildOpenApi,
  buildX402Manifest,
  getComposingMarkdown,
  getOgSpecMarkdown,
  renderLlmsTxt,
  renderRobotsTxt,
  renderSitemapXml,
} from "./agentic.ts";
import { SavingsHub } from "./hub.ts";
import { renderFaviconSvg, renderOgSvg } from "./og.ts";
import {
  ALLOWED_RPC_METHODS,
  DEFAULT_RPC_FALLBACKS,
  HOLOSOL_CLAIM_URL,
  HOLOSOL_CREDITS_EST,
  HOLOSOL_RIDEALONG_LAMPORTS,
  HOLOSOL_RPC_URL,
  HOLOSOL_TREASURY,
  HOLOSOL_TRIAL_METHODS,
  WSOL_MINT,
  decodeWhirlpoolAccount,
  ensureWsolWrapCoversGrossIn,
  extractRouteLabels,
  fetchAltAddresses,
  fetchJupiterQuote,
  fetchJupiterQuoteBestFit,
  fetchJupiterSwapInstructions,
  fetchLivePrices,
  fetchMultipleAccountsSafe,
  fetchWhirlpoolSnapshot,
  fetchWithTimeout,
  jupIxToRaw,
  makeHolosolRidealongIx,
  parseLegsMaskFromLogs,
  parseSwapAndLockIxData,
  resolveRakeAndUserPositions,
  resolveTokenProgramFromAccount,
  rpcProxyWithFailover,
  rpcRequest,
} from "./solana.ts";
import type { Env, HubSummary, LockReceipt, QuotePayload, Variant } from "./types.ts";

export { SavingsHub };

const COMPATIBILITY_DATE = "2026-12-20";
const CONFIGS_INDEXED = 384;
const CONFIGS_LIVE = 382;
const POOLS_INDEXED = 1_832;
const ACTIVE_POOLS = 207;
const MAX_RPC_BODY_BYTES = 128 * 1024;
const U64_MAX = (1n << 64n) - 1n;

const CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, x-holosol-session",
  "access-control-max-age": "86400",
};

function normalizeVariant(v: string | undefined): Variant {
  if (v === "vault" || v === "arena") return v;
  return "jup";
}

function getRpcUrls(env: Env): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const candidate of [env.RPC_URL, env.SOLANA_RPC_URL, ...DEFAULT_RPC_FALLBACKS]) {
    const trimmed = candidate?.trim();
    if (trimmed && trimmed.startsWith("https://") && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function jsonResp(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function errResp(error: string, status = 400): Response {
  return jsonResp({ ok: false, error }, status);
}

function logEvent(fields: Record<string, unknown>): void {
  console.log(JSON.stringify(fields));
}

function parseBps(raw: unknown, fallback: number, name: string): number {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const n = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (!Number.isInteger(n) || n < 0 || n > MAX_LOCK_BPS) {
    throw new Error(`${name} must be an integer between 0 and ${MAX_LOCK_BPS}`);
  }
  return n;
}

function parseSlippageBps(raw: unknown): number {
  if (raw === undefined || raw === null || raw === "") return 50;
  const n = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (!Number.isInteger(n) || n < 1 || n > 5_000) {
    throw new Error("slippageBps must be an integer between 1 and 5000");
  }
  return n;
}

function parsePositiveAtomic(raw: unknown): bigint {
  const s = String(raw ?? "").trim();
  if (!/^\d+$/.test(s)) throw new Error("amount must be a positive integer string in atomic units");
  const n = BigInt(s);
  if (n <= 0n || n > U64_MAX) throw new Error("amount out of u64 range");
  return n;
}

const ALLOWED_RPC_ORIGINS = new Set<string>([
  "https://jup.lping.fun",
  "https://vault.lping.fun",
  "https://arena.lping.fun",
  "https://wallet.lping.fun",
]);

function isAllowedRpcOrigin(origin: string | null): boolean {
  if (!origin) return true; // CLI/curl allowed under stricter IP rate cap; never emits ACAO:*
  if (ALLOWED_RPC_ORIGINS.has(origin)) return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return true;
  if (/^(chrome-extension|moz-extension):\/\/[a-z0-9-]+$/i.test(origin)) return true;
  return false;
}

const rpcRateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRpcRateLimit(ip: string, hasAllowedOrigin: boolean): boolean {
  const now = Date.now();
  const limit = hasAllowedOrigin ? 60 : 12;
  const bucket = rpcRateBuckets.get(ip);
  if (!bucket || now >= bucket.resetAt) {
    if (rpcRateBuckets.size > 4_000) rpcRateBuckets.clear();
    rpcRateBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}

function rpcCorsHeaders(origin: string | null): Record<string, string> {
  const base: Record<string, string> = {
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type, x-holosol-session",
    "access-control-max-age": "86400",
    vary: "Origin",
  };
  if (origin && isAllowedRpcOrigin(origin)) {
    base["access-control-allow-origin"] = origin;
  }
  return base;
}

function resolveTierStrict(tierId: unknown): OrcaTierConfig {
  if (tierId === undefined || tierId === null || tierId === "") return DEFAULT_TIER;
  if (typeof tierId !== "string") throw new Error("tierId must be a string");
  const id = tierId.trim();
  if (!id) return DEFAULT_TIER;
  const found = VERIFIED_12NQ_TIERS.find((t) => t.id === id);
  if (!found) throw new Error(`unknown or non-12Nq tierId: ${id}`);
  return found;
}

function resolveTier(tierId: unknown): OrcaTierConfig {
  const id = String(tierId ?? "").trim();
  if (!id) return DEFAULT_TIER;
  return VERIFIED_12NQ_TIERS.find((t) => t.id === id) ?? DEFAULT_TIER;
}

function atomicToUsd(amount: bigint, decimals: number, priceUsd: number | undefined): number {
  if (!priceUsd || !Number.isFinite(priceUsd) || priceUsd <= 0 || amount <= 0n) return 0;
  const value = (Number(amount) / Math.pow(10, decimals)) * priceUsd;
  return Math.round(value * 1_000_000) / 1_000_000;
}

function impliedPriceBPerAAtomic(swapIn: bigint, swapOut: bigint, inIsA: boolean): number {
  const aIn = Number(swapIn);
  const aOut = Number(swapOut);
  if (aIn <= 0 || aOut <= 0) return 1;
  return inIsA ? aOut / aIn : aIn / aOut;
}

function emptyHubSummary(): HubSummary {
  return {
    totalLockedUsd: 0,
    totalRakeUsd: 0,
    totalLocks: 0,
    uniqueSavers: 0,
    leaderboard: [],
    recentLocks: [],
  };
}

function getHubStub(env: Env): DurableObjectStub {
  const id = env.SAVINGS_HUB.idFromName("global");
  return env.SAVINGS_HUB.get(id);
}

async function fetchHubSummary(env: Env): Promise<HubSummary> {
  try {
    const stub = getHubStub(env);
    const res = await stub.fetch("https://hub.internal/summary");
    if (!res.ok) return emptyHubSummary();
    return (await res.json()) as HubSummary;
  } catch {
    return emptyHubSummary();
  }
}

function estimateTxBytes(inBps: number, outBps: number, poolExists: boolean, routeHops: number): number {
  // Grounded in live TransactionV1 (0x81) compiled swap_and_lock measurements:
  //   0/0 swap-only: ~998 B | 45/45 new pool + dual lock: ~2433 B
  let bytes = 740;
  if (inBps > 0 && outBps > 0) bytes += 1_160;
  else if (inBps > 0 || outBps > 0) bytes += 640;
  if (!poolExists && (inBps > 0 || outBps > 0)) bytes += 260;
  bytes += Math.max(1, routeHops) * 260;
  return Math.min(V1_MAX_TX_BYTES, bytes);
}

async function handleQuote(url: URL, env: Env): Promise<Response> {
  const inputMint = (url.searchParams.get("inputMint") ?? "").trim();
  const outputMint = (url.searchParams.get("outputMint") ?? "").trim();
  if (!isValidPubkey(inputMint) || !isValidPubkey(outputMint)) {
    return errResp("inputMint and outputMint must be valid Solana pubkeys", 400);
  }
  if (inputMint === outputMint) {
    return errResp("inputMint and outputMint must differ", 400);
  }

  let grossIn: bigint;
  let inBps: number;
  let outBps: number;
  let slippageBps: number;
  try {
    grossIn = parsePositiveAtomic(url.searchParams.get("amount"));
    inBps = parseBps(url.searchParams.get("inBps"), Number(env.DEFAULT_IN_BPS || DEFAULT_IN_LOCK_BPS), "inBps");
    outBps = parseBps(url.searchParams.get("outBps"), Number(env.DEFAULT_OUT_BPS || DEFAULT_OUT_LOCK_BPS), "outBps");
    slippageBps = parseSlippageBps(url.searchParams.get("slippageBps"));
  } catch (e) {
    return errResp(e instanceof Error ? e.message : "invalid parameters", 400);
  }

  const tier = resolveTier(url.searchParams.get("tierId"));
  const inLockSplit = calcLockSplit(grossIn, inBps);
  const swapIn = grossIn - inLockSplit.total;
  if (swapIn <= 0n) {
    return errResp("amount too small after IN lock", 400);
  }

  const { mintA, mintB, xIsA: inIsA } = orderWhirlpoolMints(inputMint, outputMint);
  const wpAddress = whirlpoolPda(tier.config, mintA, mintB, tier.feeTierIndex);
  const rpcUrls = getRpcUrls(env);

  const [jupQuote, wpSnap, priceData] = await Promise.all([
    fetchJupiterQuoteBestFit({ inputMint, outputMint, amount: swapIn, slippageBps }),
    fetchWhirlpoolSnapshot(rpcUrls, wpAddress),
    fetchLivePrices([inputMint, outputMint]),
  ]);

  const expectedSwapOut = BigInt(jupQuote.outAmount);
  const otherAmountThreshold = BigInt(jupQuote.otherAmountThreshold || jupQuote.outAmount);
  const impliedTick = tickFromPriceBPerAAtomic(impliedPriceBPerAAtomic(swapIn, expectedSwapOut, inIsA));
  const tickCurrent = wpSnap.exists && typeof wpSnap.tickCurrent === "number" ? wpSnap.tickCurrent : impliedTick;

  const inLegRange = inBps > 0 ? singleSidedTickRange(tickCurrent, tier.tickSpacing, inIsA) : null;
  const outLegRange = outBps > 0 ? singleSidedTickRange(tickCurrent, tier.tickSpacing, !inIsA) : null;

  // Check exact tick array existence in one RPC batch when pool already exists.
  const uniqueTickStarts = new Set<number>();
  if (inLegRange) {
    uniqueTickStarts.add(inLegRange.startLo);
    uniqueTickStarts.add(inLegRange.startHi);
  }
  if (outLegRange) {
    uniqueTickStarts.add(outLegRange.startLo);
    uniqueTickStarts.add(outLegRange.startHi);
  }

  let tickArraysToInit = uniqueTickStarts.size;
  if (wpSnap.exists && uniqueTickStarts.size > 0) {
    const taAddrs = [...uniqueTickStarts].map((s) => tickArrayPda(wpAddress, s));
    const taInfos = await fetchMultipleAccountsSafe(rpcUrls, taAddrs);
    tickArraysToInit = taInfos.filter((a) => !a || a.owner !== ORCA_WHIRLPOOL_PROGRAM_ID).length;
  }

  const breakdown = computeSwapLockBreakdown({
    grossIn,
    expectedSwapOut,
    inLockBps: inBps,
    outLockBps: outBps,
    poolExists: wpSnap.exists,
    tickArraysToInit,
  });

  const inTok = findToken(inputMint);
  const outTok = findToken(outputMint);
  const inDec = inTok?.decimals ?? 9;
  const outDec = outTok?.decimals ?? 6;
  const routeLabels = extractRouteLabels(jupQuote);
  const impactNum = Number(jupQuote.priceImpactPct ?? "0");

  const payload: QuotePayload = {
    ok: true,
    source: "jupiter-v1",
    inputMint,
    outputMint,
    grossIn: breakdown.grossIn.toString(),
    swapIn: breakdown.swapIn.toString(),
    expectedSwapOut: breakdown.expectedSwapOut.toString(),
    otherAmountThreshold: otherAmountThreshold.toString(),
    priceImpactPct: Number.isFinite(impactNum) ? impactNum : 0,
    routeLabels,
    inLock: {
      bps: breakdown.inLock.bps,
      total: breakdown.inLock.total.toString(),
      userSave: breakdown.inLock.userSave.toString(),
      rake331n: breakdown.inLock.rake331n.toString(),
      usdTotal: atomicToUsd(breakdown.inLock.total, inDec, priceData.prices[inputMint]),
    },
    outLock: {
      bps: breakdown.outLock.bps,
      total: breakdown.outLock.total.toString(),
      userSave: breakdown.outLock.userSave.toString(),
      rake331n: breakdown.outLock.rake331n.toString(),
      usdTotal: atomicToUsd(breakdown.outLock.total, outDec, priceData.prices[outputMint]),
    },
    netUserOut: breakdown.netUserOut.toString(),
    tier,
    whirlpool: wpAddress,
    poolExists: wpSnap.exists,
    tickCurrent,
    inRange: inLegRange ? { tickLower: inLegRange.tickLower, tickUpper: inLegRange.tickUpper } : null,
    outRange: outLegRange ? { tickLower: outLegRange.tickLower, tickUpper: outLegRange.tickUpper } : null,
    estimatedRentLamports: breakdown.estimatedRentLamports.toString(),
    positionCount: breakdown.positionCount,
    estimatedTxBytes: estimateTxBytes(inBps, outBps, wpSnap.exists, jupQuote.routePlan?.length ?? 1),
    txVersion: 1,
    pricesAsOf: priceData.pricesAsOf,
    quoteTs: Date.now(),
  };

  return jsonResp(payload);
}

async function getPooledHolosolSessionUrl(env: Env): Promise<string | null> {
  try {
    const res = await getHubStub(env).fetch("https://hub.internal/holosol/active");
    if (!res.ok) return null;
    const data = (await res.json()) as { sessionUrl?: string | null };
    return typeof data.sessionUrl === "string" && data.sessionUrl.startsWith("https://holosol.xyz/s/")
      ? data.sessionUrl
      : null;
  } catch {
    return null;
  }
}

function depletePooledHolosolSession(env: Env, sessionUrl: string, ctx?: ExecutionContext): void {
  const work = getHubStub(env)
    .fetch("https://hub.internal/holosol/deplete", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sessionUrl }),
    })
    .then(() => {})
    .catch(() => {});
  if (ctx) ctx.waitUntil(work);
}

interface BuildTxBody {
  user?: string;
  inputMint?: string;
  outputMint?: string;
  amount?: string | number;
  inBps?: number;
  outBps?: number;
  slippageBps?: number;
  tierId?: string;
  txFormat?: "auto" | "v1" | "v0";
  ephemeral?: {
    vaultA?: string;
    vaultB?: string;
    inUserPosMint?: string;
    inRakePosMint?: string;
    outUserPosMint?: string;
    outRakePosMint?: string;
  };
}

function normalizeTxFormatStrict(raw: unknown): "auto" | "v1" | "v0" {
  if (raw === undefined || raw === null || raw === "") return "v1";
  if (raw === "v0" || raw === "v1" || raw === "auto") return raw;
  throw new Error('txFormat must be "auto", "v1", or "v0"');
}

function pickEphemeralStrict(candidate: unknown, seedByte: number, name: string): string {
  if (candidate === undefined || candidate === null || candidate === "") {
    return randomPlaceholderPubkey(seedByte);
  }
  if (typeof candidate !== "string" || !isValidPubkey(candidate.trim())) {
    throw new Error(`ephemeral.${name} must be a valid Solana pubkey`);
  }
  return candidate.trim();
}

function dummyRakePosMeta(wp: string, tickLower: number, tickUpper: number, startLo: number, startHi: number, seed: number): VaultPosMeta {
  const posMint = randomPlaceholderPubkey(seed);
  return {
    posMint,
    pos: randomPlaceholderPubkey(seed + 10),
    posAta: randomPlaceholderPubkey(seed + 20),
    tickLower,
    tickUpper,
    startLo,
    startHi,
    taLo: tickArrayPda(wp, startLo),
    taHi: tickArrayPda(wp, startHi),
  };
}

async function handleBuildTx(req: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
  let body: BuildTxBody;
  try {
    const raw = (await req.json()) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return errResp("JSON body must be an object", 400);
    }
    body = raw as BuildTxBody;
  } catch {
    return errResp("invalid JSON body", 400);
  }

  const user = typeof body.user === "string" ? body.user.trim() : "";
  const inputMint = typeof body.inputMint === "string" ? body.inputMint.trim() : "";
  const outputMint = typeof body.outputMint === "string" ? body.outputMint.trim() : "";
  if (!isValidPubkey(user) || !isValidPubkey(inputMint) || !isValidPubkey(outputMint)) {
    return errResp("user, inputMint, and outputMint must be valid Solana pubkeys", 400);
  }
  if (inputMint === outputMint) {
    return errResp("inputMint and outputMint must differ", 400);
  }

  let grossIn: bigint;
  let inBps: number;
  let outBps: number;
  let slippageBps: number;
  let txFormat: "auto" | "v1" | "v0";
  let tier: OrcaTierConfig;
  let vaultAEph: string | undefined;
  let vaultBEph: string | undefined;
  let freshInUserPosMint: string;
  let freshOutUserPosMint: string;
  let setupRakePosMintIn: string;
  let setupRakePosMintOut: string;
  try {
    grossIn = parsePositiveAtomic(body.amount);
    inBps = parseBps(body.inBps, Number(env.DEFAULT_IN_BPS || DEFAULT_IN_LOCK_BPS), "inBps");
    outBps = parseBps(body.outBps, Number(env.DEFAULT_OUT_BPS || DEFAULT_OUT_LOCK_BPS), "outBps");
    slippageBps = parseSlippageBps(body.slippageBps);
    txFormat = normalizeTxFormatStrict(body.txFormat);
    tier = resolveTierStrict(body.tierId);
    if (body.ephemeral !== undefined && (body.ephemeral === null || typeof body.ephemeral !== "object" || Array.isArray(body.ephemeral))) {
      throw new Error("ephemeral must be an object");
    }
    vaultAEph = body.ephemeral?.vaultA !== undefined ? pickEphemeralStrict(body.ephemeral.vaultA, 1, "vaultA") : undefined;
    vaultBEph = body.ephemeral?.vaultB !== undefined ? pickEphemeralStrict(body.ephemeral.vaultB, 2, "vaultB") : undefined;
    freshInUserPosMint = pickEphemeralStrict(body.ephemeral?.inUserPosMint, 3, "inUserPosMint");
    setupRakePosMintIn = pickEphemeralStrict(body.ephemeral?.inRakePosMint, 4, "inRakePosMint");
    freshOutUserPosMint = pickEphemeralStrict(body.ephemeral?.outUserPosMint, 5, "outUserPosMint");
    setupRakePosMintOut = pickEphemeralStrict(body.ephemeral?.outRakePosMint, 6, "outRakePosMint");
  } catch (e) {
    return errResp(e instanceof Error ? e.message : "invalid parameters", 400);
  }

  const inLockSplit = calcLockSplit(grossIn, inBps);
  const swapIn = grossIn - inLockSplit.total;
  if (swapIn <= 0n) return errResp("amount too small after IN lock", 400);

  const { mintA, mintB, xIsA: inIsA } = orderWhirlpoolMints(inputMint, outputMint);
  const wpAddress = whirlpoolPda(tier.config, mintA, mintB, tier.feeTierIndex);
  const pooledSession = await getPooledHolosolSessionUrl(env);
  const baseRpcUrls = getRpcUrls(env);
  const rpcUrls = pooledSession ? [pooledSession, ...baseRpcUrls] : baseRpcUrls;
  const onPayReq = pooledSession
    ? (u: string) => { if (u === pooledSession) depletePooledHolosolSession(env, u, ctx); }
    : undefined;

  const [bhRes, acctBatch, priceData, altAddresses] = await Promise.all([
    rpcRequest<{ value: { blockhash: string; lastValidBlockHeight: number } }>(
      rpcUrls,
      "getLatestBlockhash",
      [{ commitment: "confirmed" }],
      6_000,
      { onPaymentRequired: onPayReq },
    ),
    fetchMultipleAccountsSafe(rpcUrls, [wpAddress, inputMint, outputMint]),
    fetchLivePrices([inputMint, outputMint]),
    fetchAltAddresses(rpcUrls, STATIC_ALT_ADDRESS),
  ]);

  const recentBlockhash = bhRes?.value?.blockhash;
  const lastValidBlockHeight = bhRes?.value?.lastValidBlockHeight ?? 0;
  if (!recentBlockhash || !isValidPubkey(recentBlockhash)) {
    return errResp("failed to fetch recentBlockhash from RPC", 502);
  }

  const isFlagship = wpAddress === FLAGSHIP_WSOL_USDC.whirlpool;
  const wpSnap = decodeWhirlpoolAccount(wpAddress, acctBatch[0] ?? null);
  const inTok = findToken(inputMint);
  const outTok = findToken(outputMint);
  const inTokenProgram = resolveTokenProgramFromAccount(acctBatch[1] ?? null, inTok?.tokenProgram ?? "spl");
  const outTokenProgram = resolveTokenProgramFromAccount(acctBatch[2] ?? null, outTok?.tokenProgram ?? "spl");
  const tpA = inIsA ? inTokenProgram : outTokenProgram;
  const tpB = inIsA ? outTokenProgram : inTokenProgram;

  const vaultA = wpSnap.exists && wpSnap.vaultA
    ? wpSnap.vaultA
    : isFlagship
      ? FLAGSHIP_WSOL_USDC.vaultA
      : vaultAEph ?? randomPlaceholderPubkey(1);
  const vaultB = wpSnap.exists && wpSnap.vaultB
    ? wpSnap.vaultB
    : isFlagship
      ? FLAGSHIP_WSOL_USDC.vaultB
      : vaultBEph ?? randomPlaceholderPubkey(2);

  const lookupTables = altAddresses.length > 0
    ? [{ key: STATIC_ALT_ADDRESS, addresses: altAddresses }]
    : [];

  // Pre-discover existing frozen user & rake_vault positions when pool exists (or flagship fast path).
  const initialTick = wpSnap.exists && typeof wpSnap.tickCurrent === "number" ? wpSnap.tickCurrent : -28222;
  const posDiscovery = (inBps > 0 || outBps > 0) && (wpSnap.exists || isFlagship)
    ? await resolveRakeAndUserPositions({
        rpcUrls,
        user,
        whirlpool: wpAddress,
        tickCurrent: initialTick,
        tickSpacing: tier.tickSpacing,
        inIsA,
        needIn: inBps > 0,
        needOut: outBps > 0,
      })
    : { rakeIn: null, rakeOut: null, userIn: null, userOut: null };

  const buildAttempt = async (maxAccounts: number, onlyDirectRoutes: boolean) => {
    const jupQuote = await fetchJupiterQuote({
      inputMint,
      outputMint,
      amount: swapIn,
      slippageBps,
      maxAccounts,
      onlyDirectRoutes,
    });
    const swapIxsResp = await fetchJupiterSwapInstructions(jupQuote, user);
    if (!swapIxsResp.swapInstruction) {
      throw new Error("Jupiter returned no swapInstruction");
    }

    const expectedSwapOut = BigInt(jupQuote.outAmount);
    const otherAmountThreshold = BigInt(jupQuote.otherAmountThreshold || jupQuote.outAmount);
    const outThresholdLock = calcLockSplit(otherAmountThreshold, outBps);
    const minOut = otherAmountThreshold > outThresholdLock.total
      ? otherAmountThreshold - outThresholdLock.total
      : 0n;

    const priceBPerA = impliedPriceBPerAAtomic(swapIn, expectedSwapOut, inIsA);
    const initialSqrtPriceX64 = sqrtPriceX64FromPrice(priceBPerA);
    const tickCurrent = wpSnap.exists && typeof wpSnap.tickCurrent === "number"
      ? wpSnap.tickCurrent
      : tickFromPriceBPerAAtomic(priceBPerA);

    const inDefaultRange = inBps > 0 ? singleSidedTickRange(tickCurrent, tier.tickSpacing, inIsA) : undefined;
    const outDefaultRange = outBps > 0 ? singleSidedTickRange(tickCurrent, tier.tickSpacing, !inIsA) : undefined;

    // Align user range with persistent rake position range when available so tick arrays are shared (fewer accounts/bytes!).
    const userInPos = posDiscovery.userIn;
    const userOutPos = posDiscovery.userOut;
    const rakeInMeta = posDiscovery.rakeIn ?? (inDefaultRange ? dummyRakePosMeta(wpAddress, inDefaultRange.tickLower, inDefaultRange.tickUpper, inDefaultRange.startLo, inDefaultRange.startHi, 40) : undefined);
    const rakeOutMeta = posDiscovery.rakeOut ?? (outDefaultRange ? dummyRakePosMeta(wpAddress, outDefaultRange.tickLower, outDefaultRange.tickUpper, outDefaultRange.startLo, outDefaultRange.startHi, 70) : undefined);

    const inLeg = inBps > 0 && rakeInMeta
      ? {
          tickLower: userInPos?.tickLower ?? rakeInMeta.tickLower,
          tickUpper: userInPos?.tickUpper ?? rakeInMeta.tickUpper,
          startLo: userInPos?.startLo ?? rakeInMeta.startLo,
          startHi: userInPos?.startHi ?? rakeInMeta.startHi,
          userPosMint: userInPos?.posMint ?? freshInUserPosMint,
          reuseUserPos: Boolean(userInPos),
          rakePos: rakeInMeta,
        }
      : undefined;

    const outLeg = outBps > 0 && rakeOutMeta
      ? {
          tickLower: userOutPos?.tickLower ?? rakeOutMeta.tickLower,
          tickUpper: userOutPos?.tickUpper ?? rakeOutMeta.tickUpper,
          startLo: userOutPos?.startLo ?? rakeOutMeta.startLo,
          startHi: userOutPos?.startHi ?? rakeOutMeta.startHi,
          userPosMint: userOutPos?.posMint ?? freshOutUserPosMint,
          reuseUserPos: Boolean(userOutPos),
          rakePos: rakeOutMeta,
        }
      : undefined;

    let setupIxs = (swapIxsResp.setupInstructions ?? []).map(jupIxToRaw);
    if (inputMint === WSOL_MINT && inLockSplit.total > 0n) {
      const userWsolAta = ataAddress(user, WSOL_MINT, TOKEN_PROGRAM_ID);
      setupIxs = ensureWsolWrapCoversGrossIn(setupIxs, user, userWsolAta, grossIn, inLockSplit.total);
    }

    // Opt-in FLAG_SKIP_POS_METADATA (0x80) ONLY when cold-wallet setup >= 3 ixs and BOTH legs open fresh user NFTs.
    const skipPosMetadata = Boolean(
      setupIxs.length >= 3 && inBps > 0 && outBps > 0 && !userInPos && !userOutPos,
    );

    const builtV2 = buildSwapAndLockV2Instruction({
      user,
      inMint: inputMint,
      outMint: outputMint,
      inTokenProgram,
      outTokenProgram,
      inLockBps: inBps,
      outLockBps: outBps,
      grossIn,
      minOut,
      swapInstructions: [jupIxToRaw(swapIxsResp.swapInstruction)],
      tier,
      vaultA,
      vaultB,
      inLeg,
      outLeg,
      skipPosMetadata,
    });

    const holosolLamports = inBps > 0 || outBps > 0 ? HOLOSOL_RIDEALONG_LAMPORTS : 0n;
    const instructions = [
      ...setupIxs,
      builtV2.instruction,
      ...(holosolLamports > 0n ? [makeHolosolRidealongIx(user, holosolLamports)] : []),
    ];
    let hasCleanup = false;
    if (swapIxsResp.cleanupInstruction && (inputMint === WSOL_MINT || outputMint === WSOL_MINT)) {
      instructions.push(jupIxToRaw(swapIxsResp.cleanupInstruction));
      hasCleanup = true;
    }

    const compiledV1 = compileUnsignedTransactionV1(user, recentBlockhash, instructions, {
      computeUnitLimit: 1_200_000,
      priorityFeeLamports: 10_000n,
      loadedAccountsDataSizeLimit: 67_108_864,
    });
    const compiledV0 = compileUnsignedTransactionV0(user, recentBlockhash, instructions, lookupTables);

    return {
      jupQuote,
      builtV2,
      compiledV1,
      compiledV0,
      inLeg,
      outLeg,
      initialSqrtPriceX64,
      setupCount: setupIxs.length,
      hasCleanup,
      reusedIn: userInPos?.pos ?? null,
      reusedOut: userOutPos?.pos ?? null,
      skipPosMetadata,
    };
  };

  let result: Awaited<ReturnType<typeof buildAttempt>>;
  try {
    const startMax = txFormat === "v0" || txFormat === "auto" ? 16 : 20;
    result = await buildAttempt(startMax, true);
    if (
      result.compiledV1.exceedsAccountLimit ||
      result.compiledV1.exceedsV1Limit ||
      ((txFormat === "v0" || txFormat === "auto") && result.compiledV0.exceedsV0Limit)
    ) {
      for (const tighterMax of [14, 12, 10]) {
        try {
          const cand = await buildAttempt(tighterMax, true);
          const candBetter =
            (txFormat === "v0" ? cand.compiledV0.txBytesLength : cand.compiledV1.accountCount) <
            (txFormat === "v0" ? result.compiledV0.txBytesLength : result.compiledV1.accountCount);
          if (candBetter) result = cand;
          if (!result.compiledV0.exceedsV0Limit && !result.compiledV1.exceedsAccountLimit) break;
        } catch {
          // Keep best route built so far
        }
      }
    }
  } catch {
    result = await buildAttempt(24, false);
  }

  // Optional idempotent Tag 2 `setup` tx(s) when non-flagship pool or rake_vault position is missing.
  const txs: Array<{
    role: "setup" | "swap_lock";
    format: "v1" | "v0";
    wireBase64: string;
    bytesLength: number;
    accountCount: number;
    exceedsLimit: boolean;
    exceedsAccountLimit: boolean;
    requiredEphemeralSigners: Array<{ pubkey: string; role: string }>;
  }> = [];

  const rakeReadyIn = inBps === 0 || Boolean(posDiscovery.rakeIn);
  const rakeReadyOut = outBps === 0 || Boolean(posDiscovery.rakeOut);
  const primaryFormat: "v1" | "v0" = txFormat === "v0" ? "v0" : "v1";

  if (!rakeReadyIn && result.inLeg) {
    const setupIn = buildInitVaultPosInstruction({
      user,
      tier,
      mintA,
      mintB,
      tokenProgramA: tpA,
      tokenProgramB: tpB,
      vaultA,
      vaultB,
      poolExists: wpSnap.exists,
      legIsA: inIsA,
      seedAmount: 100n,
      tickLower: result.inLeg.tickLower,
      tickUpper: result.inLeg.tickUpper,
      startLo: result.inLeg.startLo,
      startHi: result.inLeg.startHi,
      posMint: setupRakePosMintIn,
      initialSqrtPriceX64: result.initialSqrtPriceX64,
    });
    const setupWire = primaryFormat === "v0"
      ? compileUnsignedTransactionV0(user, recentBlockhash, [setupIn.instruction], lookupTables)
      : compileUnsignedTransactionV1(user, recentBlockhash, [setupIn.instruction], {
          computeUnitLimit: 800_000,
          priorityFeeLamports: 10_000n,
          loadedAccountsDataSizeLimit: 67_108_864,
        });
    txs.push({
      role: "setup",
      format: primaryFormat,
      wireBase64: setupWire.wireBase64,
      bytesLength: setupWire.txBytesLength,
      accountCount: setupWire.accountCount,
      exceedsLimit: primaryFormat === "v0" ? (setupWire as { exceedsV0Limit: boolean }).exceedsV0Limit : (setupWire as { exceedsV1Limit: boolean }).exceedsV1Limit,
      exceedsAccountLimit: setupWire.exceedsAccountLimit,
      requiredEphemeralSigners: setupIn.requiredEphemeralSigners,
    });
  }
  if (!rakeReadyOut && result.outLeg) {
    const poolExistsForOut = wpSnap.exists || !rakeReadyIn;
    const setupOut = buildInitVaultPosInstruction({
      user,
      tier,
      mintA,
      mintB,
      tokenProgramA: tpA,
      tokenProgramB: tpB,
      vaultA,
      vaultB,
      poolExists: poolExistsForOut,
      legIsA: !inIsA,
      seedAmount: 100n,
      tickLower: result.outLeg.tickLower,
      tickUpper: result.outLeg.tickUpper,
      startLo: result.outLeg.startLo,
      startHi: result.outLeg.startHi,
      posMint: setupRakePosMintOut,
      initialSqrtPriceX64: result.initialSqrtPriceX64,
    });
    const setupWire = primaryFormat === "v0"
      ? compileUnsignedTransactionV0(user, recentBlockhash, [setupOut.instruction], lookupTables)
      : compileUnsignedTransactionV1(user, recentBlockhash, [setupOut.instruction], {
          computeUnitLimit: 800_000,
          priorityFeeLamports: 10_000n,
          loadedAccountsDataSizeLimit: 67_108_864,
        });
    txs.push({
      role: "setup",
      format: primaryFormat,
      wireBase64: setupWire.wireBase64,
      bytesLength: setupWire.txBytesLength,
      accountCount: setupWire.accountCount,
      exceedsLimit: primaryFormat === "v0" ? (setupWire as { exceedsV0Limit: boolean }).exceedsV0Limit : (setupWire as { exceedsV1Limit: boolean }).exceedsV1Limit,
      exceedsAccountLimit: setupWire.exceedsAccountLimit,
      requiredEphemeralSigners: setupOut.requiredEphemeralSigners,
    });
  }

  const swapLockCompiled = primaryFormat === "v0" ? result.compiledV0 : result.compiledV1;
  txs.push({
    role: "swap_lock",
    format: primaryFormat,
    wireBase64: swapLockCompiled.wireBase64,
    bytesLength: swapLockCompiled.txBytesLength,
    accountCount: swapLockCompiled.accountCount,
    exceedsLimit: primaryFormat === "v0" ? result.compiledV0.exceedsV0Limit : result.compiledV1.exceedsV1Limit,
    exceedsAccountLimit: swapLockCompiled.exceedsAccountLimit,
    requiredEphemeralSigners: result.builtV2.requiredEphemeralSigners,
  });

  // Also emit v0-compiled setup+swap_lock bundle so txFormat==="auto" fallback includes setup txs on non-flagship tiers!
  const v0Txs: typeof txs = [];
  if (!rakeReadyIn && result.inLeg) {
    const setupInV0 = buildInitVaultPosInstruction({
      user, tier, mintA, mintB, tokenProgramA: tpA, tokenProgramB: tpB, vaultA, vaultB,
      poolExists: wpSnap.exists, legIsA: inIsA, seedAmount: 100n,
      tickLower: result.inLeg.tickLower, tickUpper: result.inLeg.tickUpper,
      startLo: result.inLeg.startLo, startHi: result.inLeg.startHi,
      posMint: setupRakePosMintIn, initialSqrtPriceX64: result.initialSqrtPriceX64,
    });
    const w0 = compileUnsignedTransactionV0(user, recentBlockhash, [setupInV0.instruction], lookupTables);
    v0Txs.push({
      role: "setup", format: "v0", wireBase64: w0.wireBase64, bytesLength: w0.txBytesLength,
      accountCount: w0.accountCount, exceedsLimit: w0.exceedsV0Limit,
      exceedsAccountLimit: w0.exceedsAccountLimit, requiredEphemeralSigners: setupInV0.requiredEphemeralSigners,
    });
  }
  if (!rakeReadyOut && result.outLeg) {
    const setupOutV0 = buildInitVaultPosInstruction({
      user, tier, mintA, mintB, tokenProgramA: tpA, tokenProgramB: tpB, vaultA, vaultB,
      poolExists: wpSnap.exists || !rakeReadyIn, legIsA: !inIsA, seedAmount: 100n,
      tickLower: result.outLeg.tickLower, tickUpper: result.outLeg.tickUpper,
      startLo: result.outLeg.startLo, startHi: result.outLeg.startHi,
      posMint: setupRakePosMintOut, initialSqrtPriceX64: result.initialSqrtPriceX64,
    });
    const w0 = compileUnsignedTransactionV0(user, recentBlockhash, [setupOutV0.instruction], lookupTables);
    v0Txs.push({
      role: "setup", format: "v0", wireBase64: w0.wireBase64, bytesLength: w0.txBytesLength,
      accountCount: w0.accountCount, exceedsLimit: w0.exceedsV0Limit,
      exceedsAccountLimit: w0.exceedsAccountLimit, requiredEphemeralSigners: setupOutV0.requiredEphemeralSigners,
    });
  }
  v0Txs.push({
    role: "swap_lock", format: "v0", wireBase64: result.compiledV0.wireBase64,
    bytesLength: result.compiledV0.txBytesLength, accountCount: result.compiledV0.accountCount,
    exceedsLimit: result.compiledV0.exceedsV0Limit, exceedsAccountLimit: result.compiledV0.exceedsAccountLimit,
    requiredEphemeralSigners: result.builtV2.requiredEphemeralSigners,
  });

  const holosolCharge = inBps > 0 || outBps > 0 ? HOLOSOL_RIDEALONG_LAMPORTS : 0n;
  const holosolCredits = inBps > 0 || outBps > 0 ? HOLOSOL_CREDITS_EST : 0;

  const expectedSwapOut = BigInt(result.jupQuote.outAmount);
  const brk = computeSwapLockBreakdown({
    grossIn,
    expectedSwapOut,
    inLockBps: inBps,
    outLockBps: outBps,
    poolExists: wpSnap.exists || isFlagship,
    tickArraysToInit: 0,
  });
  // Only charge new user NFT rent for legs NOT reusing an existing locked position!
  const newUserPositions =
    (inBps > 0 && !result.reusedIn ? 1 : 0) +
    (outBps > 0 && !result.reusedOut ? 1 : 0);
  const estimatedRentLamports = BigInt(newUserPositions) * (3_953_280n + 1_530_000n + 890_000n);

  const routeLabels = extractRouteLabels(result.jupQuote);
  const inDec = inTok?.decimals ?? 9;
  const outDec = outTok?.decimals ?? 6;

  return jsonResp({
    ok: true,
    txVersion: primaryFormat === "v0" ? 0 : 1,
    format: primaryFormat,
    wireBase64: swapLockCompiled.wireBase64,
    v1WireBase64: result.compiledV1.wireBase64,
    v0WireBase64: result.compiledV0.wireBase64,
    altAddress: STATIC_ALT_ADDRESS,
    txs,
    v0Txs,
    txBytesLength: swapLockCompiled.txBytesLength,
    v1BytesLength: result.compiledV1.txBytesLength,
    v0BytesLength: result.compiledV0.txBytesLength,
    accountCount: swapLockCompiled.accountCount,
    exceedsV1Limit: result.compiledV1.exceedsV1Limit,
    exceedsV0Limit: result.compiledV0.exceedsV0Limit,
    exceedsAccountLimit: swapLockCompiled.exceedsAccountLimit,
    poolExists: wpSnap.exists || isFlagship,
    rakePositionsReady: { in: rakeReadyIn, out: rakeReadyOut },
    reusedPositions: { in: result.reusedIn, out: result.reusedOut },
    legsMask: result.builtV2.legsMask,
    whirlpool: wpAddress,
    rakeVault: RAKE_VAULT_PDA,
    recentBlockhash,
    lastValidBlockHeight,
    routeLabels,
    setupCount: result.setupCount,
    hasCleanup: result.hasCleanup,
    requiredEphemeralSigners: result.builtV2.requiredEphemeralSigners,
    breakdown: {
      grossIn: brk.grossIn.toString(),
      swapIn: brk.swapIn.toString(),
      expectedSwapOut: brk.expectedSwapOut.toString(),
      netUserOut: brk.netUserOut.toString(),
      inLock: {
        bps: brk.inLock.bps,
        total: brk.inLock.total.toString(),
        userSave: brk.inLock.userSave.toString(),
        rake331n: brk.inLock.rake331n.toString(),
        usdTotal: atomicToUsd(brk.inLock.total, inDec, priceData.prices[inputMint]),
      },
      outLock: {
        bps: brk.outLock.bps,
        total: brk.outLock.total.toString(),
        userSave: brk.outLock.userSave.toString(),
        rake331n: brk.outLock.rake331n.toString(),
        usdTotal: atomicToUsd(brk.outLock.total, outDec, priceData.prices[outputMint]),
      },
      estimatedRentLamports: estimatedRentLamports.toString(),
      positionCount: newUserPositions,
      tier: tier.id,
    },
    disclosure: {
      programId: LP_ZAP_PROGRAM_ID,
      orcaAuthority: ORCA_FEE_AUTHORITY_12NQ,
      rakeRecipient: RAKE_RECIPIENT_331N,
      rakeVault: RAKE_VAULT_PDA,
      rakeSharePct: 10,
      lockType: "permanent",
      userCustody: result.skipPosMetadata
        ? "wallet-owned Orca Token-2022 NFT (cold-wallet compact 0x80)"
        : "wallet-owned Orca Token-2022 NFT (with_token_metadata=true)",
      slippageBps,
      estimatedRentLamports: estimatedRentLamports.toString(),
      signerCount: swapLockCompiled.numRequiredSignatures,
      inLockBps: inBps,
      outLockBps: outBps,
      holosolLamports: holosolCharge.toString(),
      holosolCreditsEst: holosolCredits,
      holosolPooled: holosolCharge > 0n,
      holosolTreasury: HOLOSOL_TREASURY,
      holosol: {
        treasury: HOLOSOL_TREASURY,
        lamports: holosolCharge.toString(),
        approxCredits: holosolCredits,
        pooled: holosolCharge > 0n,
        claimUrl: HOLOSOL_CLAIM_URL,
      },
    },
    pricesAsOf: priceData.pricesAsOf,
    quoteTs: Date.now(),
  });
}

interface RpcTxResult {
  slot?: number;
  blockTime?: number | null;
  meta?: {
    err?: unknown;
    logMessages?: string[];
    loadedAddresses?: { writable?: string[]; readonly?: string[] };
    preTokenBalances?: Array<{ accountIndex: number; mint: string; owner?: string; uiTokenAmount?: { amount?: string; decimals?: number } }>;
    postTokenBalances?: Array<{ accountIndex: number; mint: string; owner?: string; uiTokenAmount?: { amount?: string; decimals?: number } }>;
  } | null;
  transaction?: {
    message?: {
      accountKeys?: Array<string | { pubkey: string }>;
      instructions?: Array<{ programId?: string; programIdIndex?: number; accounts?: Array<string | number>; data?: string }>;
    };
  };
}

function getTxAccountKeys(tx: RpcTxResult): string[] {
  const base = (tx.transaction?.message?.accountKeys ?? []).map((k) =>
    typeof k === "string" ? k : k.pubkey,
  );
  const loadedW = tx.meta?.loadedAddresses?.writable ?? [];
  const loadedR = tx.meta?.loadedAddresses?.readonly ?? [];
  return [...base, ...loadedW, ...loadedR];
}

async function handleRecordLock(req: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
  let body: { sig?: unknown; variant?: unknown; tierId?: unknown };
  try {
    const raw = (await req.json()) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return errResp("JSON body must be an object", 400);
    }
    body = raw as typeof body;
  } catch {
    return errResp("invalid JSON body", 400);
  }
  if (typeof body.sig !== "string") return errResp("sig must be a string", 400);
  const sig = body.sig.trim();
  if (!sig) return errResp("missing signature", 400);
  try {
    decodeBase58(sig, 64);
  } catch {
    return errResp("invalid Solana transaction signature", 400);
  }

  const stub = getHubStub(env);
  const existingResp = await stub.fetch(`https://hub.internal/has?sig=${encodeURIComponent(sig)}`);
  if (existingResp.ok) {
    const existing = (await existingResp.json()) as { exists: boolean; receipt: LockReceipt | null };
    const complete = Boolean(
      existing.receipt && existing.receipt.inMint && existing.receipt.outMint &&
      existing.receipt.inSymbol && existing.receipt.outSymbol,
    );
    if (existing.exists && existing.receipt && complete) {
      return jsonResp({ ok: true, deduped: true, receipt: existing.receipt });
    }
  }

  const pooledSession = await getPooledHolosolSessionUrl(env);
  const baseUrls = getRpcUrls(env);
  const rpcUrls = pooledSession ? [pooledSession, ...baseUrls] : baseUrls;
  let tx: RpcTxResult | null;
  try {
    tx = await rpcRequest<RpcTxResult | null>(
      rpcUrls,
      "getTransaction",
      [sig, { encoding: "jsonParsed", maxSupportedTransactionVersion: 1, commitment: "confirmed" }],
      8_000,
      {
        onPaymentRequired: pooledSession
          ? (u) => { if (u === pooledSession) depletePooledHolosolSession(env, u, ctx); }
          : undefined,
      },
    );
  } catch (e) {
    return errResp(e instanceof Error ? e.message : "RPC verification failed", 502);
  }

  if (!tx) {
    return errResp("transaction not found or not yet confirmed on mainnet", 404);
  }
  if (!tx.meta || tx.meta.err !== null) {
    return errResp("transaction failed on-chain (meta.err !== null)", 400);
  }

  const expectedProg = env.LP_ZAP_PROGRAM || LP_ZAP_PROGRAM_ID;
  const accountKeys = getTxAccountKeys(tx);
  if (!accountKeys.includes(expectedProg)) {
    return errResp(`transaction does not reference ${expectedProg}`, 400);
  }

  const ixs = tx.transaction?.message?.instructions ?? [];
  const zapIx = ixs.find((ix) => {
    const pid = ix.programId ?? (typeof ix.programIdIndex === "number" ? accountKeys[ix.programIdIndex] : undefined);
    return pid === expectedProg;
  });
  if (!zapIx) {
    return errResp(`transaction did not invoke ${expectedProg}`, 400);
  }

  const parsedIx = typeof zapIx.data === "string" ? parseSwapAndLockIxData(zapIx.data) : null;
  if (!parsedIx) {
    return errResp("transaction instruction is not a valid swap_and_lock (tag 1 or 3) call", 400);
  }
  if (parsedIx.inBps === 0 && parsedIx.outBps === 0 && (parsedIx.flags & 0x08) === 0) {
    return errResp("0/0 swap locks zero tokens and is not recorded as a lock", 400);
  }
  const legsMask =
    parseLegsMaskFromLogs(tx.meta.logMessages) ??
    (parsedIx.tag === 3
      ? (parsedIx.inBps > 0 ? 0x01 | 0x08 : 0) |
        (parsedIx.outBps > 0 ? 0x02 | 0x08 : 0) |
        ((parsedIx.flags & 0x08) !== 0 ? 0x04 | 0x08 : 0)
      : undefined);

  const ixAccountAddr = (ref: string | number | undefined): string => {
    if (typeof ref === "string") return ref;
    if (typeof ref === "number") return accountKeys[ref] ?? "";
    return "";
  };
  const ixAccounts = (zapIx.accounts ?? []).map(ixAccountAddr);
  const wallet = ixAccounts[0] || accountKeys[0] || "";
  const userAtaInAddr = ixAccounts[parsedIx.userAtaInIdx] ?? "";
  const userAtaOutAddr = ixAccounts[parsedIx.userAtaOutIdx] ?? "";
  const whirlpool = parsedIx.whirlpoolIdx !== null ? (ixAccounts[parsedIx.whirlpoolIdx] ?? "") : "";

  const preMap = new Map<number, { mint: string; amount: bigint; decimals: number }>();
  for (const b of tx.meta.preTokenBalances ?? []) {
    preMap.set(b.accountIndex, {
      mint: b.mint,
      amount: BigInt(b.uiTokenAmount?.amount ?? "0"),
      decimals: b.uiTokenAmount?.decimals ?? 0,
    });
  }
  const postMap = new Map<number, { mint: string; amount: bigint; decimals: number }>();
  for (const b of tx.meta.postTokenBalances ?? []) {
    postMap.set(b.accountIndex, {
      mint: b.mint,
      amount: BigInt(b.uiTokenAmount?.amount ?? "0"),
      decimals: b.uiTokenAmount?.decimals ?? 0,
    });
  }

  const inAtaKeyIdx = accountKeys.indexOf(userAtaInAddr);
  const outAtaKeyIdx = accountKeys.indexOf(userAtaOutAddr);
  const inBal = postMap.get(inAtaKeyIdx) ?? preMap.get(inAtaKeyIdx);
  const outBal = postMap.get(outAtaKeyIdx) ?? preMap.get(outAtaKeyIdx);
  // Closed temp wSOL ATAs are absent from preTokenBalances/postTokenBalances; derive mints straight from OrcaCommon(V2)!
  const inIsA = (parsedIx.flags & 0x02) !== 0;
  const ixMintA = parsedIx.mintAIdx !== null ? (ixAccounts[parsedIx.mintAIdx] ?? "") : "";
  const ixMintB = parsedIx.mintBIdx !== null ? (ixAccounts[parsedIx.mintBIdx] ?? "") : "";
  const inMint = inBal?.mint || (inIsA ? ixMintA : ixMintB) || "";
  const outMint = outBal?.mint || (inIsA ? ixMintB : ixMintA) || "";
  const inDec = inBal?.decimals ?? findToken(inMint)?.decimals ?? 9;
  const outDec = outBal?.decimals ?? findToken(outMint)?.decimals ?? 6;

  // Estimate swap output truthfully from user's pre/post out-ATA delta:
  // netDelta = swapOut - floor(swapOut * outBps / 10000) => swapOut ~= netDelta * 10000 / (10000 - outBps).
  const preOutAmt = preMap.get(outAtaKeyIdx)?.amount ?? 0n;
  const postOutAmt = postMap.get(outAtaKeyIdx)?.amount ?? 0n;
  const netOutDelta = postOutAmt > preOutAmt ? postOutAmt - preOutAmt : 0n;
  const denom = BigInt(10_000 - parsedIx.outBps);
  const approxSwapOut = parsedIx.outBps > 0 && denom > 0n ? (netOutDelta * 10_000n) / denom : netOutDelta;

  const inSplit = calcLockSplit(parsedIx.grossIn, parsedIx.inBps);
  const outSplit = calcLockSplit(approxSwapOut, parsedIx.outBps);
  if (inSplit.total === 0n && outSplit.total === 0n) {
    return errResp("zero locked token delta; nothing to record", 400);
  }

  const mintsToPrice = [inMint, outMint].filter((m) => isValidPubkey(m));
  const priceData = await fetchLivePrices(mintsToPrice);
  const inUsd = atomicToUsd(inSplit.total, inDec, priceData.prices[inMint]);
  const outUsd = atomicToUsd(outSplit.total, outDec, priceData.prices[outMint]);
  const inRakeUsd = atomicToUsd(inSplit.rake331n, inDec, priceData.prices[inMint]);
  const outRakeUsd = atomicToUsd(outSplit.rake331n, outDec, priceData.prices[outMint]);

  const receipt: LockReceipt = {
    sig,
    wallet,
    inMint,
    outMint,
    inSymbol: findToken(inMint)?.symbol ?? shortAddr(inMint, 3, 3),
    outSymbol: findToken(outMint)?.symbol ?? shortAddr(outMint, 3, 3),
    inLockAtomic: inSplit.total.toString(),
    outLockAtomic: outSplit.total.toString(),
    inRakeAtomic: inSplit.rake331n.toString(),
    outRakeAtomic: outSplit.rake331n.toString(),
    usdLocked: Math.round((inUsd + outUsd) * 1_000_000) / 1_000_000,
    usdRake: Math.round((inRakeUsd + outRakeUsd) * 1_000_000) / 1_000_000,
    inBps: parsedIx.inBps,
    outBps: parsedIx.outBps,
    whirlpool,
    tierId: resolveTier(body.tierId).id,
    ...(typeof legsMask === "number" ? { legsMask } : {}),
    slot: tx.slot ?? 0,
    ts: tx.blockTime ? tx.blockTime * 1000 : Date.now(),
    variant: normalizeVariant(typeof body.variant === "string" ? body.variant : env.VARIANT),
  };

  const storeRes = await stub.fetch("https://hub.internal/record", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(receipt),
  });
  const stored = (await storeRes.json()) as Record<string, unknown>;
  return jsonResp(stored, storeRes.status);
}

const HOLOSOL_SESSION_URL_RE = /^https:\/\/holosol\.xyz\/s\/([A-Za-z0-9_-]{8,128})(?:\/.*)?$/;
const HOLOSOL_HS_TOKEN_RE = /^hs_[A-Za-z0-9_-]{8,120}$/;

function extractHolosolSessionUrl(obj: unknown, depth = 0): string | null {
  if (depth > 3 || obj === null || obj === undefined) return null;
  if (typeof obj === "string") {
    const trimmed = obj.trim();
    const m = HOLOSOL_SESSION_URL_RE.exec(trimmed);
    if (m && m[1]) return `https://holosol.xyz/s/${m[1]}`;
    return null;
  }
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const hit = extractHolosolSessionUrl(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  if (typeof obj !== "object") return null;
  const r = obj as Record<string, unknown>;
  const nestedObj = (k: string): Record<string, unknown> | undefined =>
    r[k] && typeof r[k] === "object" && !Array.isArray(r[k]) ? (r[k] as Record<string, unknown>) : undefined;

  const preferredCandidates: unknown[] = [
    r.sessionUrl,
    r.url,
    r.solanaUrl,
    r.rpcUrl,
    r.endpoint,
    r.solana,
    nestedObj("endpoints")?.solana,
    nestedObj("urls")?.solana,
    nestedObj("plainUrls")?.solana,
    nestedObj("plain_urls")?.solana,
    nestedObj("session")?.url,
    nestedObj("session")?.solanaUrl,
  ];
  for (const c of preferredCandidates) {
    const hit = extractHolosolSessionUrl(c, 0);
    if (hit) return hit;
  }

  for (const k of ["token", "sessionToken", "session_token", "apiKey", "api_key"]) {
    const v = r[k];
    if (typeof v === "string" && HOLOSOL_HS_TOKEN_RE.test(v.trim())) {
      return `https://holosol.xyz/s/${v.trim()}`;
    }
  }
  const sess = nestedObj("session");
  if (sess) {
    for (const k of ["token", "sessionToken", "apiKey"]) {
      const v = sess[k];
      if (typeof v === "string" && HOLOSOL_HS_TOKEN_RE.test(v.trim())) {
        return `https://holosol.xyz/s/${v.trim()}`;
      }
    }
  }

  for (const val of Object.values(r)) {
    if (typeof val === "string" && HOLOSOL_HS_TOKEN_RE.test(val.trim())) {
      return `https://holosol.xyz/s/${val.trim()}`;
    }
    const hit = extractHolosolSessionUrl(val, depth + 1);
    if (hit) return hit;
  }
  return null;
}

function extractHolosolCredits(parsed: Record<string, unknown>): number {
  const sess = parsed.session && typeof parsed.session === "object"
    ? (parsed.session as Record<string, unknown>)
    : undefined;
  const cands = [
    parsed.creditsAdded,
    parsed.credits_added,
    parsed.creditsGranted,
    parsed.credits,
    parsed.balanceCredits,
    parsed.balance_credits,
    parsed.balance,
    sess?.credits,
    sess?.creditsAdded,
    sess?.balance,
  ];
  for (const c of cands) {
    const n = typeof c === "number" ? c : typeof c === "string" ? Number(c) : NaN;
    if (Number.isFinite(n) && n > 0) return Math.floor(n);
  }
  return HOLOSOL_CREDITS_EST;
}

async function handleHolosolClaim(req: Request, env: Env): Promise<Response> {
  let body: { txSig?: string };
  try {
    body = (await req.json()) as { txSig?: string };
  } catch {
    return errResp("invalid JSON body", 400);
  }
  const txSig = (body.txSig ?? "").trim();
  if (!txSig) return errResp("missing txSig", 400);
  try {
    decodeBase58(txSig, 64);
  } catch {
    return errResp("invalid Solana transaction signature", 400);
  }
  try {
    const res = await fetchWithTimeout(
      HOLOSOL_CLAIM_URL,
      {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ chain: "solana", txSig }),
      },
      10_000,
    );
    const text = await res.text();
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return errResp(`Holosol claim returned non-JSON (HTTP ${res.status})`, res.ok ? 502 : res.status);
    }

    if (!res.ok) {
      const errMsg =
        typeof parsed.error === "string"
          ? parsed.error
          : typeof parsed.message === "string"
            ? parsed.message
            : `Holosol claim rejected (HTTP ${res.status})`;
      return jsonResp({ ok: false, pooled: false, error: errMsg }, res.status);
    }

    // Strict anti-spoof validation: ONLY store URL returned directly by holosol.xyz/x402/claim!
    const rawSessionUrl = extractHolosolSessionUrl(parsed);
    if (!rawSessionUrl) {
      return jsonResp({
        ok: true,
        pooled: false,
        responseKeys: Object.keys(parsed),
      });
    }

    const u = new URL(rawSessionUrl);
    if (u.origin !== "https://holosol.xyz" || !u.pathname.startsWith("/s/") || u.pathname.length <= 5) {
      return jsonResp({ ok: true, pooled: false, responseKeys: Object.keys(parsed) });
    }

    const creditsAdded = extractHolosolCredits(parsed);
    const recRes = await getHubStub(env).fetch("https://hub.internal/holosol/record", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ txSig, sessionUrl: rawSessionUrl, creditsEst: creditsAdded }),
    });
    if (!recRes.ok) {
      return errResp("failed to persist Holosol session in shared hub", 502);
    }
    const recData = (await recRes.json()) as { deduped?: boolean; pool?: Record<string, unknown> };
    // Security: NEVER leak raw sessionUrl/token/sessionToken/claimSecret/topUpToken/endpoints!
    return jsonResp({
      ok: true,
      pooled: true,
      deduped: Boolean(recData.deduped),
      creditsAdded,
      ...(recData.pool ? { pool: recData.pool } : {}),
    });
  } catch (e) {
    return errResp(e instanceof Error ? e.message : "Holosol claim failed", 502);
  }
}

async function handleRpcProxy(req: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
  const origin = req.headers.get("origin");
  const cors = rpcCorsHeaders(origin);
  if (!isAllowedRpcOrigin(origin)) {
    return new Response(JSON.stringify({ ok: false, error: "origin not allowed for /api/rpc" }), {
      status: 403,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", vary: "Origin" },
    });
  }
  const ip = req.headers.get("cf-connecting-ip") || "unknown";
  if (!checkRpcRateLimit(ip, Boolean(origin && isAllowedRpcOrigin(origin)))) {
    return new Response(JSON.stringify({ ok: false, error: "rate limit exceeded" }), {
      status: 429,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...cors },
    });
  }

  const rawBody = await req.text();
  if (rawBody.length > MAX_RPC_BODY_BYTES) {
    return new Response(JSON.stringify({ ok: false, error: "RPC payload too large" }), {
      status: 413,
      headers: { "content-type": "application/json; charset=utf-8", ...cors },
    });
  }
  let payload: { jsonrpc?: string; id?: unknown; method?: string; params?: unknown[] };
  try {
    const parsed = JSON.parse(rawBody) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return new Response(JSON.stringify({ ok: false, error: "single JSON-RPC object required (no batching)" }), {
        status: 400,
        headers: { "content-type": "application/json; charset=utf-8", ...cors },
      });
    }
    payload = parsed as typeof payload;
  } catch {
    return new Response(JSON.stringify({ ok: false, error: "invalid JSON-RPC body" }), {
      status: 400,
      headers: { "content-type": "application/json; charset=utf-8", ...cors },
    });
  }
  if (!payload?.method || typeof payload.method !== "string" || !ALLOWED_RPC_METHODS.has(payload.method)) {
    return new Response(JSON.stringify({ ok: false, error: `RPC method not allowed: ${String(payload?.method ?? "")}` }), {
      status: 403,
      headers: { "content-type": "application/json; charset=utf-8", ...cors },
    });
  }
  if (payload.method === "sendTransaction") {
    const txParam = Array.isArray(payload.params) ? payload.params[0] : undefined;
    if (typeof txParam !== "string" || txParam.length === 0 || txParam.length > 8_192) {
      return new Response(JSON.stringify({ ok: false, error: "invalid sendTransaction payload" }), {
        status: 400,
        headers: { "content-type": "application/json; charset=utf-8", ...cors },
      });
    }
  }

  const holosolSessionHeader = req.headers.get("x-holosol-session")?.trim() || "";
  const pooledSession = holosolSessionHeader ? null : await getPooledHolosolSessionUrl(env);
  const baseUrls = getRpcUrls(env);
  const rpcUrls: string[] = [];
  if (pooledSession) rpcUrls.push(pooledSession);
  if (holosolSessionHeader || HOLOSOL_TRIAL_METHODS.has(payload.method)) {
    rpcUrls.push(HOLOSOL_RPC_URL);
  }
  for (const u of baseUrls) {
    if (!rpcUrls.includes(u)) rpcUrls.push(u);
  }

  const proxyBody = JSON.stringify({
    jsonrpc: "2.0",
    id: payload.id ?? 1,
    method: payload.method,
    params: Array.isArray(payload.params) ? payload.params : [],
  });
  const upstream = await rpcProxyWithFailover(
    rpcUrls,
    proxyBody,
    9_000,
    (url): Record<string, string> => {
      if (url !== HOLOSOL_RPC_URL) return {};
      if (holosolSessionHeader) return { "X-Holosol-Session": holosolSessionHeader };
      return { "X-Holosol-Trial": "1" };
    },
    pooledSession
      ? (url) => { if (url === pooledSession) depletePooledHolosolSession(env, url, ctx); }
      : undefined,
  );
  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...cors,
    },
  });
}

async function serveStaticOrSpa(req: Request, env: Env): Promise<Response> {
  const res = await env.ASSETS.fetch(req);
  if (res.status !== 404 || req.method !== "GET") {
    return res;
  }
  const url = new URL(req.url);
  const lastSeg = url.pathname.split("/").pop() ?? "";
  const looksLikeAsset = lastSeg.includes(".") && !lastSeg.endsWith(".html");
  if (looksLikeAsset) {
    return res;
  }
  const fallbackUrl = new URL("/index.html", url.origin);
  return env.ASSETS.fetch(new Request(fallbackUrl.toString(), { method: "GET", headers: req.headers }));
}

async function buildStatePayload(env: Env, variant: Variant) {
  const [priceData, hub] = await Promise.all([
    fetchLivePrices(),
    fetchHubSummary(env),
  ]);
  return {
    ok: true,
    variant,
    prices: priceData.prices,
    pricesAsOf: priceData.pricesAsOf,
    stale: priceData.stale,
    orca12Nq: {
      authority: env.ORCA_AUTHORITY || ORCA_FEE_AUTHORITY_12NQ,
      configsIndexed: CONFIGS_INDEXED,
      configsLive: CONFIGS_LIVE,
      poolsIndexed: POOLS_INDEXED,
      activePools: ACTIVE_POOLS,
      tiers: VERIFIED_12NQ_TIERS,
    },
    hub,
    tokens: POPULAR_TOKENS,
    constants: {
      lpZapProgram: env.LP_ZAP_PROGRAM || LP_ZAP_PROGRAM_ID,
      whirlpoolProgram: env.WHIRLPOOL_PROGRAM || ORCA_WHIRLPOOL_PROGRAM_ID,
      orcaAuthority: env.ORCA_AUTHORITY || ORCA_FEE_AUTHORITY_12NQ,
      rakeRecipient: env.RAKE_RECIPIENT || RAKE_RECIPIENT_331N,
      defaultInBps: Number(env.DEFAULT_IN_BPS || DEFAULT_IN_LOCK_BPS),
      defaultOutBps: Number(env.DEFAULT_OUT_BPS || DEFAULT_OUT_LOCK_BPS),
      txVersion: 1,
      maxTxBytes: V1_MAX_TX_BYTES,
      maxAccounts: 64,
    },
  };
}

function mcpJsonRpc(id: unknown, result: unknown, status = 200): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: id ?? null, result }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...AGENTIC_HEADERS },
  });
}

function mcpError(id: unknown, code: number, message: string, status = 200): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: id ?? null, error: { code, message } }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...AGENTIC_HEADERS },
  });
}

async function handleMcpPost(req: Request, url: URL, env: Env, variant: Variant, ctx?: ExecutionContext): Promise<Response> {
  let msg: { jsonrpc?: string; id?: unknown; method?: string; params?: Record<string, unknown> };
  try {
    const raw = (await req.json()) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return mcpError(null, -32600, "Invalid Request", 400);
    }
    msg = raw as typeof msg;
  } catch {
    return mcpError(null, -32700, "Parse error", 400);
  }

  const method = typeof msg.method === "string" ? msg.method : "";
  if (method === "notifications/initialized" || method === "notifications/cancelled") {
    return new Response(null, { status: 202, headers: AGENTIC_HEADERS });
  }
  if (method === "initialize") {
    return mcpJsonRpc(msg.id, {
      protocolVersion: "2025-03-26",
      capabilities: { tools: {} },
      serverInfo: { name: `lping-${variant}`, version: "1.0.0" },
    });
  }
  if (method === "ping") {
    return mcpJsonRpc(msg.id, {});
  }
  if (method === "tools/list") {
    return mcpJsonRpc(msg.id, { tools: MCP_TOOLS });
  }
  if (method === "tools/call") {
    const name = typeof msg.params?.name === "string" ? msg.params.name : "";
    const args =
      msg.params?.arguments && typeof msg.params.arguments === "object" && !Array.isArray(msg.params.arguments)
        ? (msg.params.arguments as Record<string, unknown>)
        : {};
    let toolRes: Response;
    if (name === "lping_state") {
      toolRes = jsonResp(await buildStatePayload(env, variant));
    } else if (name === "lping_quote") {
      const qUrl = new URL("/api/quote", url.origin);
      for (const k of ["inputMint", "outputMint", "amount", "inBps", "outBps", "slippageBps", "tierId"]) {
        if (args[k] !== undefined && args[k] !== null) qUrl.searchParams.set(k, String(args[k]));
      }
      toolRes = await handleQuote(qUrl, env);
    } else if (name === "lping_build_tx") {
      toolRes = await handleBuildTx(
        new Request(`${url.origin}/api/build-tx`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(args),
        }),
        env,
        ctx,
      );
    } else if (name === "lping_record_lock") {
      toolRes = await handleRecordLock(
        new Request(`${url.origin}/api/record-lock`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(args),
        }),
        env,
        ctx,
      );
    } else if (name === "lping_holosol_claim") {
      toolRes = await handleHolosolClaim(
        new Request(`${url.origin}/api/holosol-claim`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(args),
        }),
        env,
      );
    } else {
      return mcpError(msg.id, -32602, `Unknown tool: ${name}`);
    }
    const text = await toolRes.text();
    return mcpJsonRpc(msg.id, {
      content: [{ type: "text", text }],
      isError: !toolRes.ok,
    });
  }
  return mcpError(msg.id, -32601, `Method not found: ${method}`);
}

export default {
  async fetch(req: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const start = Date.now();
    const url = new URL(req.url);
    const variant = normalizeVariant(env.VARIANT);
    let response: Response;

    try {
      if (req.method === "OPTIONS") {
        if (url.pathname === "/api/rpc") {
          const origin = req.headers.get("origin");
          response = isAllowedRpcOrigin(origin)
            ? new Response(null, { status: 204, headers: rpcCorsHeaders(origin) })
            : new Response(null, { status: 403, headers: { vary: "Origin" } });
        } else {
          response = new Response(null, { status: 204, headers: CORS_HEADERS });
        }
      } else if (req.method === "GET" && url.pathname === "/health") {
        response = jsonResp(
          {
            ok: true,
            variant,
            programId: env.LP_ZAP_PROGRAM || LP_ZAP_PROGRAM_ID,
            authority: env.ORCA_AUTHORITY || ORCA_FEE_AUTHORITY_12NQ,
            recipient: env.RAKE_RECIPIENT || RAKE_RECIPIENT_331N,
            txVersion: 1,
            compatibilityDate: COMPATIBILITY_DATE,
          },
          200,
          { link: buildDiscoveryLinkHeader(variant), "x-content-type-options": "nosniff" },
        );
      } else if (req.method === "GET" && url.pathname === "/api/state") {
        response = jsonResp(await buildStatePayload(env, variant));
      } else if (req.method === "GET" && url.pathname === "/OG_SPEC.md") {
        response = new Response(getOgSpecMarkdown(), {
          status: 200,
          headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "public, max-age=300", ...AGENTIC_HEADERS },
        });
      } else if (req.method === "GET" && url.pathname === "/COMPOSING.md") {
        response = new Response(getComposingMarkdown(), {
          status: 200,
          headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "public, max-age=300", ...AGENTIC_HEADERS },
        });
      } else if (req.method === "GET" && (url.pathname === "/llms.txt" || url.pathname === "/llms-full.txt")) {
        response = new Response(renderLlmsTxt(variant, url.pathname === "/llms-full.txt"), {
          status: 200,
          headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=300", ...AGENTIC_HEADERS },
        });
      } else if (req.method === "GET" && (url.pathname === "/.well-known/x402.json" || url.pathname === "/.well-known/x402")) {
        response = jsonResp(buildX402Manifest(variant), 200, { "x-content-type-options": "nosniff", "cache-control": "public, max-age=300" });
      } else if (req.method === "GET" && (url.pathname === "/.well-known/agent-card.json" || url.pathname === "/.well-known/agent.json")) {
        response = jsonResp(buildAgentCard(variant), 200, { "x-content-type-options": "nosniff", "cache-control": "public, max-age=300" });
      } else if (req.method === "GET" && (url.pathname === "/.well-known/mcp.json" || url.pathname === "/.well-known/mcp/server-card.json")) {
        response = jsonResp(buildMcpManifest(variant), 200, { "x-content-type-options": "nosniff", "cache-control": "public, max-age=300" });
      } else if (req.method === "GET" && url.pathname === "/.well-known/api-catalog") {
        response = new Response(JSON.stringify(buildApiCatalog(variant)), {
          status: 200,
          headers: { "content-type": "application/linkset+json; charset=utf-8", "cache-control": "public, max-age=300", ...AGENTIC_HEADERS },
        });
      } else if (req.method === "GET" && url.pathname === "/openapi.json") {
        response = jsonResp(buildOpenApi(variant), 200, { "x-content-type-options": "nosniff", "cache-control": "public, max-age=300" });
      } else if (req.method === "GET" && url.pathname === "/robots.txt") {
        response = new Response(renderRobotsTxt(variant), {
          status: 200,
          headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600", ...AGENTIC_HEADERS },
        });
      } else if (req.method === "GET" && url.pathname === "/sitemap.xml") {
        response = new Response(renderSitemapXml(variant), {
          status: 200,
          headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=3600", ...AGENTIC_HEADERS },
        });
      } else if (req.method === "GET" && url.pathname === "/mcp") {
        response = jsonResp(buildMcpManifest(variant), 200, { "x-content-type-options": "nosniff" });
      } else if (req.method === "POST" && url.pathname === "/mcp") {
        response = await handleMcpPost(req, url, env, variant, ctx);
      } else if (req.method === "GET" && url.pathname === "/api/quote") {
        response = await handleQuote(url, env);
      } else if (req.method === "POST" && url.pathname === "/api/build-tx") {
        response = await handleBuildTx(req, env, ctx);
      } else if (req.method === "POST" && url.pathname === "/api/record-lock") {
        response = await handleRecordLock(req, env, ctx);
      } else if (req.method === "POST" && url.pathname === "/api/holosol-claim") {
        response = await handleHolosolClaim(req, env);
      } else if (req.method === "POST" && url.pathname === "/api/rpc") {
        response = await handleRpcProxy(req, env, ctx);
      } else if (req.method === "GET" && (url.pathname === "/favicon.svg" || url.pathname === "/favicon.ico")) {
        response = new Response(renderFaviconSvg(variant), {
          status: 200,
          headers: {
            "content-type": "image/svg+xml; charset=utf-8",
            "x-content-type-options": "nosniff",
            "cache-control": "public, max-age=86400",
            ...CORS_HEADERS,
          },
        });
      } else if (req.method === "GET" && /^\/og\/(jup|vault|arena)\.svg$/.test(url.pathname)) {
        const ogVariant = url.pathname.slice(4, -4) as Variant;
        const hub = await fetchHubSummary(env);
        const svg = renderOgSvg({
          variant: ogVariant,
          hub,
          configsLive: CONFIGS_LIVE,
          configsIndexed: CONFIGS_INDEXED,
          poolsIndexed: POOLS_INDEXED,
          activePools: ACTIVE_POOLS,
          programShort: shortAddr(env.LP_ZAP_PROGRAM || LP_ZAP_PROGRAM_ID, 4, 4),
        });
        response = new Response(svg, {
          status: 200,
          headers: {
            "content-type": "image/svg+xml; charset=utf-8",
            "x-content-type-options": "nosniff",
            "cache-control": "public, max-age=60",
            ...CORS_HEADERS,
          },
        });
      } else if (url.pathname.startsWith("/api/")) {
        response = errResp("API route not found", 404);
      } else {
        const staticRes = await serveStaticOrSpa(req, env);
        if (url.pathname === "/" || url.pathname === "/index.html") {
          const headers = new Headers(staticRes.headers);
          headers.set("link", buildDiscoveryLinkHeader(variant));
          response = new Response(staticRes.body, { status: staticRes.status, statusText: staticRes.statusText, headers });
        } else {
          response = staticRes;
        }
      }
    } catch (e) {
      logEvent({
        event: "error",
        variant,
        path: url.pathname,
        method: req.method,
        error: e instanceof Error ? e.message : String(e),
        ms: Date.now() - start,
      });
      response = errResp(e instanceof Error ? e.message : "internal error", 500);
    }

    logEvent({
      event: "req",
      variant,
      method: req.method,
      path: url.pathname,
      status: response.status,
      ms: Date.now() - start,
    });
    return response;
  },
};
