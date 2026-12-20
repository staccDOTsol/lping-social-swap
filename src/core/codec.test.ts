import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ataAddress,
  LP_ZAP_PROGRAM_ID,
  ORCA_FEE_AUTHORITY_12NQ,
  RAKE_RECIPIENT_331N,
  TOKEN_PROGRAM_ID,
  singleSidedTickRange,
  orderWhirlpoolMints,
  whirlpoolPda,
} from "./codec.ts";
import {
  calcLockSplit,
  computeSwapLockBreakdown,
  buildSwapAndLockInstruction,
  randomPlaceholderPubkey,
  isValidPubkey,
  DEFAULT_IN_LOCK_BPS,
  DEFAULT_OUT_LOCK_BPS,
  TAG_SWAP_LOCK,
} from "./swap-lock.ts";
import { compileUnsignedTransactionV1, V1_VERSION_PREFIX, V1_MAX_TX_BYTES } from "./txv1.ts";
import { DEFAULT_TIER, POPULAR_TOKENS } from "./tokens.ts";

test("default 0.45% IN / 0.45% OUT lock math and 10% rake to 331n", () => {
  assert.equal(DEFAULT_IN_LOCK_BPS, 45);
  assert.equal(DEFAULT_OUT_LOCK_BPS, 45);
  const split = calcLockSplit(1_000_000_000n, 45);
  assert.equal(split.total, 4_500_000n);
  assert.equal(split.rake331n, 450_000n);
  assert.equal(split.userSave, 4_050_000n);
  assert.equal(split.userSave + split.rake331n, split.total);
  const zero = calcLockSplit(1_000_000_000n, 0);
  assert.equal(zero.total, 0n);
  assert.equal(zero.rake331n, 0n);
  assert.throws(() => calcLockSplit(1_000_000n, 256));
});

test("single-sided Orca tick ranges strictly isolate token A vs token B", () => {
  const a = singleSidedTickRange(-28215, 128, true);
  assert.ok(a.tickLower > -28215 && a.tickUpper > a.tickLower);
  const b = singleSidedTickRange(-28215, 128, false);
  assert.ok(b.tickUpper <= -28215 && b.tickLower < b.tickUpper);
});

test("swap_and_lock builds valid TransactionV1 (0x81) under 4096 bytes for both 45/45 and 0/0", () => {
  const sol = POPULAR_TOKENS[0];
  const usdc = POPULAR_TOKENS[1];
  const user = ORCA_FEE_AUTHORITY_12NQ;
  const bh = "11111111111111111111111111111111";

  const { mintA, mintB } = orderWhirlpoolMints(sol.mint, usdc.mint);
  const wp = whirlpoolPda(DEFAULT_TIER.config, mintA, mintB, DEFAULT_TIER.feeTierIndex);
  assert.equal(wp.length > 30, true);
  assert.ok(ataAddress(RAKE_RECIPIENT_331N, usdc.mint, TOKEN_PROGRAM_ID).length > 30);

  const built45 = buildSwapAndLockInstruction({
    user,
    inMint: sol.mint,
    outMint: usdc.mint,
    inTokenProgram: TOKEN_PROGRAM_ID,
    outTokenProgram: TOKEN_PROGRAM_ID,
    inLockBps: 45,
    outLockBps: 45,
    grossIn: 100_000_000n,
    minOut: 5_000_000n,
    swapInstructions: [
      {
        programId: "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
        keys: [
          { address: user, isSigner: true, isWritable: true },
          { address: sol.mint, isSigner: false, isWritable: false },
          { address: usdc.mint, isSigner: false, isWritable: false },
        ],
        data: Uint8Array.of(1, 2, 3, 4),
      },
    ],
    tier: DEFAULT_TIER,
    initialSqrtPriceX64: 4_500_000_000_000_000_000n,
    vaultA: randomPlaceholderPubkey(1),
    vaultB: randomPlaceholderPubkey(2),
    poolExists: false,
    inLeg: {
      tickLower: -28032,
      tickUpper: -27904,
      startLo: -33792,
      startHi: -33792,
      userPosMint: randomPlaceholderPubkey(3),
      rakePosMint: randomPlaceholderPubkey(4),
    },
    outLeg: {
      tickLower: -28416,
      tickUpper: -28288,
      startLo: -33792,
      startHi: -33792,
      userPosMint: randomPlaceholderPubkey(5),
      rakePosMint: randomPlaceholderPubkey(6),
    },
  });

  assert.equal(built45.instruction.programId, LP_ZAP_PROGRAM_ID);
  assert.equal(built45.instruction.data[0], TAG_SWAP_LOCK);
  assert.equal(built45.instruction.data[1], 45);
  assert.equal(built45.instruction.data[2], 45);

  const tx45 = compileUnsignedTransactionV1(user, bh, [built45.instruction], {
    computeUnitLimit: 900_000,
    priorityFeeLamports: 10_000n,
  });
  assert.equal(tx45.wireBytes[0], V1_VERSION_PREFIX);
  assert.equal(tx45.exceedsV1Limit, false);
  assert.equal(tx45.exceedsAccountLimit, false);
  assert.ok(tx45.txBytesLength < V1_MAX_TX_BYTES, `tx too large: ${tx45.txBytesLength}`);

  const built0 = buildSwapAndLockInstruction({
    user,
    inMint: sol.mint,
    outMint: usdc.mint,
    inTokenProgram: TOKEN_PROGRAM_ID,
    outTokenProgram: TOKEN_PROGRAM_ID,
    inLockBps: 0,
    outLockBps: 0,
    grossIn: 100_000_000n,
    minOut: 5_000_000n,
    swapInstructions: [
      {
        programId: "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
        keys: [{ address: user, isSigner: true, isWritable: true }],
        data: Uint8Array.of(9, 8, 7),
      },
    ],
    tier: DEFAULT_TIER,
    initialSqrtPriceX64: 4_500_000_000_000_000_000n,
    vaultA: randomPlaceholderPubkey(1),
    vaultB: randomPlaceholderPubkey(2),
    poolExists: true,
  });
  assert.equal(built0.instruction.data[1], 0);
  assert.equal(built0.instruction.data[2], 0);
  assert.equal(built0.requiredEphemeralSigners.length, 0);

  const brk = computeSwapLockBreakdown({
    grossIn: 100_000_000n,
    expectedSwapOut: 5_900_000n,
    inLockBps: 45,
    outLockBps: 45,
    poolExists: false,
    tickArraysToInit: 1,
  });
  assert.equal(brk.positionCount, 4);
  assert.equal(brk.inLock.total, 450_000n);
  assert.equal(brk.inLock.rake331n, 45_000n);
  assert.ok(brk.estimatedRentLamports > 0n);
  assert.ok(isValidPubkey(LP_ZAP_PROGRAM_ID));
});
