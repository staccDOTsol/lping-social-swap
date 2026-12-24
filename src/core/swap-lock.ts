// Byte-exact encoder for upgraded lp-zap (ETZVHjJs...) `swap_and_lock` (tag = 1).
// Mirrors /Users/stacc/lp-zap/src/swap_lock.rs field-for-field.

import {
  LP_ZAP_PROGRAM_ID,
  MEMO_PROGRAM_ID,
  ORCA_WHIRLPOOL_PROGRAM_ID,
  RAKE_RECIPIENT_331N,
  RENT_SYSVAR_ID,
  SYSTEM_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  ATA_PROGRAM_ID,
  WP_NFT_UPDATE_AUTH_ID,
  ataAddress,
  lockConfigPda,
  oraclePda,
  orderWhirlpoolMints,
  positionPda,
  tickArrayPda,
  tokenBadgePda,
  whirlpoolPda,
  decodeBase58,
  encodeBase58,
} from "./codec.ts";
import type { RawAccountMeta, RawInstruction } from "./txv1.ts";
import type { OrcaTierConfig } from "./tokens.ts";

export const TAG_SWAP_LOCK = 1;
export const FLAG_ADAPTIVE = 0x01;
export const FLAG_IN_IS_A = 0x02;
export const DEFAULT_IN_LOCK_BPS = 45; // 0.45%
export const DEFAULT_OUT_LOCK_BPS = 45; // 0.45%
export const MAX_LOCK_BPS = 255; // u8 max = 2.55%

// SIMD-0437 / Orca SIMD-0438 verified rent constants (lamports)
export const RENT_POSITION_LAMPORTS = 3_953_280n;
export const RENT_POS_MINT_ATA_LAMPORTS = 1_530_000n;
export const RENT_LOCK_CONFIG_LAMPORTS = 890_000n;
export const RENT_DYNAMIC_TA_LAMPORTS = 1_920_960n;
export const RENT_NEW_POOL_LAMPORTS = 4_503_675n; // Whirlpool + 2 vaults + Oracle

export interface LockSplit {
  bps: number;
  total: bigint;
  userSave: bigint;
  rake331n: bigint;
}

export function calcLockSplit(amount: bigint, bps: number): LockSplit {
  if (!Number.isInteger(bps) || bps < 0 || bps > MAX_LOCK_BPS) {
    throw new RangeError(`bps must be u8 0..255, got ${bps}`);
  }
  if (amount <= 0n || bps === 0) {
    return { bps, total: 0n, userSave: 0n, rake331n: 0n };
  }
  const total = (amount * BigInt(bps)) / 10_000n;
  const rake331n = total / 10n; // exact 10% savings rake, also locked forever
  const userSave = total - rake331n;
  return { bps, total, userSave, rake331n };
}

export interface SwapLockQuoteBreakdown {
  grossIn: bigint;
  swapIn: bigint;
  inLock: LockSplit;
  expectedSwapOut: bigint;
  outLock: LockSplit;
  netUserOut: bigint;
  estimatedRentLamports: bigint;
  userPositionRentLamports: bigint;
  sharedSetupRentLamports: bigint;
  userPositionCount: number;
  sharedPositionCount: number;
  positionCount: number;
  txVersion: 1;
}

export function computeSwapLockBreakdown(params: {
  grossIn: bigint;
  expectedSwapOut: bigint;
  inLockBps: number;
  outLockBps: number;
  poolExists: boolean;
  tickArraysToInit: number;
  rakeReady?: { in: boolean; out: boolean };
  userReady?: { in: boolean; out: boolean };
}): SwapLockQuoteBreakdown {
  const inLock = calcLockSplit(params.grossIn, params.inLockBps);
  const swapIn = params.grossIn - inLock.total;
  const outLock = calcLockSplit(params.expectedSwapOut, params.outLockBps);
  const netUserOut = params.expectedSwapOut - outLock.total;

  const userPositionCount =
    Number(inLock.userSave > 0n && !params.userReady?.in) +
    Number(outLock.userSave > 0n && !params.userReady?.out);
  const sharedPositionCount =
    Number(inLock.rake331n > 0n && !params.rakeReady?.in) +
    Number(outLock.rake331n > 0n && !params.rakeReady?.out);
  const positionCount = userPositionCount + sharedPositionCount;
  const perPosRent = RENT_POSITION_LAMPORTS + RENT_POS_MINT_ATA_LAMPORTS + RENT_LOCK_CONFIG_LAMPORTS;
  const userPositionRentLamports = BigInt(userPositionCount) * perPosRent;
  const sharedSetupRentLamports =
    BigInt(sharedPositionCount) * perPosRent +
    BigInt(Math.max(0, params.tickArraysToInit)) * RENT_DYNAMIC_TA_LAMPORTS +
    (positionCount > 0 && !params.poolExists ? RENT_NEW_POOL_LAMPORTS : 0n);
  const estimatedRentLamports = userPositionRentLamports + sharedSetupRentLamports;

  return {
    grossIn: params.grossIn,
    swapIn,
    inLock,
    expectedSwapOut: params.expectedSwapOut,
    outLock,
    netUserOut,
    estimatedRentLamports,
    userPositionRentLamports,
    sharedSetupRentLamports,
    userPositionCount,
    sharedPositionCount,
    positionCount,
    txVersion: 1,
  };
}

class Writer {
  private b: number[] = [];
  u8(v: number) {
    if (!Number.isInteger(v) || v < 0 || v > 0xff) throw new RangeError(`u8 ${v}`);
    this.b.push(v);
  }
  u16(v: number) {
    if (!Number.isInteger(v) || v < 0 || v > 0xffff) throw new RangeError(`u16 ${v}`);
    this.b.push(v & 0xff, (v >>> 8) & 0xff);
  }
  i32(v: number) {
    const buf = new ArrayBuffer(4);
    new DataView(buf).setInt32(0, v, true);
    for (const x of new Uint8Array(buf)) this.b.push(x);
  }
  u64(v: bigint) {
    let x = v;
    for (let i = 0; i < 8; i++) { this.b.push(Number(x & 0xffn)); x >>= 8n; }
  }
  u128(v: bigint) {
    let x = v;
    for (let i = 0; i < 16; i++) { this.b.push(Number(x & 0xffn)); x >>= 8n; }
  }
  bytes(arr: Uint8Array) {
    for (const x of arr) this.b.push(x);
  }
  out(): Uint8Array {
    return Uint8Array.from(this.b);
  }
}

export interface SwapLockLegInput {
  tickLower: number;
  tickUpper: number;
  startLo: number;
  startHi: number;
  userPosMint: string;
  rakePosMint: string;
}

export interface BuildSwapLockParams {
  user: string;
  inMint: string;
  outMint: string;
  inTokenProgram: string;
  outTokenProgram: string;
  inLockBps: number;
  outLockBps: number;
  grossIn: bigint;
  minOut: bigint;
  swapInstructions: RawInstruction[];
  tier: OrcaTierConfig;
  initialSqrtPriceX64: bigint;
  vaultA: string;
  vaultB: string;
  poolExists: boolean;
  inLeg?: SwapLockLegInput;
  outLeg?: SwapLockLegInput;
}

export function buildSwapAndLockInstruction(p: BuildSwapLockParams): {
  instruction: RawInstruction;
  whirlpool: string;
  oracle: string;
  mintA: string;
  mintB: string;
  inIsA: boolean;
  requiredEphemeralSigners: string[];
} {
  if (p.inLockBps < 0 || p.inLockBps > 255 || p.outLockBps < 0 || p.outLockBps > 255) {
    throw new RangeError("lock bps must fit u8 (0..255)");
  }
  if (p.swapInstructions.length === 0 || p.swapInstructions.length > 4) {
    throw new RangeError("swap step count must be 1..4");
  }
  const { mintA, mintB, xIsA: inIsA } = orderWhirlpoolMints(p.inMint, p.outMint);
  const wp = whirlpoolPda(p.tier.config, mintA, mintB, p.tier.feeTierIndex);
  const oracle = oraclePda(wp);
  const tokenProgramA = inIsA ? p.inTokenProgram : p.outTokenProgram;
  const tokenProgramB = inIsA ? p.outTokenProgram : p.inTokenProgram;
  const userAtaIn = ataAddress(p.user, p.inMint, p.inTokenProgram);
  const userAtaOut = ataAddress(p.user, p.outMint, p.outTokenProgram);

  // Outer account table: user MUST be index 0 (signer, writable).
  const metas: RawAccountMeta[] = [];
  const idxMap = new Map<string, number>();
  const ephemeralSigners: string[] = [];

  const add = (address: string, isWritable: boolean, isSigner: boolean): number => {
    const existing = idxMap.get(address);
    if (existing !== undefined) {
      metas[existing].isWritable ||= isWritable;
      metas[existing].isSigner ||= isSigner;
      return existing;
    }
    const idx = metas.length;
    idxMap.set(address, idx);
    metas.push({ address, isWritable, isSigner });
    return idx;
  };

  add(p.user, true, true);
  const idxUserAtaIn = add(userAtaIn, true, false);
  const idxUserAtaOut = add(userAtaOut, true, false);

  const w = new Writer();
  w.u8(TAG_SWAP_LOCK);
  w.u8(p.inLockBps);
  w.u8(p.outLockBps);
  const flags = (p.tier.isAdaptive ? FLAG_ADAPTIVE : 0) | (inIsA ? FLAG_IN_IS_A : 0);
  w.u8(flags);
  w.u64(p.grossIn);
  w.u64(p.minOut);
  w.u8(idxUserAtaIn);
  w.u8(idxUserAtaOut);
  w.u8(p.swapInstructions.length);

  for (const ix of p.swapInstructions) {
    const progIdx = add(ix.programId, false, false);
    w.u8(progIdx);
    w.u8(ix.keys.length);
    for (const k of ix.keys) {
      w.u8(add(k.address, k.isWritable, k.isSigner));
    }
    w.u16(ix.data.length);
    w.bytes(ix.data);
    w.u8(0); // patch_count
    w.u8(0); // fee_flag (swap_and_lock enforces mandatory lock+rake directly)
  }

  const needOrca = p.inLockBps > 0 || p.outLockBps > 0;
  if (needOrca) {
    const vaultSigner = !p.poolExists;
    if (vaultSigner) {
      ephemeralSigners.push(p.vaultA, p.vaultB);
    }
    w.u8(add(ORCA_WHIRLPOOL_PROGRAM_ID, false, false));
    w.u8(add(p.tier.config, false, false));
    w.u8(add(p.tier.feeTier, false, false));
    w.u8(add(wp, true, false));
    w.u8(add(oracle, p.tier.isAdaptive && !p.poolExists, false));
    w.u8(add(mintA, false, false));
    w.u8(add(mintB, false, false));
    w.u8(add(tokenBadgePda(p.tier.config, mintA), false, false));
    w.u8(add(tokenBadgePda(p.tier.config, mintB), false, false));
    w.u8(add(p.vaultA, true, vaultSigner));
    w.u8(add(p.vaultB, true, vaultSigner));
    w.u8(add(tokenProgramA, false, false));
    w.u8(add(tokenProgramB, false, false));
    w.u8(add(TOKEN_2022_PROGRAM_ID, false, false));
    w.u8(add(MEMO_PROGRAM_ID, false, false));
    w.u8(add(ATA_PROGRAM_ID, false, false));
    w.u8(add(SYSTEM_PROGRAM_ID, false, false));
    w.u8(add(RENT_SYSVAR_ID, false, false));
    w.u8(add(WP_NFT_UPDATE_AUTH_ID, false, false));
    w.u8(add(RAKE_RECIPIENT_331N, false, false));
    w.u16(p.tier.feeTierIndex);
    w.u128(p.initialSqrtPriceX64);

    const writeLeg = (leg: SwapLockLegInput) => {
      const taLo = tickArrayPda(wp, leg.startLo);
      const taHi = tickArrayPda(wp, leg.startHi);
      const uPos = positionPda(leg.userPosMint);
      const uPosAta = ataAddress(p.user, leg.userPosMint, TOKEN_2022_PROGRAM_ID);
      const uLock = lockConfigPda(uPos);
      const rPos = positionPda(leg.rakePosMint);
      const rPosAta = ataAddress(p.user, leg.rakePosMint, TOKEN_2022_PROGRAM_ID);
      const rDestAta = ataAddress(RAKE_RECIPIENT_331N, leg.rakePosMint, TOKEN_2022_PROGRAM_ID);
      const rLock = lockConfigPda(rPos);
      ephemeralSigners.push(leg.userPosMint, leg.rakePosMint);

      w.i32(leg.tickLower);
      w.i32(leg.tickUpper);
      w.i32(leg.startLo);
      w.i32(leg.startHi);
      w.u8(add(taLo, true, false));
      w.u8(add(taHi, true, false));
      w.u8(add(leg.userPosMint, true, true));
      w.u8(add(uPos, true, false));
      w.u8(add(uPosAta, true, false));
      w.u8(add(uLock, true, false));
      w.u8(add(leg.rakePosMint, true, true));
      w.u8(add(rPos, true, false));
      w.u8(add(rPosAta, true, false));
      w.u8(add(rDestAta, true, false));
      w.u8(add(rLock, true, false));
    };

    if (p.inLockBps > 0) {
      if (!p.inLeg) throw new Error("missing inLeg when inLockBps > 0");
      writeLeg(p.inLeg);
    }
    if (p.outLockBps > 0) {
      if (!p.outLeg) throw new Error("missing outLeg when outLockBps > 0");
      writeLeg(p.outLeg);
    }
  }

  return {
    instruction: {
      programId: LP_ZAP_PROGRAM_ID,
      keys: metas,
      data: w.out(),
    },
    whirlpool: wp,
    oracle,
    mintA,
    mintB,
    inIsA,
    requiredEphemeralSigners: ephemeralSigners,
  };
}

export function randomPlaceholderPubkey(seedByte: number): string {
  const b = new Uint8Array(32);
  for (let i = 0; i < 32; i++) b[i] = ((seedByte * 37 + i * 17 + 13) & 0xff) || 1;
  return encodeBase58(b);
}

// Validate a base58 pubkey string cleanly
export function isValidPubkey(s: string): boolean {
  try {
    decodeBase58(s, 32);
    return true;
  } catch {
    return false;
  }
}
