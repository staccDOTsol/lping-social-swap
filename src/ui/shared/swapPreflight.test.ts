import assert from "node:assert/strict";
import test from "node:test";
import { decodeBase64, encodeBase64, LP_ZAP_PROGRAM_ID, TOKEN_PROGRAM_ID } from "../../core/codec.ts";
import { readPreview } from "./preview.ts";
import { verifySwapInstruction } from "./swapWire.ts";
import { DEFAULT_TIER } from "../../core/tokens.ts";
import { buildSwapAndLockV2Instruction, FLAGSHIP_WSOL_USDC as F, STATIC_ALT_ADDRESS } from "../../core/swap-lock-v2.ts";
import { randomPlaceholderPubkey } from "../../core/swap-lock.ts";
import { compileUnsignedTransactionV0 } from "../../core/txv0.ts";
import { compileUnsignedTransactionV1 } from "../../core/txv1.ts";
import { readSimulation, selectSwapWire } from "./swapPreflight.ts";
import { parseUiAmount } from "./useSwapLock.ts";
import type { BuildTxResult, BuiltTxEntry } from "./useSwapLock.ts";

const payer = randomPlaceholderPubkey(10);
const mint = randomPlaceholderPubkey(11);
const intent = { payer, amount: "12350000", inBps: 45, outBps: 0, slippageBps: 50,
  inputMint: F.mintA, outputMint: F.mintB, tierId: DEFAULT_TIER.id,
  format: "v1" as const, positionMints: [mint] };

const zap = buildSwapAndLockV2Instruction({
  user: payer, inMint: F.mintA, outMint: F.mintB, inTokenProgram: TOKEN_PROGRAM_ID, outTokenProgram: TOKEN_PROGRAM_ID,
  inLockBps: 45, outLockBps: 0, grossIn: BigInt(intent.amount), minOut: 995000n,
  swapInstructions: [{ programId: randomPlaceholderPubkey(20), keys: [], data: Uint8Array.of(1) }],
  tier: DEFAULT_TIER, vaultA: F.vaultA, vaultB: F.vaultB,
  inLeg: { ...F.rakeA, userPosMint: mint, reuseUserPos: false, rakePos: F.rakeA },
});
const addresses = zap.instruction.keys.map(k => k.address);
function wire(format: "v0" | "v1"): BuiltTxEntry {
  const args: [string, string, typeof zap.instruction[]] = [payer, randomPlaceholderPubkey(12), [zap.instruction]];
  const tx = format === "v0"
    ? compileUnsignedTransactionV0(...args, [{ key: STATIC_ALT_ADDRESS, addresses }])
    : compileUnsignedTransactionV1(...args, { computeUnitLimit: 1_200_000, priorityFeeLamports: 10_000n, loadedAccountsDataSizeLimit: 67_108_864 });
  return {
    role: "swap_lock", format, wireBase64: tx.wireBase64, bytesLength: tx.txBytesLength,
    accountCount: tx.accountCount, exceedsLimit: false, exceedsAccountLimit: false,
    requiredEphemeralSigners: [{ pubkey: mint, role: "inUserPosMint" }],
  };
}
const v1 = wire("v1");
const v0 = wire("v0");
const built: BuildTxResult = {
  ok: true, format: "v1", txs: [v1], v0Txs: [v0], wireBase64: v1.wireBase64,
  v1WireBase64: v1.wireBase64, v0WireBase64: v0.wireBase64,
  exceedsV1Limit: false, exceedsV0Limit: false, exceedsAccountLimit: false,
  accountCount: v1.accountCount, txBytesLength: v1.bytesLength,
  requiredEphemeralSigners: v1.requiredEphemeralSigners,
  inputMint: F.mintA, outputMint: F.mintB, snapshotSlot: 123, legsMask: 9,
  poolExists: true, whirlpool: F.whirlpool, rakePositionsReady: { in: true, out: true },
  disclosure: { programId: LP_ZAP_PROGRAM_ID, signerCount: 2, inLockBps: 45, outLockBps: 0, slippageBps: 50 },
  breakdown: {
    tier: intent.tierId, grossIn: intent.amount, expectedSwapOut: "1000000", netUserOut: "1000000", minOut: "995000",
    inLock: { bps: 45, total: "55575", userSave: "50018", rake331n: "5557", usdTotal: 0 },
    outLock: { bps: 0, total: "0", userSave: "0", rake331n: "0", usdTotal: 0 },
  },
};

test("the selected wallet format determines the only wire eligible for simulation", () => {
  assert.equal(selectSwapWire(built, intent), v1);
  const legacy = { ...intent, format: "v0" as const };
  assert.equal(selectSwapWire(built, legacy), v0);
  assert.throws(() => selectSwapWire({ ...built, v0WireBase64: v1.wireBase64 }, legacy), /mismatch/);
  assert.throws(() => selectSwapWire({ ...built, exceedsV0Limit: true }, legacy), /unavailable/);
  assert.throws(() => selectSwapWire({ ...built, txs: [] }, intent), /unavailable/);
});

test("tick drift, setup-only HTTP 409 and mixed-version bundles block wallet approval", () => {
  const setup = { ...v1, role: "setup" as const };
  assert.throws(() => selectSwapWire({ ...built, ok: false, setupRequired: true, error: "RAKE_SETUP_REQUIRED" }, intent), /LP setup required/);
  assert.throws(() => selectSwapWire({ ...built, txs: [setup, v1] }, intent), /LP setup required/);
  assert.throws(() => selectSwapWire({ ...built, v0Txs: [v0, v0] }, intent), /LP setup required/);
  assert.throws(() => selectSwapWire({ ...built, rakePositionsReady: { in: false, out: true } }, intent), /position unavailable/);
});

test("a substituted wallet, position mint or swap-only downgrade is refused", () => {
  for (const format of ["v1", "v0"] as const) {
    assert.throws(() => selectSwapWire(built, { ...intent, format, payer: mint }), /Signer mismatch/);
    assert.throws(() => selectSwapWire(built, { ...intent, format, positionMints: [] }), /position signer/);
    assert.throws(() => selectSwapWire({ ...built, disclosure: { ...built.disclosure, inLockBps: 0 } }, { ...intent, format }), /settings changed/);
    assert.throws(() => selectSwapWire(built, { ...intent, format, amount: "500" }), /settings changed/);
  }
});

test("incomplete simulations and missing or incorrect executed lock legs fail closed", () => {
  const success = { err: null, unitsConsumed: 123, logs: ["Program log: lp_zap:v2:legs=9"] };
  assert.equal(readSimulation(success, 1).ok, true);
  assert.equal(readSimulation(success, 3).ok, false);
  assert.equal(readSimulation({ ...success, logs: ["Program log: lp_zap:v2:legs=11"] }, 3).ok, true);
  assert.equal(readSimulation({ ...success, logs: [] }, 1).ok, false);
  assert.equal(readSimulation({ ...success, logs: [] }, 1, true).ok, true);
  assert.equal(readSimulation({ ...success, logs: ["Program log: lp_zap:v2:legs=1"] }, 1, true).ok, false);
  assert.equal(readSimulation(success, 1, false).ok, false);
  assert.equal(readSimulation({ ...success, logs: ["Program log: lp_zap:v2:legs=1"] }, 1).ok, false);
  for (const val of [undefined, {}, { unitsConsumed: 12 }, { err: null }, { err: null, unitsConsumed: 0 }]) {
    assert.equal(readSimulation(val, 0).ok, false);
  }
  for (const code of [16, 19]) {
    const failed = readSimulation({ err: { InstructionError: [2, { Custom: code }] }, unitsConsumed: 123,
      logs: [`Program ${LP_ZAP_PROGRAM_ID} failed: custom program error: 0x${code.toString(16)}`] }, 1);
    assert.equal(failed.ok, false);
    assert.match(failed.err!, /LP position/);
  }
});

test("read-only links bind the requested address, decimal amount and lock legs", () => {
  const config = readPreview(new URLSearchParams({ previewWallet: payer, amount: "12.35", inBps: "45", outBps: "0" }));
  assert.deepEqual(config, { wallet: payer, amount: "12.35", inBps: 45, outBps: 0, error: null });
  assert.equal(readPreview(new URLSearchParams({ inBps: "0", outBps: "0" })), null);
  for (const query of ["previewWallet=", "previewWallet=bad", "previewWallet=" + payer + "&outBps=256"]) {
    assert.ok(readPreview(new URLSearchParams(query))?.error);
  }
});

test("the exact simulation wire must encode the confirmed Tag 3 terms for both v0+ALT and v1", async () => {
  for (const entry of [v0, v1]) {
    const terms = { ...intent, format: entry.format };
    const check = (change = {}, pool = built.whirlpool, minOut = "995000", alt = addresses) =>
      verifySwapInstruction(entry, { ...terms, ...change }, minOut, pool, async () => alt);
    await check();
    await assert.rejects(check({ amount: "12349999" }), /instruction changed/);
    await assert.rejects(check({ inBps: 0 }), /instruction changed/);
    await assert.rejects(check({ inputMint: F.mintB, outputMint: F.mintA }), /instruction changed/);
    await assert.rejects(check({}, F.whirlpool, "994999"), /instruction changed/);
    await assert.rejects(check({}, mint), /destination changed/);
    if (entry.format === "v0") await assert.rejects(check({}, F.whirlpool, "995000", []), /lookup address/);
    const wire = decodeBase64(entry.wireBase64);
    wire[entry.format === "v0" ? 1 : wire.length - 1] = 1;
    const wireBase64 = encodeBase64(wire);
    const tampered = { ...entry, wireBase64 };
    const response = entry.format === "v1"
      ? { ...built, txs: [tampered], v1WireBase64: wireBase64 }
      : { ...built, v0Txs: [tampered], v0WireBase64: wireBase64 };
    assert.throws(() => selectSwapWire(response, terms), /Signer mismatch/);
  }
});

test("stale snapshots, mask conflicts, missing minima and altered LP splits stop before approval", () => {
  assert.throws(() => selectSwapWire({ ...built, snapshotSlot: undefined }, intent), /settings changed/);
  assert.throws(() => selectSwapWire({ ...built, legsMask: 1 }, intent), /settings changed/);
  assert.throws(() => selectSwapWire({ ...built, ok: false, error: "TICK_MOVED" }, intent), /TICK_MOVED/);
  const breakdown = built.breakdown!;
  for (const change of [{ minOut: "0" }, { minOut: "994999" }, { netUserOut: "0" }, { inLock: { ...breakdown.inLock!, total: "0" } }]) {
    assert.throws(() => selectSwapWire({ ...built, breakdown: { ...breakdown, ...change } }, intent), /lock split/);
  }
  const success = { err: null, unitsConsumed: 123, logs: ["Program log: lp_zap:v2:legs=0"] };
  assert.equal(readSimulation(success, 0).ok, true);
  assert.equal(readSimulation({ ...success, logs: [...success.logs, ...success.logs] }, 0).ok, false);
  assert.equal(readSimulation(success, 1).ok, false);
});

test("atomic sizing preserves exact SOL and USDC inputs and refuses fractional atomic units", () => {
  assert.equal(parseUiAmount("0.010000001", 9), 10_000_001n);
  assert.equal(parseUiAmount("6.060251", 6), 6_060_251n);
  assert.equal(parseUiAmount("12.35000000", 6), 12_350_000n);
  assert.equal(parseUiAmount("0.010000001", 6), 0n);
  assert.equal(parseUiAmount("9007199254.740993", 6), 9_007_199_254_740_993n);
});
