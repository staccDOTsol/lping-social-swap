import type { OrcaTierConfig } from "../core/tokens.ts";

export type Variant = "jup" | "vault" | "arena";

export interface Env {
  ASSETS: Fetcher;
  SAVINGS_HUB: DurableObjectNamespace;
  VARIANT: string;
  SITE_URL: string;
  LP_ZAP_PROGRAM: string;
  ORCA_AUTHORITY: string;
  RAKE_RECIPIENT: string;
  WHIRLPOOL_PROGRAM: string;
  DEFAULT_IN_BPS: string;
  DEFAULT_OUT_BPS: string;
  RPC_URL?: string;
  SOLANA_RPC_URL?: string;
}

export interface LockReceipt {
  verifiedDeposits?: boolean;
  house?: boolean;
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
  usdRake?: number;
  inBps: number;
  outBps: number;
  whirlpool: string;
  tierId: string;
  legsMask?: number;
  slot: number;
  ts: number;
  variant: string;
}

export interface LeaderRow {
  house?: boolean;
  wallet: string;
  usdLocked: number;
  rakeUsd: number;
  lockCount: number;
  streakDays: number;
  lastLockTs: number;
}

export interface RpcPoolStats {
  poolSessionsActive: number;
  poolCreditsAdded: number;
  lastFundedAt: number | null;
}

export interface HubSummary {
  available?: boolean;
  uptake?: ReturnType<typeof import("../core/uptake.ts").classifyReceipts>;
  totalLockedUsd: number;
  totalRakeUsd: number;
  totalLocks: number;
  uniqueSavers: number;
  leaderboard: LeaderRow[];
  recentLocks: LockReceipt[];
  rpcPool?: RpcPoolStats;
}

export interface JupPriceEntry {
  usdPrice?: number;
  blockId?: number;
  decimals?: number;
  priceChange24h?: number;
}

export interface JupRouteLeg {
  swapInfo?: {
    ammKey?: string;
    label?: string;
    inputMint?: string;
    outputMint?: string;
    inAmount?: string;
    outAmount?: string;
  };
  percent?: number;
}

export interface JupQuoteResponse {
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  otherAmountThreshold: string;
  priceImpactPct?: string;
  swapMode?: string;
  slippageBps?: number;
  routePlan?: JupRouteLeg[];
  error?: string;
}

export interface JupApiAccountMeta {
  pubkey: string;
  isSigner: boolean;
  isWritable: boolean;
}

export interface JupApiInstruction {
  programId: string;
  accounts: JupApiAccountMeta[];
  data: string; // base64
}

export interface JupSwapInstructionsResponse {
  computeBudgetInstructions?: JupApiInstruction[];
  setupInstructions?: JupApiInstruction[];
  swapInstruction?: JupApiInstruction;
  cleanupInstruction?: JupApiInstruction | null;
  addressLookupTableAddresses?: string[];
  error?: string;
}

export interface WhirlpoolSnapshot {
  exists: boolean;
  address: string;
  config?: string;
  mintA?: string;
  mintB?: string;
  vaultA?: string;
  vaultB?: string;
  sqrtPriceX64?: string;
  tickCurrent?: number;
  tickSpacing?: number;
}

export interface QuotePayload {
  positionScan: "direct" | "owner" | "none";
  quoteUser: string | null;
  userPositionsVerified: boolean;
  userPositionRentLamports: string;
  sharedSetupRentLamports: string | null;
  userPositionCount: number;
  sharedPositionCount: number | null;
  setupReason?: string;
  setupPayer: string;
  userSetupRequired: false;
  snapshotSlot: number;
  setupRequired: boolean;
  rakePositionsReady: { in: boolean; out: boolean };
  ok: true;
  source: "jupiter-v1";
  inputMint: string;
  outputMint: string;
  grossIn: string;
  swapIn: string;
  expectedSwapOut: string;
  otherAmountThreshold: string;
  priceImpactPct: number;
  routeLabels: string[];
  inLock: {
    bps: number;
    total: string;
    userSave: string;
    rake331n: string;
    usdTotal: number;
  };
  outLock: {
    bps: number;
    total: string;
    userSave: string;
    rake331n: string;
    usdTotal: number;
  };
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
