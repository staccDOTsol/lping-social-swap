import { readMint, validateLockMints } from "../core/mint.ts";
import { pickPosition } from "../core/rake.ts";
import {
  ORCA_WHIRLPOOL_PROGRAM_ID,
  SYSTEM_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  ataAddress,
  decodeBase58,
  decodeBase64,
  encodeBase58,
  positionPda,
  tickArrayPda,
  tickArrayStartIndex,
} from "../core/codec.ts";
import {
  FLAGSHIP_WSOL_USDC,
  RAKE_VAULT_PDA,
  type VaultPosMeta,
} from "../core/swap-lock-v2.ts";
import { POPULAR_TOKENS, type OrcaTierConfig } from "../core/tokens.ts";
import type { RawInstruction } from "../core/txv1.ts";
import type {
  JupApiInstruction,
  JupPriceEntry,
  JupQuoteResponse,
  JupSwapInstructionsResponse,
  WhirlpoolSnapshot,
} from "./types.ts";

export const PUBLICNODE_SOLANA_RPC = "https://solana-rpc.publicnode.com";
export const ALT_PUBLIC_SOLANA_RPC = "https://api.mainnet.solana.com";
export const DEFAULT_SOLANA_RPC = "https://api.mainnet-beta.solana.com";
export const HOLOSOL_RPC_URL = "https://holosol.xyz/rpc";
export const HOLOSOL_CLAIM_URL = "https://holosol.xyz/x402/claim";
export const HOLOSOL_TREASURY = "EimgziyPcdpPeQArPdAf1FBLh8G4Mtw8payWdEaXn7cv";
export const HOLOSOL_RIDEALONG_LAMPORTS = 100_000n;
export const HOLOSOL_CREDITS_EST = 60;
export const HOLOSOL_TRIAL_METHODS = new Set<string>([
  "getSlot",
  "getBlockHeight",
  "getLatestBlockhash",
  "getBalance",
  "getAccountInfo",
]);
// The keyless Pocket endpoint is for quote account snapshots only. Keep it
// out of build, broadcast, pooled RPC, receipt and wallet paths.
export const QUOTE_ACCOUNT_RPC = "https://solana.api.pocket.network";
export const DEFAULT_RPC_FALLBACKS = [
  PUBLICNODE_SOLANA_RPC,
  ALT_PUBLIC_SOLANA_RPC,
  DEFAULT_SOLANA_RPC,
] as const;
export const JUP_PRICE_V3_URL = "https://lite-api.jup.ag/price/v3";
export const JUP_QUOTE_V1_URL = "https://lite-api.jup.ag/swap/v1/quote";
export const JUP_SWAP_IX_V1_URL = "https://lite-api.jup.ag/swap/v1/swap-instructions";
export const WSOL_MINT = "So11111111111111111111111111111111111111112";

export const ALLOWED_RPC_METHODS = new Set<string>([
  "getAccountInfo",
  "getMultipleAccounts",
  "getLatestBlockhash",
  "getBalance",
  "getTokenAccountsByOwner",
  "getSignatureStatuses",
  "getTransaction",
  "getSlot",
  "getBlockHeight",
  "getMinimumBalanceForRentExemption",
  "getHealth",
  "getFeeForMessage",
  "simulateTransaction",
  "sendTransaction",
]);

const WHIRLPOOL_LEN = 653;
const PRICE_TTL_MS = 15_000;

interface PriceCache {
  prices: Record<string, number>;
  pricesAsOf: number | null;
  fetchedAt: number;
}

let priceCache: PriceCache = {
  prices: {},
  pricesAsOf: null,
  fetchedAt: 0,
};

export function resetWorkerCachesForTest(): void {
  priceCache = { prices: {}, pricesAsOf: null, fetchedAt: 0 };
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 8_000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchLivePrices(
  extraMints: string[] = [],
  force = false,
): Promise<{ prices: Record<string, number>; pricesAsOf: number | null; stale: boolean }> {
  const now = Date.now();
  const allWanted = new Set<string>([...POPULAR_TOKENS.map((t) => t.mint), ...extraMints]);
  const missingExtra = extraMints.some((m) => !(m in priceCache.prices));

  if (!force && !missingExtra && priceCache.fetchedAt > 0 && now - priceCache.fetchedAt < PRICE_TTL_MS) {
    return {
      prices: { ...priceCache.prices },
      pricesAsOf: priceCache.pricesAsOf,
      stale: false,
    };
  }

  try {
    const ids = [...allWanted].join(",");
    const res = await fetchWithTimeout(`${JUP_PRICE_V3_URL}?ids=${encodeURIComponent(ids)}`, {
      headers: { accept: "application/json" },
    }, 6_000);
    if (!res.ok) {
      throw new Error(`Jupiter price HTTP ${res.status}`);
    }
    const raw = (await res.json()) as Record<string, JupPriceEntry | null>;
    const merged: Record<string, number> = { ...priceCache.prices };
    for (const [mint, entry] of Object.entries(raw)) {
      if (entry && typeof entry.usdPrice === "number" && Number.isFinite(entry.usdPrice) && entry.usdPrice > 0) {
        merged[mint] = entry.usdPrice;
      }
    }
    priceCache = { prices: merged, pricesAsOf: now, fetchedAt: now };
    return { prices: { ...merged }, pricesAsOf: now, stale: false };
  } catch {
    return {
      prices: { ...priceCache.prices },
      pricesAsOf: priceCache.pricesAsOf,
      stale: true,
    };
  }
}

function isRetryableRpcError(code?: number, message?: string): boolean {
  if (code === 401 || code === 402 || code === 403 || code === 429 || code === -32005) {
    return true;
  }
  const msg = (message ?? "").toLowerCase();
  return (
    msg.includes("blocked") ||
    msg.includes("rate limit") ||
    msg.includes("too many requests") ||
    msg.includes("access denied") ||
    msg.includes("unauthorized") ||
    msg.includes("api key")
  );
}

function isRetryableHttpStatus(status: number): boolean {
  return status === 401 || status === 402 || status === 403 || status === 408 || status === 429 || status >= 500;
}

export async function rpcRequest<T>(
  rpcUrls: string | readonly string[],
  method: string,
  params: unknown[],
  timeoutMs = 8_000,
  opts?: {
    extraHeadersByUrl?: (url: string) => Record<string, string>;
    onPaymentRequired?: (url: string) => void;
    validateResult?: (value: unknown) => boolean;
  },
): Promise<T> {
  const candidates = typeof rpcUrls === "string" ? [rpcUrls] : rpcUrls;
  let lastErr: Error | null = null;
  let retriedIndex = false;
  for (let i = 0; i < candidates.length; i++) {
    const rpcUrl = candidates[i]!;
    if (rpcUrl === QUOTE_ACCOUNT_RPC && method !== "getMultipleAccounts" && method !== "getTokenAccountsByOwner") {
      throw new Error("Quote RPC supports account reads only");
    }
    const hasNext = i < candidates.length - 1;
    try {
      const res = await fetchWithTimeout(
        rpcUrl,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(opts?.extraHeadersByUrl ? opts.extraHeadersByUrl(rpcUrl) : {}),
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        },
        timeoutMs,
      );
      if (res.status === 402 && opts?.onPaymentRequired) {
        opts.onPaymentRequired(rpcUrl);
      }
      if (!res.ok) {
        const err = new Error(`RPC ${method} HTTP ${res.status}`);
        if (hasNext && isRetryableHttpStatus(res.status)) {
          lastErr = err;
          continue;
        }
        throw err;
      }
      const data = (await res.json()) as { result?: T; error?: { code?: number; message?: string } };
      if (data.error) {
        // Some public nodes lack the owner index or lag minContextSlot.
        // One fresh read with the same slot floor. Never repeat a rate limit.
        if (rpcUrl === QUOTE_ACCOUNT_RPC && !retriedIndex &&
            (data.error.code === -32010 || data.error.code === -32016)) {
          retriedIndex = true;
          await new Promise(resolve => setTimeout(resolve, 250));
          i--;
          continue;
        }
        const err = new Error(`RPC ${method} error: ${data.error.message ?? JSON.stringify(data.error)}`);
        if (hasNext && isRetryableRpcError(data.error.code, data.error.message)) {
          lastErr = err;
          continue;
        }
        throw err;
      }
      if (opts?.validateResult && !opts.validateResult(data.result)) throw new Error(`Incomplete RPC ${method} result`);
      return data.result as T;
    } catch (e) {
      lastErr = e instanceof Error ? e : new Error(String(e));
      if (!hasNext) throw lastErr;
    }
  }
  throw lastErr ?? new Error(`RPC ${method} failed`);
}

export function makeHolosolRidealongIx(
  user: string,
  lamports: bigint = HOLOSOL_RIDEALONG_LAMPORTS,
): RawInstruction {
  const data = new Uint8Array(12);
  data[0] = 2; // SystemInstruction::Transfer
  data.set(u64LeBytes(lamports), 4);
  return {
    programId: SYSTEM_PROGRAM_ID,
    keys: [
      { address: user, isSigner: true, isWritable: true },
      { address: HOLOSOL_TREASURY, isSigner: false, isWritable: true },
    ],
    data,
  };
}

export async function rpcProxyWithFailover(
  rpcUrls: readonly string[],
  bodyText: string,
  timeoutMs = 8_000,
  extraHeadersByUrl?: (url: string) => Record<string, string>,
  onPaymentRequired?: (url: string) => void,
): Promise<{ status: number; body: string }> {
  let lastStatus = 502;
  let lastBody = JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "all RPC endpoints failed" }, id: 1 });
  for (let i = 0; i < rpcUrls.length; i++) {
    const rpcUrl = rpcUrls[i]!;
    const hasNext = i < rpcUrls.length - 1;
    try {
      const res = await fetchWithTimeout(
        rpcUrl,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(extraHeadersByUrl ? extraHeadersByUrl(rpcUrl) : {}),
          },
          body: bodyText,
        },
        timeoutMs,
      );
      if (res.status === 402 && onPaymentRequired) {
        onPaymentRequired(rpcUrl);
      }
      const text = await res.text();
      if (hasNext && isRetryableHttpStatus(res.status)) {
        lastStatus = res.status;
        lastBody = text;
        continue;
      }
      if (hasNext) {
        try {
          const parsed = JSON.parse(text) as { error?: { code?: number; message?: string } };
          if (parsed?.error && isRetryableRpcError(parsed.error.code, parsed.error.message)) {
            lastStatus = res.status;
            lastBody = text;
            continue;
          }
        } catch {
          // non-JSON response from upstream; let failover handle if status wasn't ok
        }
      }
      return { status: res.status, body: text };
    } catch (e) {
      lastStatus = 504;
      lastBody = JSON.stringify({
        jsonrpc: "2.0",
        error: { code: -32000, message: e instanceof Error ? e.message : "RPC proxy timeout" },
        id: 1,
      });
      if (!hasNext) break;
    }
  }
  return { status: lastStatus, body: lastBody };
}

export interface RpcAccountInfo {
  owner: string;
  data: [string, string] | string;
  lamports: number;
}

function readU16Le(b: Uint8Array, off: number): number {
  return b[off]! | (b[off + 1]! << 8);
}

function readI32Le(b: Uint8Array, off: number): number {
  return new DataView(b.buffer, b.byteOffset + off, 4).getInt32(0, true);
}

function readU128Le(b: Uint8Array, off: number): bigint {
  let out = 0n;
  for (let i = 15; i >= 0; i--) {
    out = (out << 8n) | BigInt(b[off + i]!);
  }
  return out;
}

export function decodeWhirlpoolAccount(address: string, acct: RpcAccountInfo | null): WhirlpoolSnapshot {
  if (!acct || acct.owner !== ORCA_WHIRLPOOL_PROGRAM_ID) {
    return { exists: false, address };
  }
  const b64 = Array.isArray(acct.data) ? acct.data[0] : acct.data;
  if (!b64) return { exists: false, address };
  let bytes: Uint8Array;
  try {
    bytes = decodeBase64(b64);
  } catch {
    return { exists: false, address };
  }
  if (bytes.length !== WHIRLPOOL_LEN || ![63,149,209,12,225,128,99,9].every((v,i) => bytes[i] === v)) {
    return { exists: false, address };
  }
  return {
    exists: true,
    address,
    config: encodeBase58(bytes.subarray(8, 40)),
    tickSpacing: readU16Le(bytes, 41),
    sqrtPriceX64: readU128Le(bytes, 65).toString(),
    tickCurrent: readI32Le(bytes, 81),
    mintA: encodeBase58(bytes.subarray(101, 133)),
    vaultA: encodeBase58(bytes.subarray(133, 165)),
    mintB: encodeBase58(bytes.subarray(181, 213)),
    vaultB: encodeBase58(bytes.subarray(213, 245)),
  };
}

export async function fetchWhirlpoolSnapshot(
  rpcUrls: string | readonly string[],
  whirlpoolAddress: string,
): Promise<WhirlpoolSnapshot> {
  try {
    const res = await rpcRequest<{ value: RpcAccountInfo | null }>(
      rpcUrls,
      "getAccountInfo",
      [whirlpoolAddress, { encoding: "base64", commitment: "confirmed" }],
      5_000,
    );
    return decodeWhirlpoolAccount(whirlpoolAddress, res?.value ?? null);
  } catch {
    return { exists: false, address: whirlpoolAddress };
  }
}

export async function fetchMultipleAccountsSafe(
  rpcUrls: string | readonly string[],
  addresses: string[],
): Promise<Array<RpcAccountInfo | null>> {
  if (addresses.length === 0) return [];
  try {
    const res = await rpcRequest<{ value: Array<RpcAccountInfo | null> }>(
      rpcUrls,
      "getMultipleAccounts",
      [addresses, { encoding: "base64", commitment: "confirmed" }],
      6_000,
    );
    if (Array.isArray(res?.value) && res.value.length === addresses.length) {
      return res.value;
    }
  } catch {
    // Graceful null fallback
  }
  return addresses.map(() => null);
}

export function resolveTokenProgramFromAccount(
  acct: RpcAccountInfo | null,
  fallback: "spl" | "token22" = "spl",
): string {
  if (acct?.owner === TOKEN_2022_PROGRAM_ID) return TOKEN_2022_PROGRAM_ID;
  if (acct?.owner === TOKEN_PROGRAM_ID) return TOKEN_PROGRAM_ID;
  return fallback === "token22" ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
}

export async function fetchJupiterQuote(params: {
  inputMint: string;
  outputMint: string;
  amount: bigint;
  slippageBps: number;
  onlyDirectRoutes?: boolean;
  maxAccounts?: number;
  excludeDexes?: readonly string[];
}): Promise<JupQuoteResponse> {
  const qs = new URLSearchParams({
    inputMint: params.inputMint,
    outputMint: params.outputMint,
    amount: params.amount.toString(),
    slippageBps: String(params.slippageBps),
    restrictIntermediateTokens: "true",
    maxAccounts: String(params.maxAccounts ?? 20),
  });
  if (params.onlyDirectRoutes) {
    qs.set("onlyDirectRoutes", "true");
  }
  if (params.excludeDexes?.length) qs.set("excludeDexes", params.excludeDexes.join(","));
  const res = await fetchWithTimeout(
    `${JUP_QUOTE_V1_URL}?${qs.toString()}`,
    { headers: { accept: "application/json" } },
    7_000,
  );
  const body = (await res.json()) as JupQuoteResponse;
  if (!res.ok || body.error || !body.outAmount) {
    throw new Error(body.error || `Jupiter quote failed (${res.status})`);
  }
  if (body.inputMint !== params.inputMint || body.outputMint !== params.outputMint ||
      body.inAmount !== params.amount.toString() || body.swapMode !== "ExactIn" ||
      body.slippageBps !== params.slippageBps || !/^[1-9]\d*$/.test(body.otherAmountThreshold) ||
      !/^[1-9]\d*$/.test(body.outAmount) || BigInt(body.otherAmountThreshold) > BigInt(body.outAmount) ||
      BigInt(body.otherAmountThreshold) < BigInt(body.outAmount) * BigInt(10_000 - params.slippageBps) / 10_000n) {
    throw new Error("Jupiter quote does not match the requested swap");
  }
  return body;
}

export async function fetchJupiterQuoteBestFit(params: {
  inputMint: string;
  outputMint: string;
  amount: bigint;
  slippageBps: number;
}): Promise<JupQuoteResponse> {
  try {
    return await fetchJupiterQuote({
      ...params,
      onlyDirectRoutes: true,
      maxAccounts: 20,
    });
  } catch {
    return await fetchJupiterQuote({
      ...params,
      onlyDirectRoutes: false,
      maxAccounts: 24,
    });
  }
}

export async function fetchJupiterSwapInstructions(
  quoteResponse: JupQuoteResponse,
  userPublicKey: string,
): Promise<JupSwapInstructionsResponse> {
  const res = await fetchWithTimeout(
    JUP_SWAP_IX_V1_URL,
    {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        quoteResponse,
        userPublicKey,
        wrapAndUnwrapSol: true,
        useSharedAccounts: false,
        dynamicComputeUnitLimit: false,
        skipUserAccountsRpcCalls: true,
      }),
    },
    8_000,
  );
  const body = (await res.json()) as JupSwapInstructionsResponse;
  if (!res.ok || body.error || !body.swapInstruction) {
    throw new Error(body.error || `Jupiter swap-instructions failed (${res.status})`);
  }
  return body;
}

export function jupIxToRaw(ix: JupApiInstruction): RawInstruction {
  return {
    programId: ix.programId,
    keys: ix.accounts.map((a) => ({
      address: a.pubkey,
      isSigner: Boolean(a.isSigner),
      isWritable: Boolean(a.isWritable),
    })),
    data: decodeBase64(ix.data),
  };
}

export function extractRouteLabels(quote: JupQuoteResponse): string[] {
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const leg of quote.routePlan ?? []) {
    const label = leg.swapInfo?.label?.trim();
    if (label && !seen.has(label)) {
      seen.add(label);
      labels.push(label);
    }
  }
  return labels;
}

function u64LeBytes(v: bigint): Uint8Array {
  const out = new Uint8Array(8);
  let x = v;
  for (let i = 0; i < 8; i++) {
    out[i] = Number(x & 0xffn);
    x >>= 8n;
  }
  return out;
}

function readU64Le(bytes: Uint8Array, off: number): bigint {
  let out = 0n;
  for (let i = 7; i >= 0; i--) {
    out = (out << 8n) | BigInt(bytes[off + i]!);
  }
  return out;
}

/**
 * Ensures wrapped SOL input ATA receives the FULL `grossIn` lamports (not just `swapIn`).
 * Jupiter's setupInstructions only wraps `swapIn` because Jupiter is unaware of `inLock.total`.
 */
export function ensureWsolWrapCoversGrossIn(
  setupIxs: RawInstruction[],
  user: string,
  userWsolAta: string,
  grossIn: bigint,
  inLockTotal: bigint,
): RawInstruction[] {
  if (inLockTotal <= 0n) return setupIxs;

  let bumped = false;
  const out = setupIxs.map((ix) => {
    if (
      !bumped &&
      ix.programId === SYSTEM_PROGRAM_ID &&
      ix.data.length === 12 &&
      ix.data[0] === 2 &&
      ix.data[1] === 0 &&
      ix.data[2] === 0 &&
      ix.data[3] === 0 &&
      ix.keys.length >= 2 &&
      ix.keys[0]?.address === user &&
      ix.keys[1]?.address === userWsolAta
    ) {
      const currentLamports = readU64Le(ix.data, 4);
      const target = currentLamports < grossIn ? grossIn : currentLamports + inLockTotal;
      const newData = new Uint8Array(12);
      newData.set(ix.data.subarray(0, 4), 0);
      newData.set(u64LeBytes(target), 4);
      bumped = true;
      return { ...ix, data: newData };
    }
    return ix;
  });

  if (!bumped) {
    const xferData = new Uint8Array(12);
    xferData[0] = 2; // SystemInstruction::Transfer
    xferData.set(u64LeBytes(inLockTotal), 4);
    out.push(
      {
        programId: SYSTEM_PROGRAM_ID,
        keys: [
          { address: user, isSigner: true, isWritable: true },
          { address: userWsolAta, isSigner: false, isWritable: true },
        ],
        data: xferData,
      },
      {
        programId: TOKEN_PROGRAM_ID,
        keys: [{ address: userWsolAta, isSigner: false, isWritable: true }],
        data: Uint8Array.of(17), // SyncNative
      },
    );
  }
  return out;
}

export interface ParsedSwapLockIx {
  tag: 1 | 3;
  inBps: number;
  outBps: number;
  flags: number;
  grossIn: bigint;
  minOut: bigint;
  userAtaInIdx: number;
  userAtaOutIdx: number;
  whirlpoolIdx: number | null;
  mintAIdx: number | null;
  mintBIdx: number | null;
}

/**
 * Minimal decoder for verified on-chain `swap_and_lock` (tag 1) and
 * `swap_and_lock_v2` (tag 3) instruction data.
 */
export function parseSwapAndLockIxData(dataB58: string): ParsedSwapLockIx | null {
  let b: Uint8Array;
  try {
    b = decodeBase58(dataB58);
  } catch {
    return null;
  }
  if (b.length < 23 || (b[0] !== 1 && b[0] !== 3)) return null;
  const tag = b[0] as 1 | 3;
  let pos = 1;
  const inBps = b[pos++]!;
  const outBps = b[pos++]!;
  const flags = b[pos++]!;
  const grossIn = readU64Le(b, pos); pos += 8;
  const minOut = readU64Le(b, pos); pos += 8;
  const userAtaInIdx = b[pos++]!;
  const userAtaOutIdx = b[pos++]!;
  const stepCount = b[pos++]!;
  if (stepCount === 0 || stepCount > 4) return null;

  for (let s = 0; s < stepCount; s++) {
    if (pos + 2 > b.length) return null;
    pos += 1; // program
    const acctLen = b[pos++]!;
    pos += acctLen;
    if (pos + 2 > b.length) return null;
    const dataLen = readU16Le(b, pos); pos += 2;
    pos += dataLen;
    if (pos + 1 > b.length) return null;
    const patchCount = b[pos++]!;
    pos += patchCount * 22;
    if (pos + 1 > b.length) return null;
    pos += 1; // fee_flag
    if (pos > b.length) return null;
  }

  let whirlpoolIdx: number | null = null;
  let mintAIdx: number | null = null;
  let mintBIdx: number | null = null;
  if (tag === 1 && (inBps > 0 || outBps > 0)) {
    if (pos + 38 > b.length) return null;
    whirlpoolIdx = b[pos + 3]!; // OrcaCommon index 3 = whirlpool
    mintAIdx = b[pos + 5]!;
    mintBIdx = b[pos + 6]!;
  } else if (tag === 3 && (inBps > 0 || outBps > 0 || (flags & 0x08) !== 0)) {
    if (pos + 17 > b.length) return null;
    whirlpoolIdx = b[pos + 2]!; // OrcaCommonV2 index 2 = whirlpool
    mintAIdx = b[pos + 3]!;
    mintBIdx = b[pos + 4]!;
  }

  return {
    tag,
    inBps,
    outBps,
    flags,
    grossIn,
    minOut,
    userAtaInIdx,
    userAtaOutIdx,
    whirlpoolIdx,
    mintAIdx,
    mintBIdx,
  };
}

export function parseLegsMaskFromLogs(logs: readonly string[] | null | undefined): number | undefined {
  if (!Array.isArray(logs)) return undefined;
  for (const line of logs) {
    const m = /lp_zap:v2:legs=(\d+)/.exec(line);
    if (m && m[1]) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n >= 0 && n <= 255) return n;
    }
  }
  return undefined;
}

const ALT_CACHE_TTL_MS = 60_000;
const altCache = new Map<string, { addresses: string[]; fetchedAt: number }>();

export async function fetchAltAddresses(
  rpcUrls: readonly string[],
  altAddress: string,
): Promise<string[]> {
  const now = Date.now();
  const cached = altCache.get(altAddress);
  if (cached && now - cached.fetchedAt < ALT_CACHE_TTL_MS) {
    return cached.addresses;
  }
  try {
    const res = await rpcRequest<{ value: RpcAccountInfo | null }>(
      rpcUrls,
      "getAccountInfo",
      [altAddress, { encoding: "base64", commitment: "confirmed" }],
      5_000,
    );
    const b64 = Array.isArray(res?.value?.data) ? res.value.data[0] : res?.value?.data;
    if (!b64) return cached?.addresses ?? [];
    const bytes = decodeBase64(b64);
    // Solana AddressLookupTable header is 56 bytes, followed by N * 32-byte pubkeys.
    if (bytes.length < 56 || (bytes.length - 56) % 32 !== 0) {
      return cached?.addresses ?? [];
    }
    const addresses: string[] = [];
    for (let o = 56; o < bytes.length; o += 32) {
      addresses.push(encodeBase58(bytes.subarray(o, o + 32)));
    }
    altCache.set(altAddress, { addresses, fetchedAt: now });
    return addresses;
  } catch {
    return cached?.addresses ?? [];
  }
}

interface FrozenOrcaPos {
  posMint: string;
  pos: string;
  posAta: string;
  whirlpool: string;
  tickLower: number;
  tickUpper: number;
}

const D_POSITION_ACCOUNT = [170, 188, 143, 228, 122, 64, 247, 208];

function toVaultPosMeta(p: FrozenOrcaPos, tickSpacing: number): VaultPosMeta {
  const startLo = tickArrayStartIndex(p.tickLower, tickSpacing);
  const startHi = tickArrayStartIndex(p.tickUpper, tickSpacing);
  return {
    posMint: p.posMint,
    pos: p.pos,
    posAta: p.posAta,
    tickLower: p.tickLower,
    tickUpper: p.tickUpper,
    startLo,
    startHi,
    taLo: tickArrayPda(p.whirlpool, startLo),
    taHi: tickArrayPda(p.whirlpool, startHi),
  };
}

// Missing accounts and an unavailable RPC have different meanings. Never
// recommend paying for a new bucket when discovery was incomplete.
export async function confirmedAccounts(rpcUrls: readonly string[], addresses: string[], minContextSlot?: number) {
  const res = await rpcRequest<{ context: {slot: number}; value: Array<RpcAccountInfo | null> }>(
    rpcUrls, "getMultipleAccounts",
    [addresses, { encoding: "base64", commitment: "confirmed", minContextSlot }], 6000, {
      validateResult: (value) => {
        const x = value as {context?: {slot?: number}; value?: unknown[]};
        return Number.isSafeInteger(x?.context?.slot) && x!.context!.slot! >= (minContextSlot ?? 0)
          && Array.isArray(x.value) && x.value.length === addresses.length;
      },
    },
  );
  if (!Number.isSafeInteger(res?.context?.slot) || res.context.slot < (minContextSlot ?? 0) ||
      !Array.isArray(res.value) || res.value.length !== addresses.length) {
    throw new Error("Incomplete account snapshot");
  }
  return res;
}

type PositionKey = Pick<FrozenOrcaPos, "posMint" | "posAta" | "pos">;

function frozenCandidate(owner: string, pubkey: string, account: RpcAccountInfo): PositionKey | null {
  if (account.owner !== TOKEN_2022_PROGRAM_ID) return null;
  const d = decodeBase64(Array.isArray(account.data) ? account.data[0] : account.data);
  if (d.length < 165 || (d.length > 165 && d[165] !== 2) ||
      d[108] !== 2 || readU64Le(d, 64) !== 1n || encodeBase58(d.subarray(32, 64)) !== owner) return null;
  const posMint = encodeBase58(d.subarray(0, 32));
  if (pubkey !== ataAddress(owner, posMint, TOKEN_2022_PROGRAM_ID)) return null;
  return { posMint, posAta: pubkey, pos: positionPda(posMint) };
}

function verifiedPosition(c: PositionKey, info: RpcAccountInfo | null, whirlpool: string): FrozenOrcaPos | null {
  if (!info || info.owner !== ORCA_WHIRLPOOL_PROGRAM_ID) return null;
  const d = decodeBase64(Array.isArray(info.data) ? info.data[0] : info.data);
  if (d.length !== 216 || !D_POSITION_ACCOUNT.every((v, k) => d[k] === v) ||
      encodeBase58(d.subarray(8, 40)) !== whirlpool ||
      encodeBase58(d.subarray(40, 72)) !== c.posMint) return null;
  return { ...c, whirlpool, tickLower: readI32Le(d, 88), tickUpper: readI32Le(d, 92) };
}

// A public quote may verify specific positions against the very same
// confirmed account batch as the live pool. This never establishes that
// no other position exists. Builds still require full owner discovery.
function directQuotePositions(accounts: Array<RpcAccountInfo | null>, whirlpool: string,
  tick: number, spacing: number, inIsA: boolean, needIn: boolean, needOut: boolean) {
  const found: FrozenOrcaPos[] = [];
  for (const [i, ref] of [FLAGSHIP_WSOL_USDC.rakeA, FLAGSHIP_WSOL_USDC.rakeB, FLAGSHIP_WSOL_USDC.rakeBReplacement].entries()) {
    const ata = accounts[i * 2];
    const candidate = ata && frozenCandidate(RAKE_VAULT_PDA, ref.posAta, ata);
    if (!candidate || candidate.pos !== ref.pos) continue;
    const hit = verifiedPosition(candidate, accounts[i * 2 + 1], whirlpool);
    if (hit) found.push(hit);
  }
  const select = (isA: boolean) => {
    const hit = pickPosition(found, tick, spacing, isA);
    return hit && toVaultPosMeta(hit, spacing);
  };
  return { rakeIn: needIn ? select(inIsA) : null, rakeOut: needOut ? select(!inIsA) : null,
    userIn: null, userOut: null, userPositionsVerified: false };
}

export async function discoverFrozenOrcaPositions(
  rpcUrls: readonly string[], owner: string, whirlpool: string, minContextSlot?: number,
): Promise<FrozenOrcaPos[]> {
  const res = await rpcRequest<{
    context: { slot: number }; value: Array<{ pubkey: string; account: RpcAccountInfo }>;
  }>(rpcUrls, "getTokenAccountsByOwner", [
    owner, { programId: TOKEN_2022_PROGRAM_ID },
    { encoding: "base64", commitment: "confirmed", minContextSlot, dataSlice: { offset: 0, length: 166 } },
  ], 5000);
  if (!Array.isArray(res?.value) || !Number.isSafeInteger(res.context?.slot) ||
      res.context.slot < (minContextSlot ?? 0)) throw new Error("Incomplete token account snapshot");

  const candidates = res.value.flatMap(({pubkey, account}) => {
    const hit = frozenCandidate(owner, pubkey, account);
    return hit ? [hit] : [];
  });

  const found: FrozenOrcaPos[] = [];
  // getMultipleAccounts accepts at most 100 keys. A valid replacement can
  // appear after any number of NFTs belonging to other pools.
  for (let base = 0; base < candidates.length; base += 100) {
    const batch = candidates.slice(base, base + 100);
    const { value } = await confirmedAccounts(rpcUrls, batch.map(c => c.pos), res.context.slot);
    for (const [i, c] of batch.entries()) {
      const hit = verifiedPosition(c, value[i], whirlpool);
      if (hit) found.push(hit);
    }
  }
  return found;
}

export async function resolveRakeAndUserPositions(params: {
  rpcUrls: readonly string[];
  user?: string;
  whirlpool: string;
  tickCurrent: number;
  tickSpacing: number;
  inIsA: boolean;
  needIn: boolean;
  needOut: boolean;
  minContextSlot?: number;
  allowUnverifiedUser?: boolean;
}): Promise<{
  userPositionsVerified: boolean;
  rakeIn: VaultPosMeta | null;
  rakeOut: VaultPosMeta | null;
  userIn: VaultPosMeta | null;
  userOut: VaultPosMeta | null;
}> {
  const { rpcUrls, user, whirlpool, tickCurrent, tickSpacing, needIn, needOut, inIsA, minContextSlot } = params;
  let userPositionsVerified = Boolean(user);
  const [rakes, users] = await Promise.all([
    discoverFrozenOrcaPositions(rpcUrls, RAKE_VAULT_PDA, whirlpool, minContextSlot),
    user ? discoverFrozenOrcaPositions(rpcUrls, user, whirlpool, minContextSlot).catch(error => {
      if (!params.allowUnverifiedUser) throw error;
      userPositionsVerified = false;
      return [];
    }) : [],
  ]);
  const select = (positions: FrozenOrcaPos[], isA: boolean) => {
    const hit = pickPosition(positions, tickCurrent, tickSpacing, isA);
    return hit && toVaultPosMeta(hit, tickSpacing);
  };
  return {
    userPositionsVerified,
    rakeIn: needIn ? select(rakes, inIsA) : null,
    rakeOut: needOut ? select(rakes, !inIsA) : null,
    userIn: needIn ? select(users, inIsA) : null,
    userOut: needOut ? select(users, !inIsA) : null,
  };
}

export function decodeMint(account: RpcAccountInfo | null, address = "") {
  const token = readMint(address, account);
  return { ...token, program: account!.owner };
}

// Quotes and builds must use the same pool, mints, side and range checks.
// An RPC error must never be interpreted as permission to create a pool.
export async function lockState(params: {
  rpcUrls: readonly string[];
  whirlpool: string;
  tier: OrcaTierConfig;
  mintA: string;
  mintB: string;
  inIsA: boolean;
  inBps: number;
  outBps: number;
  user?: string;
  quoteOnly?: boolean;
}) {
  const { rpcUrls, whirlpool, tier, mintA, mintB, inIsA, inBps, outBps, user } = params;
  const directKeys = params.quoteOnly && whirlpool === FLAGSHIP_WSOL_USDC.whirlpool && (inBps || outBps)
    ? [FLAGSHIP_WSOL_USDC.rakeA, FLAGSHIP_WSOL_USDC.rakeB, FLAGSHIP_WSOL_USDC.rakeBReplacement].flatMap(p => [p.posAta, p.pos]) : [];
  const { context, value: [pool, a, b, ...direct] } =
    await confirmedAccounts(rpcUrls, [whirlpool, mintA, mintB, ...directKeys]);
  const tokenA = decodeMint(a, mintA);
  const tokenB = decodeMint(b, mintB);
  validateLockMints(inIsA ? tokenA : tokenB, inIsA ? tokenB : tokenA, inBps, outBps);
  const wpSnap = decodeWhirlpoolAccount(whirlpool, pool);
  const needsLock = inBps > 0 || outBps > 0;
  if (needsLock) {
    if (wpSnap.exists) {
      if (wpSnap.config !== tier.config || wpSnap.tickSpacing !== tier.tickSpacing ||
          wpSnap.mintA !== mintA || wpSnap.mintB !== mintB || wpSnap.tickCurrent === undefined ||
          !wpSnap.vaultA || !wpSnap.vaultB) throw new Error("Whirlpool pair or tier changed");
    } else if (whirlpool === FLAGSHIP_WSOL_USDC.whirlpool || pool !== null) {
      throw new Error("Invalid Whirlpool account");
    }
  }
  let directOnly = false;
  const posDiscovery = needsLock && wpSnap.exists
    ? await resolveRakeAndUserPositions({
        rpcUrls, user, whirlpool, tickCurrent: wpSnap.tickCurrent!, tickSpacing: tier.tickSpacing,
        inIsA, needIn: inBps > 0, needOut: outBps > 0, minContextSlot: context.slot,
        allowUnverifiedUser: params.quoteOnly === true,
      }).catch(error => {
        if (!directKeys.length) throw error;
        directOnly = true;
        return directQuotePositions(direct, whirlpool, wpSnap.tickCurrent!, tier.tickSpacing, inIsA, inBps > 0, outBps > 0);
      })
    : { rakeIn: null, rakeOut: null, userIn: null, userOut: null, userPositionsVerified: false };
  const rakePositionsReady = {
    in: inBps === 0 || Boolean(posDiscovery.rakeIn),
    out: outBps === 0 || Boolean(posDiscovery.rakeOut),
  };
  const [input, output] = inIsA ? [tokenA, tokenB] : [tokenB, tokenA];
  return {
    snapshotSlot: context.slot, wpSnap, posDiscovery, rakePositionsReady, needsLock, directOnly,
    setupRequired: !rakePositionsReady.in || !rakePositionsReady.out,
    inTokenProgram: input.program, outTokenProgram: output.program,
    inDec: input.decimals, outDec: output.decimals,
  };
}
