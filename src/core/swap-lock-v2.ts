// Byte-exact encoder for upgraded lp-zap (ETZVHjJs...) Tags 2/3/4:
//   Tag 2 = init_vault_pos (44 B, 30 accts)
//   Tag 3 = swap_and_lock_v2 (persistent ["rake_vault"] 10% rake + real user-wallet Orca NFTs)
//   Tag 4 = collect_rake_fees (1 B, 20 accts, permissionless strictly -> 331n ATAs)
// Mirrors /Users/stacc/lp-zap/src/rake_vault.rs field-for-field. Zero PRNG.

import {
  ATA_PROGRAM_ID,
  LP_ZAP_PROGRAM_ID,
  MEMO_PROGRAM_ID,
  ORCA_WHIRLPOOL_PROGRAM_ID,
  RAKE_RECIPIENT_331N,
  RENT_SYSVAR_ID,
  SYSTEM_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  WP_NFT_UPDATE_AUTH_ID,
  ataAddress,
  lockConfigPda,
  oraclePda,
  orderWhirlpoolMints,
  positionPda,
  tickArrayPda,
  tokenBadgePda,
  whirlpoolPda,
} from "./codec.ts";
import { FLAG_ADAPTIVE, FLAG_IN_IS_A } from "./swap-lock.ts";
import type { OrcaTierConfig } from "./tokens.ts";
import type { RawAccountMeta, RawInstruction } from "./txv1.ts";

export const TAG_INIT_VAULT_POS = 2;
export const TAG_SWAP_LOCK_V2 = 3;
export const TAG_COLLECT_RAKE_FEES = 4;

// Tag 2 flags
export const FLAG_V2_LEG_IS_A = 0x02;
export const FLAG_V2_SAVER_VAULT = 0x04;

// Tag 3 flags
export const FLAG_REUSE_IN_USER_POS = 0x04;
export const FLAG_TORO_AXIS = 0x08;
export const FLAG_REUSE_OUT_USER_POS = 0x10;
export const FLAG_REUSE_TORO_USER_POS = 0x20;
export const FLAG_USE_SHARED_VAULT = 0x40;
export const FLAG_SKIP_POS_METADATA = 0x80;

// Verified live mainnet PDAs & shared 58-address ALT (slot 483966193+)
export const RAKE_VAULT_PDA = "C3t8zErsavJ2ZRQtyRwxSMoQpdmFRRkLUdMhJxYua6UZ";
export const SAVER_VAULT_PDA = "6RR2NXVEpn8v6PjiY5qEGR6jRhEaZaLjQjb1wzipoQn6";
export const STATIC_ALT_ADDRESS = "cKNjtdLXw8fTxxcoxom9h2rbAT5UkTMdwg6QbamJnvE";

export interface VaultPosMeta {
  posMint: string;
  pos: string;
  posAta: string;
  tickLower: number;
  tickUpper: number;
  startLo: number;
  startHi: number;
  taLo: string;
  taHi: string;
}

export const FLAGSHIP_WSOL_USDC = {
  config: "12yTE48QR6bGK4EMcyY8XsARbX1TRTEbwHYSuuxR1Hp8",
  tier: "6assHYd5438D91RXfMUrETNqGHmcbfzFCJsBjHmbkeu9",
  feeTierIndex: 1032,
  tickSpacing: 128,
  whirlpool: "DNxvuj9ceC5TpA5tr3KPnuS7byHCgif8uoZod1bMTeWz",
  oracle: "8WbD4M6emGYhERrG6kzRCS6Hp7kdqBvqpwzCyVrxi2PU",
  mintA: "So11111111111111111111111111111111111111112",
  mintB: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  vaultA: "6QYHvWL9GemfmBVh1MYxifhFUMXCbUuxXcpLTdxaDjh5",
  vaultB: "38KFGDMuLWuLiqURKr9MobMqdctPqgwgkW8h4qG2YBer",
  rakeAtaA: "HkXojCYG2tHdvfFBDcbKLRt3NTjwXRSoKURr57UTC5EQ",
  rakeAtaB: "FhpP4cY3UjsPUv4QfgkcjvwNgQNjYgoA1PTUamkZZZzg",
  // Historical examples only. Resolve both sides from confirmed accounts for every build.
  rakeA: {
    posMint: "CP16cakSrHxA3fFMqZnt24BUPm2aC2BqhZPbELoePur1",
    pos: "GsAC2zxDkgF7vdC3A3QhomS62Wq4CzzLVmN8TDdqMRMc",
    posAta: "GwU9hrAs9Tbu2HUDbyFactcf8yVYNKJ9sn9WRHZY3yxw",
    tickLower: -28160,
    tickUpper: 443520,
    startLo: -33792,
    startHi: 439296,
    taLo: "EL2sGKqeXAuB2pxLuxxU3EYHqNRwBMSA9Xkd3jJ8u88P",
    taHi: "E9jpcSet6rPy7Q2bPVLpg2bVytnp2MXz79kk6xv7vFZE",
  } satisfies VaultPosMeta,
  rakeB: {
    posMint: "DWbCaTN3h4RZ4LnVV5R8yPpNF8gANfbA9Pu3S5J5arJo",
    pos: "E8SQ11n6yWEbnaMQQ1tZ8GUq56iovWra5pmYTnnPiBbj",
    posAta: "5sq5PT3kZvwUMvAyGhSSHEj5xPHk73zY1oV3q8PqLxw4",
    tickLower: -443520,
    tickUpper: -28416,
    startLo: -450560,
    startHi: -33792,
    taLo: "6jG3oxJ9hoLdfs2Q3rZZebWYYqTvKyHkxpLKEua5nU1K",
    taHi: "EL2sGKqeXAuB2pxLuxxU3EYHqNRwBMSA9Xkd3jJ8u88P",
  } satisfies VaultPosMeta,
  // Protocol-funded, finalized slot 485429984. Keep older frozen B as well:
  // any position is a candidate only after its current owner/range is decoded.
  rakeBReplacement: {
    posMint: "5qGb1XgWmErci9yHS5ekSqtEoL9n2ANtNqn96267Nfzi",
    pos: "8aWMPanAWkZGL6DTq5PeZvHFJz5vPFnChxvsmvcCrw9p",
    posAta: "2zqg55AYiQeXHFM7GDdBhGicx7Tiuq7p4mfmyKsSM1df",
    tickLower: -443520,
    tickUpper: -28672,
    startLo: -450560,
    startHi: -33792,
    taLo: "6jG3oxJ9hoLdfs2Q3rZZebWYYqTvKyHkxpLKEua5nU1K",
    taHi: "EL2sGKqeXAuB2pxLuxxU3EYHqNRwBMSA9Xkd3jJ8u88P",
  } satisfies VaultPosMeta,
} as const;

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
    for (let i = 0; i < 8; i++) {
      this.b.push(Number(x & 0xffn));
      x >>= 8n;
    }
  }
  u128(v: bigint) {
    let x = v;
    for (let i = 0; i < 16; i++) {
      this.b.push(Number(x & 0xffn));
      x >>= 8n;
    }
  }
  bytes(arr: Uint8Array) {
    for (const x of arr) this.b.push(x);
  }
  out(): Uint8Array {
    return Uint8Array.from(this.b);
  }
}

export interface LockLegV2Input {
  tickLower: number;
  tickUpper: number;
  startLo: number;
  startHi: number;
  userPosMint: string;
  reuseUserPos: boolean;
  rakePos: VaultPosMeta;
}

export interface BuildSwapLockV2Params {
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
  vaultA: string;
  vaultB: string;
  inLeg?: LockLegV2Input;
  outLeg?: LockLegV2Input;
  skipPosMetadata?: boolean;
}

export function buildSwapAndLockV2Instruction(p: BuildSwapLockV2Params): {
  instruction: RawInstruction;
  whirlpool: string;
  mintA: string;
  mintB: string;
  inIsA: boolean;
  requiredEphemeralSigners: Array<{ pubkey: string; role: string }>;
  legsMask: number;
} {
  if (p.inLockBps < 0 || p.inLockBps > 255 || p.outLockBps < 0 || p.outLockBps > 255) {
    throw new RangeError("lock bps must fit u8 (0..255)");
  }
  if (p.swapInstructions.length === 0 || p.swapInstructions.length > 4) {
    throw new RangeError("swap step count must be 1..4");
  }

  const { mintA, mintB, xIsA: inIsA } = orderWhirlpoolMints(p.inMint, p.outMint);
  const wp = whirlpoolPda(p.tier.config, mintA, mintB, p.tier.feeTierIndex);
  const tpA = inIsA ? p.inTokenProgram : p.outTokenProgram;
  const tpB = inIsA ? p.outTokenProgram : p.inTokenProgram;
  const userAtaIn = ataAddress(p.user, p.inMint, p.inTokenProgram);
  const userAtaOut = ataAddress(p.user, p.outMint, p.outTokenProgram);

  const metas: RawAccountMeta[] = [];
  const idxMap = new Map<string, number>();
  const ephemeralSigners: Array<{ pubkey: string; role: string }> = [];

  const add = (address: string, isWritable: boolean, isSigner: boolean): number => {
    const existing = idxMap.get(address);
    if (existing !== undefined) {
      metas[existing]!.isWritable ||= isWritable;
      metas[existing]!.isSigner ||= isSigner;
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

  const reuseIn = Boolean(p.inLockBps > 0 && p.inLeg?.reuseUserPos);
  const reuseOut = Boolean(p.outLockBps > 0 && p.outLeg?.reuseUserPos);
  // FLAG_USE_SHARED_VAULT intentionally left 0 so 100% of users hold real wallet-owned Orca NFTs!
  // FLAG_SKIP_POS_METADATA (0x80) ONLY for cold-wallet dual-new opens so total CPIs stay <= 64.
  const flags =
    (p.tier.isAdaptive ? FLAG_ADAPTIVE : 0) |
    (inIsA ? FLAG_IN_IS_A : 0) |
    (reuseIn ? FLAG_REUSE_IN_USER_POS : 0) |
    (reuseOut ? FLAG_REUSE_OUT_USER_POS : 0) |
    (p.skipPosMetadata ? FLAG_SKIP_POS_METADATA : 0);

  const w = new Writer();
  w.u8(TAG_SWAP_LOCK_V2);
  w.u8(p.inLockBps);
  w.u8(p.outLockBps);
  w.u8(flags);
  w.u64(p.grossIn);
  w.u64(p.minOut);
  w.u8(idxUserAtaIn);
  w.u8(idxUserAtaOut);
  w.u8(p.swapInstructions.length);

  for (const ix of p.swapInstructions) {
    w.u8(add(ix.programId, false, false));
    w.u8(ix.keys.length);
    for (const k of ix.keys) {
      w.u8(add(k.address, k.isWritable, k.isSigner));
    }
    w.u16(ix.data.length);
    w.bytes(ix.data);
    w.u8(0); // patch_count
    w.u8(0); // fee_flag
  }

  let legsMask = 0;
  const needOrca = p.inLockBps > 0 || p.outLockBps > 0;
  if (needOrca) {
    const rakeAtaA = ataAddress(RAKE_VAULT_PDA, mintA, tpA);
    const rakeAtaB = ataAddress(RAKE_VAULT_PDA, mintB, tpB);

    // OrcaCommonV2 (17 bytes)
    w.u8(add(ORCA_WHIRLPOOL_PROGRAM_ID, false, false));
    w.u8(add(p.tier.config, false, false));
    w.u8(add(wp, true, false));
    w.u8(add(mintA, false, false));
    w.u8(add(mintB, false, false));
    w.u8(add(p.vaultA, true, false));
    w.u8(add(p.vaultB, true, false));
    w.u8(add(tpA, false, false));
    w.u8(add(tpB, false, false));
    w.u8(add(TOKEN_2022_PROGRAM_ID, false, false));
    w.u8(add(MEMO_PROGRAM_ID, false, false));
    w.u8(add(ATA_PROGRAM_ID, false, false));
    w.u8(add(SYSTEM_PROGRAM_ID, false, false));
    w.u8(add(WP_NFT_UPDATE_AUTH_ID, false, false));
    w.u8(add(RAKE_VAULT_PDA, false, false));
    w.u8(add(rakeAtaA, true, false));
    w.u8(add(rakeAtaB, true, false));

    const writeLeg = (leg: LockLegV2Input, rolePrefix: "in" | "out") => {
      const taLo = tickArrayPda(wp, leg.startLo);
      const taHi = tickArrayPda(wp, leg.startHi);
      const uPos = positionPda(leg.userPosMint);
      const uPosAta = ataAddress(p.user, leg.userPosMint, TOKEN_2022_PROGRAM_ID);
      const uLock = lockConfigPda(uPos);
      if (!leg.reuseUserPos) {
        ephemeralSigners.push({ pubkey: leg.userPosMint, role: `${rolePrefix}UserPosMint` });
      }

      // LockLegV2 (26 bytes)
      w.i32(leg.tickLower);
      w.i32(leg.tickUpper);
      w.i32(leg.startLo);
      w.i32(leg.startHi);
      w.u8(add(taLo, true, false));
      w.u8(add(taHi, true, false));
      w.u8(add(leg.userPosMint, !leg.reuseUserPos, !leg.reuseUserPos));
      w.u8(add(uPos, true, false));
      w.u8(add(uPosAta, !leg.reuseUserPos, false));
      w.u8(add(uLock, !leg.reuseUserPos, false));
      w.u8(add(leg.rakePos.taLo, true, false));
      w.u8(add(leg.rakePos.taHi, true, false));
      w.u8(add(leg.rakePos.pos, true, false));
      w.u8(add(leg.rakePos.posAta, false, false));
    };

    if (p.inLockBps > 0) {
      if (!p.inLeg) throw new Error("missing inLeg when inLockBps > 0");
      writeLeg(p.inLeg, "in");
      legsMask |= 0x01 | 0x08;
    }
    if (p.outLockBps > 0) {
      if (!p.outLeg) throw new Error("missing outLeg when outLockBps > 0");
      writeLeg(p.outLeg, "out");
      legsMask |= 0x02 | 0x08;
    }
  }

  return {
    instruction: {
      programId: LP_ZAP_PROGRAM_ID,
      keys: metas,
      data: w.out(),
    },
    whirlpool: wp,
    mintA,
    mintB,
    inIsA,
    requiredEphemeralSigners: ephemeralSigners,
    legsMask,
  };
}

export interface BuildInitVaultPosParams {
  user: string;
  tier: OrcaTierConfig;
  mintA: string;
  mintB: string;
  tokenProgramA: string;
  tokenProgramB: string;
  vaultA: string;
  vaultB: string;
  poolExists: boolean;
  legIsA: boolean;
  saverVault?: boolean;
  seedAmount: bigint;
  tickLower: number;
  tickUpper: number;
  startLo: number;
  startHi: number;
  posMint: string;
  initialSqrtPriceX64: bigint;
}

export function buildInitVaultPosInstruction(p: BuildInitVaultPosParams): {
  instruction: RawInstruction;
  whirlpool: string;
  requiredEphemeralSigners: Array<{ pubkey: string; role: string }>;
} {
  const wp = whirlpoolPda(p.tier.config, p.mintA, p.mintB, p.tier.feeTierIndex);
  const oracle = oraclePda(wp);
  const vaultPda = p.saverVault ? SAVER_VAULT_PDA : RAKE_VAULT_PDA;
  const vaultAtaA = ataAddress(vaultPda, p.mintA, p.tokenProgramA);
  const vaultAtaB = ataAddress(vaultPda, p.mintB, p.tokenProgramB);
  const legMint = p.legIsA ? p.mintA : p.mintB;
  const legTp = p.legIsA ? p.tokenProgramA : p.tokenProgramB;
  const userAtaLeg = ataAddress(p.user, legMint, legTp);
  const taLo = tickArrayPda(wp, p.startLo);
  const taHi = tickArrayPda(wp, p.startHi);
  const pos = positionPda(p.posMint);
  const posAta = ataAddress(vaultPda, p.posMint, TOKEN_2022_PROGRAM_ID);
  const lockCfg = lockConfigPda(pos);

  const flags =
    (p.tier.isAdaptive ? FLAG_ADAPTIVE : 0) |
    (p.legIsA ? FLAG_V2_LEG_IS_A : 0) |
    (p.saverVault ? FLAG_V2_SAVER_VAULT : 0);

  const w = new Writer();
  w.u8(TAG_INIT_VAULT_POS);
  w.u8(flags);
  w.u64(p.seedAmount);
  w.i32(p.tickLower);
  w.i32(p.tickUpper);
  w.i32(p.startLo);
  w.i32(p.startHi);
  w.u16(p.tier.feeTierIndex);
  w.u128(p.initialSqrtPriceX64);

  const vaultSigner = !p.poolExists;
  const requiredEphemeralSigners: Array<{ pubkey: string; role: string }> = [];
  if (vaultSigner) {
    requiredEphemeralSigners.push({ pubkey: p.vaultA, role: "vaultA" });
    requiredEphemeralSigners.push({ pubkey: p.vaultB, role: "vaultB" });
  }
  requiredEphemeralSigners.push({
    pubkey: p.posMint,
    role: p.legIsA ? "rakePosMintA" : "rakePosMintB",
  });

  const keys: RawAccountMeta[] = [
    { address: p.user, isWritable: true, isSigner: true },
    { address: ORCA_WHIRLPOOL_PROGRAM_ID, isWritable: false, isSigner: false },
    { address: p.tier.config, isWritable: false, isSigner: false },
    { address: p.tier.feeTier, isWritable: false, isSigner: false },
    { address: wp, isWritable: true, isSigner: false },
    { address: oracle, isWritable: p.tier.isAdaptive && !p.poolExists, isSigner: false },
    { address: p.mintA, isWritable: false, isSigner: false },
    { address: p.mintB, isWritable: false, isSigner: false },
    { address: tokenBadgePda(p.tier.config, p.mintA), isWritable: false, isSigner: false },
    { address: tokenBadgePda(p.tier.config, p.mintB), isWritable: false, isSigner: false },
    { address: p.vaultA, isWritable: true, isSigner: vaultSigner },
    { address: p.vaultB, isWritable: true, isSigner: vaultSigner },
    { address: p.tokenProgramA, isWritable: false, isSigner: false },
    { address: p.tokenProgramB, isWritable: false, isSigner: false },
    { address: TOKEN_2022_PROGRAM_ID, isWritable: false, isSigner: false },
    { address: MEMO_PROGRAM_ID, isWritable: false, isSigner: false },
    { address: ATA_PROGRAM_ID, isWritable: false, isSigner: false },
    { address: SYSTEM_PROGRAM_ID, isWritable: false, isSigner: false },
    { address: RENT_SYSVAR_ID, isWritable: false, isSigner: false },
    { address: WP_NFT_UPDATE_AUTH_ID, isWritable: false, isSigner: false },
    { address: vaultPda, isWritable: false, isSigner: false },
    { address: vaultAtaA, isWritable: true, isSigner: false },
    { address: vaultAtaB, isWritable: true, isSigner: false },
    { address: userAtaLeg, isWritable: true, isSigner: false },
    { address: taLo, isWritable: true, isSigner: false },
    { address: taHi, isWritable: true, isSigner: false },
    { address: p.posMint, isWritable: true, isSigner: true },
    { address: pos, isWritable: true, isSigner: false },
    { address: posAta, isWritable: true, isSigner: false },
    { address: lockCfg, isWritable: true, isSigner: false },
  ];

  return {
    instruction: { programId: LP_ZAP_PROGRAM_ID, keys, data: w.out() },
    whirlpool: wp,
    requiredEphemeralSigners,
  };
}

export function buildCollectRakeFeesInstruction(p: {
  caller: string;
  whirlpool: string;
  mintA: string;
  mintB: string;
  vaultA: string;
  vaultB: string;
  tokenProgramA?: string;
  tokenProgramB?: string;
  rakePos: VaultPosMeta;
}): RawInstruction {
  const tpA = p.tokenProgramA ?? TOKEN_PROGRAM_ID;
  const tpB = p.tokenProgramB ?? TOKEN_PROGRAM_ID;
  return {
    programId: LP_ZAP_PROGRAM_ID,
    keys: [
      { address: p.caller, isWritable: true, isSigner: true },
      { address: ORCA_WHIRLPOOL_PROGRAM_ID, isWritable: false, isSigner: false },
      { address: p.whirlpool, isWritable: true, isSigner: false },
      { address: RAKE_VAULT_PDA, isWritable: false, isSigner: false },
      { address: p.rakePos.pos, isWritable: true, isSigner: false },
      { address: p.rakePos.posAta, isWritable: false, isSigner: false },
      { address: p.rakePos.taLo, isWritable: false, isSigner: false },
      { address: p.rakePos.taHi, isWritable: false, isSigner: false },
      { address: p.mintA, isWritable: false, isSigner: false },
      { address: p.mintB, isWritable: false, isSigner: false },
      { address: p.vaultA, isWritable: true, isSigner: false },
      { address: p.vaultB, isWritable: true, isSigner: false },
      { address: RAKE_RECIPIENT_331N, isWritable: false, isSigner: false },
      { address: ataAddress(RAKE_RECIPIENT_331N, p.mintA, tpA), isWritable: true, isSigner: false },
      { address: ataAddress(RAKE_RECIPIENT_331N, p.mintB, tpB), isWritable: true, isSigner: false },
      { address: tpA, isWritable: false, isSigner: false },
      { address: tpB, isWritable: false, isSigner: false },
      { address: MEMO_PROGRAM_ID, isWritable: false, isSigner: false },
      { address: ATA_PROGRAM_ID, isWritable: false, isSigner: false },
      { address: SYSTEM_PROGRAM_ID, isWritable: false, isSigner: false },
    ],
    data: Uint8Array.of(TAG_COLLECT_RAKE_FEES),
  };
}
