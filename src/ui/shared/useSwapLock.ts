import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AddressLookupTableAccount, Keypair, VersionedTransaction } from "@solana/web3.js";
import {
  DEFAULT_TIER,
  POPULAR_TOKENS,
  VERIFIED_12NQ_TIERS,
  findToken,
  type OrcaTierConfig,
  type TokenInfo,
} from "../../core/tokens.ts";
import {
  LP_ZAP_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  ORCA_FEE_AUTHORITY_12NQ,
  ORCA_WHIRLPOOL_PROGRAM_ID,
  RAKE_RECIPIENT_331N,
  decodeBase64,
  encodeBase64,
  encodeBase58,
  shortAddr,
} from "../../core/codec.ts";
import { decodeMint, type RpcAccountInfo } from "../../worker/solana.ts";
import { STATIC_ALT_ADDRESS } from "../../core/swap-lock-v2.ts";
import { verifySwapInstruction, type SwapIntent } from "./swapWire.ts";
import { readPreview } from "./preview.ts";
import { V1_MAX_TX_BYTES } from "../../core/txv1.ts";
import { readSimulation, selectSwapWire, type SimulationValue } from "./swapPreflight.ts";

export {
  POPULAR_TOKENS,
  VERIFIED_12NQ_TIERS,
  DEFAULT_TIER,
  LP_ZAP_PROGRAM_ID,
  ORCA_FEE_AUTHORITY_12NQ,
  RAKE_RECIPIENT_331N,
  shortAddr,
};
export type { TokenInfo, OrcaTierConfig };

export type Variant = "jup" | "vault" | "arena";
export type TxStatus =
  | "idle"
  | "building"
  | "signing"
  | "confirming"
  | "confirmed"
  | "previewed"
  | "error";

export interface LeaderRow {
  wallet: string;
  usdLocked: number;
  rakeUsd: number;
  lockCount: number;
  streakDays: number;
  lastLockTs: number;
}

export interface LockReceipt {
  sig: string;
  wallet: string;
  inMint: string;
  outMint: string;
  inSymbol: string;
  outSymbol: string;
  inLockAtomic: string;
  outLockAtomic: string;
  inRakeAtomic: string;
  outRakeAtomic: string;
  usdLocked: number;
  inBps: number;
  outBps: number;
  whirlpool: string;
  tierId: string;
  slot: number;
  ts: number;
  variant: string;
  legsMask?: number;
}

export interface RpcPoolStats {
  poolSessionsActive: number;
  poolCreditsAdded: number;
  lastFundedAt: number | null;
}

export interface AppState {
  ok: boolean;
  variant: Variant;
  prices: Record<string, number>;
  pricesAsOf: number | null;
  stale: boolean;
  orca12Nq: {
    authority: string;
    configsIndexed: number;
    configsLive: number;
    poolsIndexed: number;
    activePools: number;
    tiers: readonly OrcaTierConfig[];
  };
  hub: {
    totalLockedUsd: number;
    totalRakeUsd: number;
    totalLocks: number;
    uniqueSavers: number;
    leaderboard: LeaderRow[];
    recentLocks: LockReceipt[];
    rpcPool?: RpcPoolStats;
  };
  tokens: readonly TokenInfo[];
  constants: {
    lpZapProgram: string;
    whirlpoolProgram: string;
    orcaAuthority: string;
    rakeRecipient: string;
    defaultInBps: number;
    defaultOutBps: number;
    txVersion: number;
    maxTxBytes: number;
    maxAccounts: number;
  };
}

export interface LockLegQuote {
  bps: number;
  total: string;
  userSave: string;
  rake331n: string;
  usdTotal: number;
}

export interface QuoteResult {
  ok: boolean;
  source: string;
  inputMint: string;
  outputMint: string;
  grossIn: string;
  swapIn: string;
  expectedSwapOut: string;
  otherAmountThreshold: string;
  priceImpactPct: number;
  routeLabels: string[];
  inLock: LockLegQuote;
  outLock: LockLegQuote;
  netUserOut: string;
  tier: OrcaTierConfig;
  whirlpool: string;
  poolExists: boolean;
  setupRequired?: boolean;
  rakePositionsReady?: { in: boolean; out: boolean };
  tickCurrent: number | null;
  inRange: { tickLower: number; tickUpper: number } | null;
  outRange: { tickLower: number; tickUpper: number } | null;
  estimatedRentLamports: string;
  positionCount: number;
  estimatedTxBytes: number;
  txVersion: 1;
  pricesAsOf: number | null;
  quoteTs: number;
}

export interface SimulationSummary {
  attempted: boolean;
  ok: boolean;
  err: string | null;
  unitsConsumed: number | null;
  logs: string[];
  fee?: number;
}

export interface BuiltTxEntry {
  role: "setup" | "swap_lock";
  format: "v1" | "v0";
  wireBase64: string;
  bytesLength: number;
  accountCount: number;
  exceedsLimit: boolean;
  exceedsAccountLimit: boolean;
  requiredEphemeralSigners: Array<string | { pubkey: string; role: string }>;
}

export interface BuildTxResult {
  ok: boolean;
  txVersion?: number;
  format?: "v1" | "v0";
  wireBase64: string;
  v1WireBase64?: string | null;
  v0WireBase64?: string | null;
  altAddress?: string | null;
  txs?: BuiltTxEntry[];
  v0Txs?: BuiltTxEntry[];
  setupRequired?: boolean;
  setupPlan?: { side: "A" | "B"; leg: "in" | "out" }[];
  inputMint?: string;
  outputMint?: string;
  snapshotSlot?: number;
  error?: string;
  detail?: string;
  txBytesLength: number;
  v1BytesLength?: number | null;
  v0BytesLength?: number | null;
  accountCount: number;
  exceedsV1Limit: boolean;
  exceedsV0Limit?: boolean;
  exceedsAccountLimit: boolean;
  poolExists: boolean;
  rakePositionsReady?: { in: boolean; out: boolean };
  reusedPositions?: { in: string | null; out: string | null };
  legsMask?: number;
  whirlpool: string;
  rakeVault?: string;
  requiredEphemeralSigners: Array<string | { pubkey: string; role: string }>;
  routeLabels?: string[];
  breakdown?: {
    grossIn: string;
    tier?: string;
    expectedSwapOut?: string;
    inLock?: LockLegQuote;
    outLock?: LockLegQuote;
    netUserOut?: string;
    minOut?: string;
  };
  disclosure?: Record<string, unknown>;
  simulation?: SimulationSummary;
  signature?: string;
  slot?: number;
  explorerUrl?: string;
  holosolClaim?: { ok: boolean; pooled?: boolean; sessionUrl?: string; error?: string };
  walletSupportNote?: string;
  isPreviewOnly?: boolean;
}

export interface SwapLockHook {
  variant: Variant;
  state: AppState;
  inToken: TokenInfo;
  outToken: TokenInfo;
  inMint: string;
  outMint: string;
  amountUi: string;
  inBps: number;
  outBps: number;
  slippageBps: number;
  tierId: string;
  setInMint: (mint: string) => void;
  setOutMint: (mint: string) => void;
  setAmountUi: (v: string) => void;
  setInBps: (v: number) => void;
  setOutBps: (v: number) => void;
  setSlippageBps: (v: number) => void;
  setTierId: (id: string) => void;
  flipPair: () => void;
  quote: QuoteResult | null;
  quoteLoading: boolean;
  quoteError: string | null;
  refreshQuote: () => void;
  wallet: string | null;
  preview: ReturnType<typeof readPreview>;
  walletName: string | null;
  walletAvailable: boolean;
  txModeLabel: string;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  walletError: string | null;
  txStatus: TxStatus;
  lastTxResult: BuildTxResult | null;
  lastError: string | null;
  executeSwapAndLock: () => Promise<void>;
  shareOnXUrl: (customText?: string) => string;
}

const SOL_MINT = POPULAR_TOKENS[0].mint;
const USDC_MINT = POPULAR_TOKENS[1].mint;

const VARIANT_URLS: Record<Variant, string> = {
  jup: "https://jup.lping.fun",
  vault: "https://vault.lping.fun",
  arena: "https://arena.lping.fun",
};

const PKCS8_ED25519_PREFIX = Uint8Array.from([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06,
  0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
]);

// --- Formatters & parsers (pure bigint where atomic) ---

export function fmtUnits(raw: string | bigint, decimals: number, maxFrac = 4): string {
  let n: bigint;
  try {
    n = typeof raw === "bigint" ? raw : BigInt(raw || "0");
  } catch {
    return "0";
  }
  const neg = n < 0n;
  const abs = neg ? -n : n;
  const dec = Math.max(0, Math.min(18, Math.floor(decimals)));
  const base = 10n ** BigInt(dec);
  const whole = abs / base;
  const fracRaw = abs % base;

  const wholeStr = whole.toLocaleString("en-US");
  if (dec === 0 || maxFrac <= 0 || fracRaw === 0n) {
    return neg ? `-${wholeStr}` : wholeStr;
  }

  let fracStr = fracRaw.toString().padStart(dec, "0").slice(0, maxFrac);
  fracStr = fracStr.replace(/0+$/, "");
  if (!fracStr) {
    if (whole === 0n && abs > 0n) {
      return `${neg ? "-" : ""}<0.${"0".repeat(Math.max(0, maxFrac - 1))}1`;
    }
    return neg ? `-${wholeStr}` : wholeStr;
  }
  return `${neg ? "-" : ""}${wholeStr}.${fracStr}`;
}

export function fmtUsd(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n) || n === 0) {
    return "$0.00";
  }
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (abs < 0.0001) return `${sign}<$0.0001`;
  if (abs < 0.01) return `${sign}$${abs.toFixed(4)}`;
  return `${sign}$${abs.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function fmtBpsPct(bps: number): string {
  const clamped = Math.max(0, Math.min(255, Math.round(Number.isFinite(bps) ? bps : 0)));
  return `${(clamped / 100).toFixed(2)}%`;
}

export function parseUiAmount(str: string, decimals: number): bigint {
  const clean = str.trim().replace(/,/g, "");
  if (!clean || clean.startsWith("-")) return 0n;
  const match = /^(\d*)(?:\.(\d*))?$/.exec(clean);
  if (!match) return 0n;
  const wholePart = match[1] || "0";
  const fracPart = match[2] || "";
  if (!match[1] && !match[2]) return 0n;
  const dec = Math.max(0, Math.min(18, Math.floor(decimals)));
  if (/[1-9]/.test(fracPart.slice(dec))) return 0n;
  const fracPadded = (fracPart + "0".repeat(dec)).slice(0, dec);
  try {
    return BigInt(wholePart + fracPadded);
  } catch {
    return 0n;
  }
}

function makeInitialState(variant: Variant): AppState {
  return {
    ok: true,
    variant,
    prices: {},
    pricesAsOf: null,
    stale: true,
    orca12Nq: {
      authority: ORCA_FEE_AUTHORITY_12NQ,
      configsIndexed: 384,
      configsLive: 382,
      poolsIndexed: 1832,
      activePools: 207,
      tiers: VERIFIED_12NQ_TIERS,
    },
    hub: {
      totalLockedUsd: 0,
      totalRakeUsd: 0,
      totalLocks: 0,
      uniqueSavers: 0,
      leaderboard: [],
      recentLocks: [],
      rpcPool: { poolSessionsActive: 0, poolCreditsAdded: 0, lastFundedAt: null },
    },
    tokens: POPULAR_TOKENS,
    constants: {
      lpZapProgram: LP_ZAP_PROGRAM_ID,
      whirlpoolProgram: ORCA_WHIRLPOOL_PROGRAM_ID,
      orcaAuthority: ORCA_FEE_AUTHORITY_12NQ,
      rakeRecipient: RAKE_RECIPIENT_331N,
      defaultInBps: 45,
      defaultOutBps: 45,
      txVersion: 1,
      maxTxBytes: V1_MAX_TX_BYTES,
      maxAccounts: 64,
    },
  };
}

// --- Multimodal Wallet Standard + legacy injected Solana provider detection ---

interface InjectedProvider {
  publicKey?: { toBase58?: () => string; toString?: () => string } | null;
  isPhantom?: boolean;
  isSolflare?: boolean;
  isBackpack?: boolean;
  connect: (opts?: { onlyIfTrusted?: boolean }) => Promise<{ publicKey?: { toBase58?: () => string; toString?: () => string } } | void>;
  disconnect?: () => Promise<void>;
  signTransaction?: (tx: VersionedTransaction) => Promise<VersionedTransaction>;
  signAllTransactions?: (txs: VersionedTransaction[]) => Promise<VersionedTransaction[]>;
  sendTransaction?: (tx: VersionedTransaction, ...args: unknown[]) => Promise<string>;
}

interface WalletStandardFeature {
  accounts?: ReadonlyArray<{ address: string }>;
  features?: Record<string, unknown>;
  name?: string;
}

type DetectedWallet =
  | { kind: "injected"; name: string; provider: InjectedProvider }
  | { kind: "standard"; name: string; wallet: WalletStandardFeature };

function detectSolanaWallet(): DetectedWallet | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    phantom?: { solana?: InjectedProvider };
    solflare?: InjectedProvider;
    backpack?: { solana?: InjectedProvider };
    solana?: InjectedProvider;
  };
  if (w.phantom?.solana?.connect) {
    return { kind: "injected", name: "Phantom", provider: w.phantom.solana };
  }
  if (w.solflare?.connect) {
    return { kind: "injected", name: "Solflare", provider: w.solflare };
  }
  if (w.backpack?.solana?.connect) {
    return { kind: "injected", name: "Backpack", provider: w.backpack.solana };
  }
  if (w.solana?.connect) {
    const label = w.solana.isPhantom
      ? "Phantom"
      : w.solana.isSolflare
        ? "Solflare"
        : w.solana.isBackpack
          ? "Backpack"
          : "Solana Wallet";
    return { kind: "injected", name: label, provider: w.solana };
  }
  return null;
}

function extractPubkey(pk: { toBase58?: () => string; toString?: () => string } | null | undefined): string | null {
  if (!pk) return null;
  if (typeof pk.toBase58 === "function") return pk.toBase58();
  if (typeof pk.toString === "function") {
    const s = pk.toString();
    return s && s !== "[object Object]" ? s : null;
  }
  return null;
}

function detectTxMode(
  connected: string | null,
  stdWallet: WalletStandardFeature | null,
  detected: DetectedWallet | null,
) {
  const f = stdWallet?.features;
  const inj = detected?.kind === "injected" ? detected.provider : null;
  if (connected && f && ("solana:signAndSendTransactionV1" in f || "solana:signTransactionV1" in f)) {
    return { supportsV1: true, supportsV0: false, label: "Tx v1" };
  }
  if (connected && (inj?.signAllTransactions || inj?.signTransaction ||
      (f && ("solana:signAllTransactions" in f || "solana:signTransaction" in f)))) {
    return { supportsV1: false, supportsV0: true, label: "v0 + ALT" };
  }
  return { supportsV1: false, supportsV0: false, label: "Preview" };
}

async function signMessageEd25519(kp: Keypair, messageBytes: Uint8Array): Promise<Uint8Array | null> {
  try {
    if (typeof crypto === "undefined" || !crypto.subtle) return null;
    const seed = kp.secretKey.slice(0, 32);
    const pkcs8 = new Uint8Array(PKCS8_ED25519_PREFIX.length + seed.length);
    pkcs8.set(PKCS8_ED25519_PREFIX, 0);
    pkcs8.set(seed, PKCS8_ED25519_PREFIX.length);
    const key = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, false, ["sign"]);
    const sigBuf = await crypto.subtle.sign("Ed25519", key, messageBytes as BufferSource);
    return new Uint8Array(sigBuf);
  } catch {
    return null;
  }
}

async function rpcCall<T = unknown>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch("/api/rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = (await res.json()) as { result?: T; error?: { message?: string } };
  if (!res.ok || json.error) {
    throw new Error(json.error?.message || `RPC ${method} failed (${res.status})`);
  }
  return json.result as T;
}

async function sendAndConfirmBase64(signedBase64: string): Promise<{ sig: string; slot: number }> {
  const sig = await rpcCall<string>("sendTransaction", [
    signedBase64,
    { encoding: "base64", preflightCommitment: "confirmed", maxRetries: 3 },
  ]);
  if (!sig) throw new Error("RPC sendTransaction returned empty signature");

  return waitForConfirmation(sig);
}

async function waitForConfirmation(sig: string): Promise<{ sig: string; slot: number }> {
  for (let attempt = 0; attempt < 25; attempt++) {
    const st = await rpcCall<{ value?: Array<{ slot?: number; err?: unknown; confirmationStatus?: string } | null> }>(
      "getSignatureStatuses",
      [[sig], { searchTransactionHistory: false }],
    );
    const item = st?.value?.[0];
    if (item) {
      if (item.err) throw new Error(`Transaction failed on-chain: ${JSON.stringify(item.err)}`);
      if (item.confirmationStatus === "confirmed" || item.confirmationStatus === "finalized") {
        return { sig, slot: item.slot ?? 0 };
      }
    }
    await new Promise((r) => window.setTimeout(r, 1200));
  }
  throw new Error(`Sent ${sig} — confirmation pending. Check Solscan before retrying.`);
}

async function simulateWire(wireBase64: string, lockMask: number, minContextSlot?: number): Promise<SimulationSummary> {
  try {
    const sim = await rpcCall<{ context?: { slot?: number }; value?: SimulationValue }>("simulateTransaction", [
      wireBase64,
      {
        encoding: "base64",
        sigVerify: false,
        replaceRecentBlockhash: false,
        commitment: "confirmed",
        minContextSlot,
      },
    ]);
    if (minContextSlot && (sim?.context?.slot ?? 0) < minContextSlot) throw new Error("Stale simulation · Retry.");
    return readSimulation(sim?.value, lockMask);
  } catch (e) {
    return {
      attempted: true,
      ok: false,
      err: e instanceof Error ? e.message : String(e),
      unitsConsumed: null,
      logs: [],
    };
  }
}

function readUrlMint(param: string, fallback: string): string {
  try {
    const v = new URLSearchParams(window.location.search).get(param)?.trim() ?? "";
    return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v) ? v : fallback;
  } catch {
    return fallback;
  }
}

export function useSwapLock(variant: Variant): SwapLockHook {
  const [state, setState] = useState<AppState>(() => makeInitialState(variant));
  const [inMint, setInMintRaw] = useState<string>(() => readUrlMint("inputMint", SOL_MINT));
  const [outMint, setOutMintRaw] = useState<string>(() => readUrlMint("outputMint", USDC_MINT));
  const [preview] = useState(() => variant === "jup" && typeof window !== "undefined"
    ? readPreview(new URLSearchParams(window.location.search)) : null);
  const [amountUi, setAmountUi] = useState(preview?.amount ?? "0.1");
  const [inBps, setInBpsRaw] = useState(preview?.inBps ?? 45);
  const [outBps, setOutBpsRaw] = useState(preview?.outBps ?? 45);
  const [slippageBps, setSlippageBpsRaw] = useState<number>(50);
  const [tierId, setTierId] = useState<string>(DEFAULT_TIER.id);

  const [quote, setQuote] = useState<QuoteResult | null>(null);
  const [quoteLoading, setQuoteLoading] = useState<boolean>(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [quoteNonce, setQuoteNonce] = useState<number>(0);

  const [wallet, setWallet] = useState<string | null>(null);
  const [walletName, setWalletName] = useState<string | null>(null);
  const [walletAvailable, setWalletAvailable] = useState<boolean>(() => !preview && Boolean(detectSolanaWallet()));
  const [walletError, setWalletError] = useState<string | null>(null);
  const standardWalletsRef = useRef<WalletStandardFeature[]>([]);
  const activeStandardWalletRef = useRef<WalletStandardFeature | null>(null);
  const activeInjectedRef = useRef<DetectedWallet | null>(null);

  const [txStatus, setTxStatus] = useState<TxStatus>("idle");
  const [lastTxResult, setLastTxResult] = useState<BuildTxResult | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);

  // Ignore a late response for a different trade, wallet or disconnected session.
  const tradeKey = JSON.stringify([wallet, inMint, outMint, amountUi, inBps, outBps, slippageBps, tierId, quoteNonce]);
  const currentTrade = useRef(tradeKey);
  useLayoutEffect(() => {
    currentTrade.current = tradeKey;
    setLastError(null);
    setLastTxResult((last) => last?.signature ? last : null);
    return () => { currentTrade.current = ""; };
  }, [tradeKey]);

  const modeInfo = useMemo(
    () => detectTxMode(wallet, activeStandardWalletRef.current, activeInjectedRef.current),
    [wallet, walletName],
  );

  // Deep links can reference assets outside the picker. Never borrow
  // SOL/USDC decimals or symbols to price a different mint.
  const [linkedTokens, setLinkedTokens] = useState<Record<string, TokenInfo>>({});
  const resolveToken = (mint: string): TokenInfo => findToken(mint) ??
    state.tokens.find(t => t.mint === mint) ?? linkedTokens[mint] ?? {
      mint, symbol: shortAddr(mint), name: mint, color: "#70839b", tokenProgram: "spl", decimals: -1,
    };
  const inToken = resolveToken(inMint);
  const outToken = resolveToken(outMint);
  const missingMint = inToken.decimals < 0 ? inMint : outToken.decimals < 0 ? outMint : null;
  useEffect(() => {
    if (!missingMint) return;
    let active = true;
    rpcCall<{ value: RpcAccountInfo | null }>("getAccountInfo",
      [missingMint, { encoding: "base64", commitment: "confirmed" }]).then(result => {
      const { decimals, program } = decodeMint(result.value);
      if (decimals > 18) throw new Error("Unsupported mint precision");
      if (active) setLinkedTokens(prev => ({ ...prev, [missingMint]: {
        mint: missingMint, name: missingMint, symbol: shortAddr(missingMint), decimals,
        tokenProgram: program === TOKEN_2022_PROGRAM_ID ? "token22" : "spl", color: "#70839b",
      } }));
    }).catch(() => {
      if (active) setQuoteError("Token unavailable · Check the mint or refresh.");
    });
    return () => { active = false; };
  }, [missingMint, quoteNonce]);

  const setInMint = useCallback(
    (mint: string) => {
      if (mint === outMint) setOutMintRaw(inMint);
      setInMintRaw(mint);
    },
    [inMint, outMint],
  );

  const setOutMint = useCallback(
    (mint: string) => {
      if (mint === inMint) setInMintRaw(outMint);
      setOutMintRaw(mint);
    },
    [inMint, outMint],
  );

  const setInBps = useCallback((v: number) => {
    setInBpsRaw(Math.max(0, Math.min(255, Math.round(Number.isFinite(v) ? v : 0))));
  }, []);

  const setOutBps = useCallback((v: number) => {
    setOutBpsRaw(Math.max(0, Math.min(255, Math.round(Number.isFinite(v) ? v : 0))));
  }, []);

  const setSlippageBps = useCallback((v: number) => {
    setSlippageBpsRaw(Math.max(10, Math.min(500, Math.round(Number.isFinite(v) ? v : 50))));
  }, []);

  const flipPair = useCallback(() => {
    setInMintRaw(outMint);
    setOutMintRaw(inMint);
  }, [inMint, outMint]);

  const refreshQuote = useCallback(() => {
    setQuoteNonce((n) => n + 1);
  }, []);

  const fetchState = useCallback(async () => {
    try {
      const res = await fetch("/api/state", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as Partial<AppState>;
      if (data && data.ok) {
        setState((prev) => ({
          ...prev,
          ...data,
          orca12Nq: data.orca12Nq ?? prev.orca12Nq,
          hub: data.hub ?? prev.hub,
          tokens: Array.isArray(data.tokens) && data.tokens.length > 0 ? data.tokens : prev.tokens,
          constants: data.constants ?? prev.constants,
          prices: data.prices ?? prev.prices,
        }));
      }
    } catch {
      // Keep prior state visible; avoid blocking the UI
    }
  }, []);

  useEffect(() => {
    void fetchState();
    const timer = window.setInterval(() => void fetchState(), 20_000);
    return () => window.clearInterval(timer);
  }, [fetchState]);

  useEffect(() => {
    if (preview || typeof window === "undefined") return;
    const onRegister = (event: Event) => {
      const detail = (event as CustomEvent)?.detail;
      if (detail && typeof detail === "object" && "features" in detail) {
        const w = detail as WalletStandardFeature;
        if (!standardWalletsRef.current.includes(w)) {
          standardWalletsRef.current.push(w);
        }
        setWalletAvailable(true);
      }
    };
    window.addEventListener("wallet-standard:register-wallet", onRegister);
    try {
      window.dispatchEvent(
        new CustomEvent("wallet-standard:app-ready", {
          detail: {
            register: (...wallets: WalletStandardFeature[]) => {
              for (const w of wallets) {
                if (!standardWalletsRef.current.includes(w)) {
                  standardWalletsRef.current.push(w);
                }
              }
              if (wallets.length > 0) setWalletAvailable(true);
            },
          },
        }),
      );
    } catch {
      // ignore older browsers
    }
    const found = detectSolanaWallet();
    if (found) {
      setWalletAvailable(true);
      if (found.kind === "injected") {
        const existing = extractPubkey(found.provider.publicKey);
        if (existing) {
          activeInjectedRef.current = found;
          setWallet(existing);
          setWalletName(found.name);
        }
      }
    }
    const lateCheck = window.setTimeout(() => {
      if (detectSolanaWallet() || standardWalletsRef.current.length > 0) {
        setWalletAvailable(true);
      }
    }, 600);
    return () => {
      window.removeEventListener("wallet-standard:register-wallet", onRegister);
      window.clearTimeout(lateCheck);
    };
  }, [preview]);

  useEffect(() => {
    setQuote(null);
    setQuoteError(null);
    const atomic = parseUiAmount(amountUi, inToken.decimals);
    if (atomic <= 0n || inMint === outMint || missingMint) {
      if (inMint === outMint) setQuoteError("Choose two different tokens");
      else if (atomic <= 0n && !missingMint && amountUi) setQuoteError("Enter a valid amount");
      setQuoteLoading(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setQuoteLoading(true);
      setQuoteError(null);
      try {
        const qs = new URLSearchParams({
          inputMint: inMint,
          outputMint: outMint,
          amount: atomic.toString(),
          inBps: String(inBps),
          outBps: String(outBps),
          slippageBps: String(slippageBps),
          tierId,
        });
        const res = await fetch(`/api/quote?${qs.toString()}`, {
          signal: controller.signal,
          cache: "no-store",
        });
        const data = (await res.json()) as QuoteResult & { error?: string };
        if (controller.signal.aborted) return;
        if (!res.ok || !data.ok) {
          setQuoteError(data.error || `Quote failed (${res.status})`);
          return;
        }
        if (data.inputMint !== inMint || data.outputMint !== outMint ||
            data.grossIn !== atomic.toString() || data.inLock?.bps !== inBps ||
            data.outLock?.bps !== outBps || data.tier?.id !== tierId) {
          setQuoteError("Quote changed · Refresh and retry.");
          return;
        }
        setQuote(data);
      } catch (e) {
        if ((e as Error)?.name === "AbortError") return;
        setQuoteError(e instanceof Error ? e.message : "Quote unavailable");
      } finally {
        if (!controller.signal.aborted) setQuoteLoading(false);
      }
    }, 180);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [amountUi, inMint, outMint, inToken.decimals, missingMint, inBps, outBps, slippageBps, tierId, quoteNonce]);

  const connect = useCallback(async () => {
    if (preview) return;
    setWalletError(null);
    // Prefer Wallet Standard if it exposes native v1 signing
    const stdV1 = standardWalletsRef.current.find(
      (w) =>
        w.features &&
        ("solana:signAndSendTransactionV1" in w.features || "solana:signTransactionV1" in w.features),
    );
    const stdAny =
      stdV1 ?? standardWalletsRef.current.find((w) => w.features && "standard:connect" in w.features);

    if (stdV1) {
      try {
        const feat = stdV1.features?.["standard:connect"] as {
          connect: () => Promise<{ accounts?: ReadonlyArray<{ address: string }> }>;
        };
        const res = await feat.connect();
        const addr = res?.accounts?.[0]?.address ?? stdV1.accounts?.[0]?.address;
        if (!addr) throw new Error("Wallet Standard returned no accounts");
        activeStandardWalletRef.current = stdV1;
        activeInjectedRef.current = null;
        setWallet(addr);
        setWalletName(stdV1.name || "Wallet");
        setWalletAvailable(true);
        return;
      } catch (e) {
        setWalletError(e instanceof Error ? e.message : "Wallet connection rejected");
        return;
      }
    }

    const detected = detectSolanaWallet();
    if (detected && detected.kind === "injected") {
      try {
        const resp = await detected.provider.connect();
        const pk = extractPubkey(resp?.publicKey ?? detected.provider.publicKey);
        if (!pk) throw new Error("Wallet did not return a public key");
        activeInjectedRef.current = detected;
        activeStandardWalletRef.current = null;
        setWallet(pk);
        setWalletName(detected.name);
        setWalletAvailable(true);
        return;
      } catch (e) {
        setWalletError(e instanceof Error ? e.message : "Wallet connection rejected");
        return;
      }
    }

    if (stdAny) {
      try {
        const feat = stdAny.features?.["standard:connect"] as {
          connect: () => Promise<{ accounts?: ReadonlyArray<{ address: string }> }>;
        };
        const res = await feat.connect();
        const addr = res?.accounts?.[0]?.address ?? stdAny.accounts?.[0]?.address;
        if (!addr) throw new Error("Wallet Standard returned no accounts");
        activeStandardWalletRef.current = stdAny;
        activeInjectedRef.current = null;
        setWallet(addr);
        setWalletName(stdAny.name || "Wallet");
        setWalletAvailable(true);
        return;
      } catch (e) {
        setWalletError(e instanceof Error ? e.message : "Wallet connection rejected");
        return;
      }
    }

    setWalletError("No Solana wallet detected (Phantom, Solflare, or Backpack). Tap action to preview live TransactionV1.");
  }, [preview]);

  const disconnect = useCallback(async () => {
    setWalletError(null);
    try {
      const detected = activeInjectedRef.current;
      if (detected?.kind === "injected" && detected.provider.disconnect) {
        await detected.provider.disconnect();
      }
      const std = activeStandardWalletRef.current;
      if (std?.features && "standard:disconnect" in std.features) {
        const feat = std.features["standard:disconnect"] as { disconnect: () => Promise<void> };
        await feat.disconnect();
      }
    } catch {
      // ignore disconnect errors
    } finally {
      activeStandardWalletRef.current = null;
      activeInjectedRef.current = null;
      setWallet(null);
      setWalletName(null);
    }
  }, []);

  const executeSwapAndLock = useCallback(async () => {
    setLastError(null);
    setLastTxResult(null);
    const atomic = parseUiAmount(amountUi, inToken.decimals);
    if (atomic <= 0n || inMint === outMint || missingMint) {
      setLastError(missingMint ? "Check token details" : inMint === outMint ? "Choose two different tokens" : "Enter a valid amount");
      setTxStatus("error");
      return;
    }

    setTxStatus("building");
    try {
      if (preview?.error) throw new Error(preview.error);
      const kpInUserPosMint = Keypair.generate();
      const kpOutUserPosMint = Keypair.generate();
      const signerKeypairs = new Map<string, Keypair>(
        [kpInUserPosMint, kpOutUserPosMint].map((kp) => [kp.publicKey.toBase58(), kp]),
      );

      const userPubkey = preview?.wallet ?? wallet ?? RAKE_RECIPIENT_331N;
      const stdWallet = activeStandardWalletRef.current;
      const injected = activeInjectedRef.current;
      const caps = detectTxMode(wallet, stdWallet, injected);
      const canUseV0 = caps.supportsV0;
      const requestedFormat = canUseV0 ? "auto" : "v1";

      const buildRes = await fetch("/api/build-tx", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          user: userPubkey,
          inputMint: inMint,
          outputMint: outMint,
          amount: atomic.toString(),
          inBps,
          outBps,
          slippageBps,
          tierId,
          txFormat: requestedFormat,
          ephemeral: {
            inUserPosMint: kpInUserPosMint.publicKey.toBase58(),
            outUserPosMint: kpOutUserPosMint.publicKey.toBase58(),
          },
        }),
      });

      const built = (await buildRes.json()) as BuildTxResult;
      if (!buildRes.ok) built.ok = false;
      const previewV1 = canUseV0 && built.exceedsV0Limit;
      const intent: SwapIntent = {
        payer: userPubkey, amount: atomic.toString(), inBps, outBps, slippageBps,
        inputMint: inMint, outputMint: outMint, tierId,
        format: canUseV0 && !previewV1 ? "v0" : "v1",
        positionMints: [...signerKeypairs.keys()],
      };
      const entry = selectSwapWire(built, intent);
      await verifySwapInstruction(entry, intent, built.breakdown!.minOut!, built.whirlpool, async () => {
        const alt = await rpcCall<{ value?: { data: [string, string] } }>("getAccountInfo", [
          STATIC_ALT_ADDRESS, { encoding: "base64", commitment: "confirmed", minContextSlot: built.snapshotSlot },
        ]);
        if (!alt.value) throw new Error("Address lookup unavailable · Retry.");
        return AddressLookupTableAccount.deserialize(decodeBase64(alt.value.data[0])).addresses.map(k => k.toBase58());
      });
      const selected = {
        ...built, format: entry.format, wireBase64: entry.wireBase64,
        txVersion: entry.format === "v1" ? 1 : 0, txBytesLength: entry.bytesLength,
        accountCount: entry.accountCount,
      };
      // A "check setup" click cannot turn into an approval prompt, even
      // if another user creates the missing position while this is building.
      const previewOnly = Boolean(preview || quote?.setupRequired || !wallet ||
        (!canUseV0 && !caps.supportsV1) || previewV1);
      if (currentTrade.current !== tradeKey) throw new Error("Swap changed · Retry for the current settings.");
      setLastTxResult({ ...selected, isPreviewOnly: previewOnly });
      const simulation = await simulateWire(entry.wireBase64, (inBps ? 1 : 0) | (outBps ? 2 : 0), built.snapshotSlot);
      if (currentTrade.current !== tradeKey) throw new Error("Swap changed · Retry for the current settings.");
      if (previewOnly) {
        setLastTxResult({
          ...selected, isPreviewOnly: true, simulation,
          walletSupportNote: quote?.setupRequired
            ? "LP ready · Refresh the quote to continue. Nothing signed."
            : !wallet
            ? `Read-only preview · ${preview ? "wallet" : "sample wallet"} ${shortAddr(userPubkey)}`
            : previewV1
              ? `Preview only · v0 needs ${built.v0BytesLength} B / 1,232 B. Use a v1 wallet.`
              : `Preview only · ${walletName ?? "Wallet"} cannot sign this transaction.`,
        });
        setTxStatus("previewed");
        return;
      }
      if (!simulation.ok || simulation.fee == null) {
        throw new Error(`Simulation failed · ${simulation.err || "Network fee unavailable."} Nothing signed.`);
      }
      const assertConnected = () => {
        const account = stdWallet?.accounts?.find((account) => account.address === wallet);
        const address = injected?.kind === "injected" ? extractPubkey(injected.provider.publicKey) : account?.address;
        if (currentTrade.current !== tradeKey || activeStandardWalletRef.current !== stdWallet ||
            activeInjectedRef.current !== injected || address !== wallet) {
          throw new Error("Swap or wallet changed · Reconnect and retry.");
        }
        return account;
      };
      assertConnected();
      setLastTxResult({ ...selected, simulation });
      const postConfirmRecord = async (sig: string, slot: number) => {
        await fetch("/api/record-lock", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ sig, variant, tierId }),
        }).catch(() => {});

        let holosolClaim: BuildTxResult["holosolClaim"];
        if (inBps > 0 || outBps > 0) {
          try {
            const cr = await fetch("/api/holosol-claim", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ txSig: sig }),
            });
            holosolClaim = (await cr.json()) as BuildTxResult["holosolClaim"];
          } catch (e) {
            holosolClaim = { ok: false, error: e instanceof Error ? e.message : "claim failed" };
          }
        }

        setLastTxResult({
          ...selected,
          isPreviewOnly: false,
          simulation,
          signature: sig,
          slot,
          explorerUrl: `https://solscan.io/tx/${sig}`,
          holosolClaim,
        });
        setTxStatus("confirmed");
        void fetchState();
      };

      // The same single message that passed simulation goes to this wallet.
      // Only the fresh position signatures may change before wallet approval.
      const raw = decodeBase64(entry.wireBase64);
      if (entry.format === "v1") {
        const sigCount = raw[1];
        const messageEnd = raw.length - sigCount * 64;
        for (let i = 1; i < sigCount; i++) {
          const start = 42 + i * 32;
          const kp = signerKeypairs.get(encodeBase58(raw.subarray(start, start + 32)))!;
          const sig = await signMessageEd25519(kp, raw.subarray(0, messageEnd));
          if (!sig || sig.length !== 64) throw new Error("Position signature unavailable.");
          raw.set(sig, messageEnd + i * 64);
        }
        const account = assertConnected();
        if (!account) throw new Error("Reconnect your v1 wallet.");
        const v1Send = stdWallet?.features?.["solana:signAndSendTransactionV1"] as
          | { signAndSendTransactionV1?: (input: { transaction: Uint8Array; account: unknown }) => Promise<{ signature: string }> }
          | undefined;
        const v1Sign = stdWallet?.features?.["solana:signTransactionV1"] as
          | { signTransactionV1?: (input: { transaction: Uint8Array; account: unknown }) => Promise<{ signedTransaction: Uint8Array }> }
          | undefined;
        setTxStatus("signing");
        if (v1Send?.signAndSendTransactionV1) {
          const sent = await v1Send.signAndSendTransactionV1({ transaction: raw, account });
          if (!sent?.signature) throw new Error("Wallet returned empty v1 signature");
          setTxStatus("confirming");
          const confirmed = await waitForConfirmation(sent.signature);
          await postConfirmRecord(confirmed.sig, confirmed.slot);
          return;
        }
        if (!v1Sign?.signTransactionV1) throw new Error("Reconnect your v1 wallet.");
        const result = await v1Sign.signTransactionV1({ transaction: raw.slice(), account });
        assertConnected();
        if (result.signedTransaction.length !== raw.length ||
            !raw.subarray(0, messageEnd).every((byte, i) => result.signedTransaction[i] === byte)) {
          throw new Error("Wallet returned a different transaction.");
        }
        setTxStatus("confirming");
        const confirmed = await sendAndConfirmBase64(encodeBase64(result.signedTransaction));
        await postConfirmRecord(confirmed.sig, confirmed.slot);
        return;
      }

      const tx = VersionedTransaction.deserialize(raw);
      const expectedMessage = tx.message.serialize();
      if (tx.signatures.length > 1) {
        tx.sign(tx.message.staticAccountKeys.slice(1, tx.signatures.length).map((key) => signerKeypairs.get(key.toBase58())!));
      }
      const account = assertConnected();
      const inj = injected?.kind === "injected" ? injected.provider : null;
      let signed: VersionedTransaction;
      setTxStatus("signing");
      if (inj?.signTransaction) {
        signed = await inj.signTransaction(tx);
      } else if (inj?.signAllTransactions) {
        [signed] = await inj.signAllTransactions([tx]);
      } else if (account && stdWallet?.features?.["solana:signTransaction"]) {
        type Result = { signedTransaction: Uint8Array };
        const feat = stdWallet.features["solana:signTransaction"] as {
          signTransaction: (input: { transaction: Uint8Array; account: unknown }) => Promise<Result | Result[]>;
        };
        const result = await feat.signTransaction({ transaction: tx.serialize(), account });
        signed = VersionedTransaction.deserialize((Array.isArray(result) ? result[0] : result).signedTransaction);
      } else if (account && stdWallet?.features?.["solana:signAllTransactions"]) {
        const feat = stdWallet.features["solana:signAllTransactions"] as {
          signAllTransactions: (inputs: Array<{ transaction: Uint8Array; account: unknown }>) => Promise<Array<{ signedTransaction: Uint8Array }>>;
        };
        const [result] = await feat.signAllTransactions([{ transaction: tx.serialize(), account }]);
        signed = VersionedTransaction.deserialize(result.signedTransaction);
      } else {
        throw new Error("Reconnect your v0 wallet.");
      }
      assertConnected();
      const signedMessage = signed.message.serialize();
      if (signedMessage.length !== expectedMessage.length || !expectedMessage.every((byte, i) => signedMessage[i] === byte)) {
        throw new Error("Wallet returned a different transaction.");
      }
      setTxStatus("confirming");
      const confirmed = await sendAndConfirmBase64(encodeBase64(signed.serialize()));
      await postConfirmRecord(confirmed.sig, confirmed.slot);
    } catch (e) {
      setLastTxResult(null);
      setLastError(e instanceof Error ? e.message : "Transaction build failed");
      setTxStatus("error");
    }
  }, [
    amountUi,
    inToken.decimals,
    wallet,
    walletName,
    inMint,
    outMint,
    inBps,
    outBps,
    slippageBps,
    tierId,
    variant,
    tradeKey,
    missingMint,
    preview,
    quote?.setupRequired,
    fetchState,
  ]);

  const shareOnXUrl = useCallback(
    (customText?: string) => {
      const url = VARIANT_URLS[variant];
      const defaultText = `Explore ${inToken.symbol} → ${outToken.symbol}` +
        (inBps || outBps ? ` · ${fmtBpsPct(inBps)} in + ${fmtBpsPct(outBps)} out to permanent Orca LP` : " · lock off");
      const text = customText ?? defaultText;
      return `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
    },
    [variant, inToken.symbol, outToken.symbol, inBps, outBps],
  );

  return {
    variant,
    state,
    inToken,
    outToken,
    inMint,
    outMint,
    amountUi,
    inBps,
    outBps,
    slippageBps,
    tierId,
    setInMint,
    setOutMint,
    setAmountUi,
    setInBps,
    setOutBps,
    setSlippageBps,
    setTierId,
    flipPair,
    quote,
    quoteLoading,
    quoteError,
    refreshQuote,
    preview,
    wallet,
    walletName,
    walletAvailable,
    txModeLabel: modeInfo.label,
    connect,
    disconnect,
    walletError,
    txStatus,
    lastTxResult,
    lastError,
    executeSwapAndLock,
    shareOnXUrl,
  };
}
