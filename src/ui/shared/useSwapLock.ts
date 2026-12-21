import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Keypair, VersionedTransaction } from "@solana/web3.js";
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
  ORCA_FEE_AUTHORITY_12NQ,
  ORCA_WHIRLPOOL_PROGRAM_ID,
  RAKE_RECIPIENT_331N,
  decodeBase64,
  encodeBase64,
  shortAddr,
} from "../../core/codec.ts";
import { V1_MAX_TX_BYTES, V1_VERSION_PREFIX } from "../../core/txv1.ts";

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
  txBytesLength: number;
  v1BytesLength?: number | null;
  v0BytesLength?: number | null;
  accountCount: number;
  exceedsV1Limit: boolean;
  exceedsV0Limit?: boolean;
  exceedsAccountLimit: boolean;
  poolExists: boolean;
  rakePositionsReady?: { in: boolean; out: boolean };
  reusedPositions?: { in: boolean; out: boolean };
  legsMask?: number;
  whirlpool: string;
  rakeVault?: string;
  requiredEphemeralSigners: Array<string | { pubkey: string; role: string }>;
  breakdown?: Record<string, unknown>;
  disclosure?: Record<string, unknown>;
  simulation?: SimulationSummary;
  signature?: string;
  setupSignatures?: string[];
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
): { supportsV1: boolean; supportsV0Bundle: boolean; supportsV0Single: boolean; label: string } {
  if (!connected) {
    return { supportsV1: false, supportsV0Bundle: false, supportsV0Single: false, label: "Preview" };
  }
  const f = stdWallet?.features;
  const hasStdV1 = Boolean(
    f && ("solana:signAndSendTransactionV1" in f || "solana:signTransactionV1" in f),
  );
  if (hasStdV1) {
    return { supportsV1: true, supportsV0Bundle: true, supportsV0Single: true, label: "Tx v1" };
  }
  const inj = detected?.kind === "injected" ? detected.provider : null;
  const hasBundle = Boolean(
    inj?.signAllTransactions || (f && ("solana:signAllTransactions" in f || "solana:signTransaction" in f)),
  );
  if (hasBundle) {
    return { supportsV1: false, supportsV0Bundle: true, supportsV0Single: true, label: "v0 bundle" };
  }
  const hasSingle = Boolean(
    inj?.signTransaction || (f && "solana:signAndSendTransaction" in f),
  );
  if (hasSingle) {
    return { supportsV1: false, supportsV0Bundle: false, supportsV0Single: true, label: "v0" };
  }
  return { supportsV1: false, supportsV0Bundle: false, supportsV0Single: false, label: "Preview" };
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

async function simulateWire(wireBase64: string): Promise<SimulationSummary> {
  try {
    const sim = await rpcCall<{
      value?: { err?: unknown; unitsConsumed?: number; logs?: string[] };
    }>("simulateTransaction", [
      wireBase64,
      {
        encoding: "base64",
        sigVerify: false,
        replaceRecentBlockhash: true,
        commitment: "processed",
      },
    ]);
    const val = sim?.value;
    if (!val) {
      return { attempted: true, ok: false, err: "empty simulation response", unitsConsumed: null, logs: [] };
    }
    return {
      attempted: true,
      ok: val.err === null || val.err === undefined,
      err: val.err ? JSON.stringify(val.err) : null,
      unitsConsumed: typeof val.unitsConsumed === "number" ? val.unitsConsumed : null,
      logs: Array.isArray(val.logs) ? val.logs.slice(-16) : [],
    };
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
  const [amountUi, setAmountUi] = useState<string>("0.1");
  const [inBps, setInBpsRaw] = useState<number>(45);
  const [outBps, setOutBpsRaw] = useState<number>(45);
  const [slippageBps, setSlippageBpsRaw] = useState<number>(50);
  const [tierId, setTierId] = useState<string>(DEFAULT_TIER.id);

  const [quote, setQuote] = useState<QuoteResult | null>(null);
  const [quoteLoading, setQuoteLoading] = useState<boolean>(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [quoteNonce, setQuoteNonce] = useState<number>(0);

  const [wallet, setWallet] = useState<string | null>(null);
  const [walletName, setWalletName] = useState<string | null>(null);
  const [walletAvailable, setWalletAvailable] = useState<boolean>(() => Boolean(detectSolanaWallet()));
  const [walletError, setWalletError] = useState<string | null>(null);
  const standardWalletsRef = useRef<WalletStandardFeature[]>([]);
  const activeStandardWalletRef = useRef<WalletStandardFeature | null>(null);
  const activeInjectedRef = useRef<DetectedWallet | null>(null);

  const [txStatus, setTxStatus] = useState<TxStatus>("idle");
  const [lastTxResult, setLastTxResult] = useState<BuildTxResult | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);

  const modeInfo = useMemo(
    () => detectTxMode(wallet, activeStandardWalletRef.current, activeInjectedRef.current ?? detectSolanaWallet()),
    [wallet, walletName],
  );

  const inToken = useMemo<TokenInfo>(
    () => findToken(inMint) ?? state.tokens.find((t) => t.mint === inMint) ?? POPULAR_TOKENS[0],
    [inMint, state.tokens],
  );
  const outToken = useMemo<TokenInfo>(
    () => findToken(outMint) ?? state.tokens.find((t) => t.mint === outMint) ?? POPULAR_TOKENS[1],
    [outMint, state.tokens],
  );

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
    if (typeof window === "undefined") return;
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
  }, []);

  useEffect(() => {
    const atomic = parseUiAmount(amountUi, inToken.decimals);
    if (atomic <= 0n || inMint === outMint) {
      setQuoteError(null);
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
        if (!res.ok || !data.ok) {
          setQuoteError(data.error || `Quote failed (${res.status})`);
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
  }, [amountUi, inMint, outMint, inToken.decimals, inBps, outBps, slippageBps, tierId, quoteNonce]);

  const connect = useCallback(async () => {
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
  }, []);

  const disconnect = useCallback(async () => {
    setWalletError(null);
    try {
      const detected = activeInjectedRef.current ?? detectSolanaWallet();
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
    const atomic = parseUiAmount(amountUi, inToken.decimals);
    if (atomic <= 0n) {
      setLastError("Enter an amount greater than 0");
      setTxStatus("error");
      return;
    }

    setTxStatus("building");
    try {
      const kpVaultA = Keypair.generate();
      const kpVaultB = Keypair.generate();
      const kpInUserPosMint = Keypair.generate();
      const kpInRakePosMint = Keypair.generate();
      const kpOutUserPosMint = Keypair.generate();
      const kpOutRakePosMint = Keypair.generate();

      const allEphemeral = [
        kpVaultA,
        kpVaultB,
        kpInUserPosMint,
        kpInRakePosMint,
        kpOutUserPosMint,
        kpOutRakePosMint,
      ];
      const signerKeypairs = new Map<string, Keypair>(
        allEphemeral.map((kp) => [kp.publicKey.toBase58(), kp]),
      );

      const isPreviewOnly = !wallet;
      const userPubkey = wallet ?? RAKE_RECIPIENT_331N;
      const stdWallet = activeStandardWalletRef.current;
      const injected = activeInjectedRef.current ?? detectSolanaWallet();
      const caps = detectTxMode(wallet, stdWallet, injected);
      const requestedFormat = caps.supportsV1 ? "v1" : "auto";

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
            vaultA: kpVaultA.publicKey.toBase58(),
            vaultB: kpVaultB.publicKey.toBase58(),
            inUserPosMint: kpInUserPosMint.publicKey.toBase58(),
            inRakePosMint: kpInRakePosMint.publicKey.toBase58(),
            outUserPosMint: kpOutUserPosMint.publicKey.toBase58(),
            outRakePosMint: kpOutRakePosMint.publicKey.toBase58(),
          },
        }),
      });

      const built = (await buildRes.json()) as BuildTxResult & { error?: string };
      if (!buildRes.ok || !built.ok || !built.wireBase64) {
        throw new Error(built.error || `Build failed (${buildRes.status})`);
      }

      const v1Wire = built.v1WireBase64 ?? built.wireBase64;
      const simulation = await simulateWire(v1Wire);

      if (isPreviewOnly) {
        setLastTxResult({
          ...built,
          isPreviewOnly: true,
          simulation,
          walletSupportNote:
            "Read-only preview (0x81 TransactionV1 + +0.0001 SOL Holosol RPC pool). Connect a Solana wallet to sign via Tx v1 or v0 bundle.",
        });
        setTxStatus("previewed");
        return;
      }

      const partialSignV1 = async (b64: string): Promise<Uint8Array> => {
        const raw = decodeBase64(b64);
        const signed = Uint8Array.from(raw);
        if (raw.length > 41 && raw[0] === V1_VERSION_PREFIX) {
          const numSigs = raw[1];
          const numAddrs = raw[41];
          const msgEnd = raw.length - numSigs * 64;
          if (msgEnd > 42 && numSigs > 0 && numAddrs >= numSigs) {
            const messageBytes = raw.subarray(0, msgEnd);
            for (let s = 1; s < numSigs; s++) {
              const addrStart = 42 + s * 32;
              const matchKp = [...signerKeypairs.values()].find((kp) => {
                const b = kp.publicKey.toBytes();
                for (let i = 0; i < 32; i++) {
                  if (b[i] !== raw[addrStart + i]) return false;
                }
                return true;
              });
              if (matchKp) {
                const sig = await signMessageEd25519(matchKp, messageBytes);
                if (sig && sig.length === 64) signed.set(sig, msgEnd + s * 64);
              }
            }
          }
        }
        return signed;
      };

      const postConfirmRecord = async (sig: string, slot: number, setupSignatures: string[] = []) => {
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
          ...built,
          isPreviewOnly: false,
          simulation,
          signature: sig,
          setupSignatures,
          slot,
          explorerUrl: `https://solscan.io/tx/${sig}`,
          holosolClaim,
        });
        setTxStatus("confirmed");
        void fetchState();
      };

      // Mode 1: STRICT TransactionV1 (0x81) primary via Wallet Standard v1 hooks
      setTxStatus("signing");
      if (caps.supportsV1 && stdWallet?.features) {
        const txEntries =
          Array.isArray(built.txs) && built.txs.length > 0
            ? built.txs
            : [{ role: "swap_lock" as const, format: "v1" as const, wireBase64: v1Wire, bytesLength: built.txBytesLength, accountCount: built.accountCount, exceedsLimit: built.exceedsV1Limit, exceedsAccountLimit: built.exceedsAccountLimit, requiredEphemeralSigners: built.requiredEphemeralSigners }];
        const v1Send = stdWallet.features["solana:signAndSendTransactionV1"] as
          | { signAndSendTransactionV1?: (input: { transaction: Uint8Array }) => Promise<{ signature: string }> }
          | undefined;
        const v1Sign = stdWallet.features["solana:signTransactionV1"] as
          | { signTransactionV1?: (input: { transaction: Uint8Array }) => Promise<{ signedTransaction: Uint8Array }> }
          | undefined;

        const setupSigs: string[] = [];
        let finalSig = "";
        let finalSlot = 0;
        for (const entry of txEntries) {
          const prepared = await partialSignV1(entry.wireBase64);
          if (v1Send?.signAndSendTransactionV1) {
            const sent = await v1Send.signAndSendTransactionV1({ transaction: prepared });
            if (!sent?.signature) throw new Error("Wallet returned empty v1 signature");
            setTxStatus("confirming");
            let slot = 0;
            for (let attempt = 0; attempt < 25; attempt++) {
              const st = await rpcCall<{ value?: Array<{ slot?: number; err?: unknown; confirmationStatus?: string } | null> }>(
                "getSignatureStatuses",
                [[sent.signature], { searchTransactionHistory: false }],
              );
              const item = st?.value?.[0];
              if (item?.err) throw new Error(`Tx failed: ${JSON.stringify(item.err)}`);
              if (item?.confirmationStatus === "confirmed" || item?.confirmationStatus === "finalized") {
                slot = item.slot ?? 0;
                break;
              }
              await new Promise((r) => window.setTimeout(r, 1200));
            }
            if (entry.role === "setup") setupSigs.push(sent.signature);
            else { finalSig = sent.signature; finalSlot = slot; }
          } else if (v1Sign?.signTransactionV1) {
            const res = await v1Sign.signTransactionV1({ transaction: prepared });
            setTxStatus("confirming");
            const confirmed = await sendAndConfirmBase64(encodeBase64(res.signedTransaction));
            if (entry.role === "setup") setupSigs.push(confirmed.sig);
            else { finalSig = confirmed.sig; finalSlot = confirmed.slot; }
          }
        }
        if (finalSig) {
          await postConfirmRecord(finalSig, finalSlot, setupSigs);
          return;
        }
      }

      // Mode 2: Automatic v0 (0x80) + ALT fallback for Phantom / Solflare / Backpack / Wallet Standard
      const candidateEntries: BuiltTxEntry[] =
        Array.isArray(built.txs) && built.txs.length > 0 && built.txs.every((t) => t.format === "v0" && !t.exceedsLimit)
          ? built.txs
          : Array.isArray((built as { v0Txs?: BuiltTxEntry[] }).v0Txs) &&
              (built as { v0Txs?: BuiltTxEntry[] }).v0Txs!.length > 0 &&
              (built as { v0Txs?: BuiltTxEntry[] }).v0Txs!.every((t) => !t.exceedsLimit)
            ? (built as { v0Txs?: BuiltTxEntry[] }).v0Txs!
            : built.v0WireBase64 && !built.exceedsV0Limit
              ? [{ role: "swap_lock", format: "v0", wireBase64: built.v0WireBase64, bytesLength: built.v0BytesLength ?? 0, accountCount: built.accountCount, exceedsLimit: false, exceedsAccountLimit: built.exceedsAccountLimit, requiredEphemeralSigners: built.requiredEphemeralSigners }]
              : [];

      const inj = injected?.kind === "injected" ? injected.provider : null;
      if (candidateEntries.length > 0 && (inj?.signAllTransactions || inj?.signTransaction || stdWallet?.features?.["solana:signAllTransactions"] || stdWallet?.features?.["solana:signTransaction"])) {
        const vtxList = candidateEntries.map((entry) => {
          const vtx = VersionedTransaction.deserialize(decodeBase64(entry.wireBase64));
          const reqKeys = new Set(
            entry.requiredEphemeralSigners.map((s) => (typeof s === "string" ? s : s.pubkey)),
          );
          const matchingKps = [...signerKeypairs.entries()]
            .filter(([pk]) => reqKeys.has(pk))
            .map(([, kp]) => kp);
          if (matchingKps.length > 0) vtx.sign(matchingKps);
          return vtx;
        });

        let signedVtxs: VersionedTransaction[];
        if (inj?.signAllTransactions) {
          signedVtxs = await inj.signAllTransactions(vtxList);
        } else if (stdWallet?.features?.["solana:signAllTransactions"] && stdWallet.accounts?.[0]) {
          const feat = stdWallet.features["solana:signAllTransactions"] as {
            signAllTransactions: (inputs: Array<{ transaction: Uint8Array; account: unknown }>) => Promise<Array<{ signedTransaction: Uint8Array }>>;
          };
          const outs = await feat.signAllTransactions(
            vtxList.map((vtx) => ({ transaction: vtx.serialize(), account: stdWallet.accounts![0] })),
          );
          signedVtxs = outs.map((o) => VersionedTransaction.deserialize(o.signedTransaction));
        } else if (inj?.signTransaction) {
          signedVtxs = [];
          for (const vtx of vtxList) {
            signedVtxs.push(await inj.signTransaction(vtx));
          }
        } else {
          const feat = stdWallet!.features!["solana:signTransaction"] as {
            signTransaction: (input: { transaction: Uint8Array; account: unknown }) => Promise<{ signedTransaction: Uint8Array }>;
          };
          signedVtxs = [];
          for (const vtx of vtxList) {
            const out = await feat.signTransaction({ transaction: vtx.serialize(), account: stdWallet!.accounts![0] });
            signedVtxs.push(VersionedTransaction.deserialize(out.signedTransaction));
          }
        }

        setTxStatus("confirming");
        const setupSigs: string[] = [];
        let finalSig = "";
        let finalSlot = 0;
        for (let i = 0; i < signedVtxs.length; i++) {
          const confirmed = await sendAndConfirmBase64(encodeBase64(signedVtxs[i].serialize()));
          if (candidateEntries[i].role === "setup") setupSigs.push(confirmed.sig);
          else { finalSig = confirmed.sig; finalSlot = confirmed.slot; }
        }
        if (finalSig) {
          await postConfirmRecord(finalSig, finalSlot, setupSigs);
          return;
        }
      }

      // Honest preview fallback — NEVER fake a confirmed transaction!
      const signedV1 = await partialSignV1(v1Wire);
      const oversizeV0Note =
        built.v0BytesLength && built.exceedsV0Limit
          ? ` (first-time v0+ALT is ${built.v0BytesLength} B > 1,232 B; repeat swaps reuse your Orca NFTs & fit ~1,067 B!)`
          : "";
      setLastTxResult({
        ...built,
        wireBase64: encodeBase64(signedV1),
        isPreviewOnly: true,
        simulation,
        walletSupportNote: `${walletName ?? "Connected wallet"} uses legacy/v0 signing${oversizeV0Note}. Native TransactionV1 (0x81, ${built.v1BytesLength ?? built.txBytesLength} B, ${built.accountCount} accts, +0.0001 SOL Holosol RPC pool) & live RPC simulation shown truthfully below.`,
      });
      setTxStatus("previewed");
    } catch (e) {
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
    fetchState,
  ]);

  const shareOnXUrl = useCallback(
    (customText?: string) => {
      const url = VARIANT_URLS[variant];
      const defaultText = `Swapping ${amountUi} ${inToken.symbol} → ${outToken.symbol} while locking ${fmtBpsPct(inBps)} IN + ${fmtBpsPct(outBps)} OUT forever on Orca 12Nq (10% rake → 331n locked forever) + 0.0001 SOL Holosol RPC pool via lp-zap TransactionV1 (0x81).`;
      const text = customText ?? defaultText;
      return `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
    },
    [variant, amountUi, inToken.symbol, outToken.symbol, inBps, outBps],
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
