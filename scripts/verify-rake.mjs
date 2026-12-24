// Mainnet read-only integration check. No keys, signatures, claims or broadcasts.
// Run "npm run build:worker && node scripts/verify-rake.mjs > results.json".
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import {
  RAKE_RECIPIENT_331N, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, ORCA_FEE_AUTHORITY_12NQ,
  ORCA_WHIRLPOOL_PROGRAM_ID, ataAddress, encodeBase58, positionPda, lockConfigPda,
} from "../src/core/codec.ts";
import { randomPlaceholderPubkey, calcLockSplit } from "../src/core/swap-lock.ts";
import { RAKE_VAULT_PDA, FLAGSHIP_WSOL_USDC as F, buildSwapAndLockV2Instruction } from "../src/core/swap-lock-v2.ts";
import { DEFAULT_TIER } from "../src/core/tokens.ts";
import { compileUnsignedTransactionV1 } from "../src/core/txv1.ts";
import {
  fetchJupiterQuoteBestFit, fetchJupiterSwapInstructions, jupIxToRaw, makeHolosolRidealongIx,
  confirmedAccounts, DEFAULT_RPC_FALLBACKS, QUOTE_ACCOUNT_RPC, HOLOSOL_TREASURY, rpcRequest,
} from "../src/worker/solana.ts";

const nativeFetch = globalThis.fetch;
globalThis.fetch = (url, init = {}) => {
  if (url === QUOTE_ACCOUNT_RPC) {
    assert.ok(["getMultipleAccounts", "getTokenAccountsByOwner"].includes(JSON.parse(init.body).method));
  } else if (!DEFAULT_RPC_FALLBACKS.includes(url)) {
    const u = new URL(url);
    assert.equal(u.origin, "https://lite-api.jup.ag");
    assert.ok(["/price/v3", "/swap/v1/quote", "/swap/v1/swap-instructions"].includes(u.pathname));
  } else {
    const { method, params } = JSON.parse(init.body);
    assert.ok(["getAccountInfo", "getTokenAccountsByOwner", "getMultipleAccounts",
      "getLatestBlockhash", "simulateTransaction"].includes(method));
    if (method === "simulateTransaction") {
      const w = Buffer.from(params[0], "base64");
      assert.equal(params[1].sigVerify, false);
      assert.equal(w[0], 0x81);
      assert.ok(w[1] && w.subarray(-64 * w[1]).every(x => !x));
    }
  }
  return nativeFetch(url, { ...init, redirect: "error" });
};
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const bundle = readFileSync(new URL("../dist-worker/worker.js", import.meta.url), "utf8");
const workerCode = bundle.replaceAll('"cloudflare:workers"', '"data:text/javascript,export%20class%20DurableObject%20%7B%7D"');
const { default: worker } = await import("data:text/javascript;base64," + Buffer.from(workerCode).toString("base64"));
const report = { workerSha256: sha256(bundle), pool: F.whirlpool, cluster: "mainnet-beta", verified: false };
const print = console.log;
console.log = () => {}; // keep stdout a single JSON document even with Worker request logs

async function request(path, body) {
  const result = await worker.fetch(new Request("https://jup.lping.fun/api/" + path,
    body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), {}, {});
  const json = await result.json();
  if (!json.ok && !json.setupRequired) throw Error(json.error);
  return { json, status: result.status };
}
async function build(label, user, reverse, inBps = 45, outBps = 0) {
  const params = {
    inputMint: reverse ? F.mintB : F.mintA, outputMint: reverse ? F.mintA : F.mintB,
    amount: reverse ? "100000" : "10000000", inBps, outBps, slippageBps: 50,
  };
  const { json: q } = await request("quote?" + new URLSearchParams(params));
  const body = { user, ...params, txFormat: "v1" };
  const { json: j, status } = await request("build-tx", body);
  report[label] = {
    body, status, slot: j.snapshotSlot, tick: j.tickCurrent, ready: j.rakePositionsReady,
    error: j.error, wire: !!j.v1WireBase64, quote: {
      slot: q.snapshotSlot, tick: q.tickCurrent, ready: q.rakePositionsReady, inRange: q.inRange, outRange: q.outRange,
    },
  };
  assert.equal(j.whirlpool, F.whirlpool);
  assert.equal(j.inputMint, params.inputMint);
  assert.equal(j.outputMint, params.outputMint);
  assert.equal(q.setupRequired, j.setupRequired);
  assert.deepEqual(q.rakePositionsReady, j.rakePositionsReady);
  if (j.setupRequired) {
    assert.equal(status, 409);
    assert.equal(j.error, "RAKE_SETUP_REQUIRED");
    assert.ok(!j.wireBase64 && !j.v1WireBase64 && !j.v0WireBase64 && !j.txs && !j.v0Txs);
    assert.equal(j.userSetupRequired, false);
    assert.equal(j.setupOwner, RAKE_VAULT_PDA);
    assert.ok(!j.setupPlan);

  } else {
    assert.equal(status, 200);
    assert.equal(j.txs.length, 1);
    assert.equal(j.txs[0].role, "swap_lock");
    assert.equal(j.legsMask, (inBps ? 9 : 0) | (outBps ? 10 : 0));
    assert.equal(j.breakdown.inLock.bps, inBps);
    assert.equal(j.breakdown.outLock.bps, outBps);
  }
  return { body, j };
}
async function simulate(label, b64, addresses) {
  const bytes = Buffer.from(b64, "base64");
  assert.ok(bytes.length <= 4096 && bytes[41] <= 64);
  const { value: v, context } = await rpcRequest(DEFAULT_RPC_FALLBACKS, "simulateTransaction", [
    b64, { encoding: "base64", commitment: "confirmed", sigVerify: false, replaceRecentBlockhash: true,
      accounts: { encoding: "base64", addresses } }], 15000);
  report[label] = {
    slot: context.slot, err: v.err, units: v.unitsConsumed, fee: v.fee, bytes: bytes.length,
    keys: bytes[41], unsignedSignatures: bytes[1], sha256: sha256(bytes),
    logs: v.logs?.filter(l => /lp_zap:|failed|LockPosition|truncated/i.test(l)),
  };
  assert.equal(v.err, null, label + " failed " + JSON.stringify(v.err));
  assert.ok(v.unitsConsumed > 0);
  assert.equal(v.accounts.length, addresses.length);
  return v.accounts;
}

const data = account => Buffer.from(account.data[0], "base64");
const address = (bytes, offset) => encodeBase58(bytes.subarray(offset, offset + 32));
function liquidity(position) {
  assert.equal(position.owner, ORCA_WHIRLPOOL_PROGRAM_ID);
  const d = data(position);
  assert.equal(d.length, 216);
  assert.equal(address(d, 8), F.whirlpool);
  return d.readBigUInt64LE(72) + (d.readBigUInt64LE(80) << 64n);
}
function inspect(owner, mint, [position, ata, lock], range) {
  const d = data(position), nft = data(ata);
  assert.equal(address(d, 40), mint);
  assert.equal(ata.owner, TOKEN_2022_PROGRAM_ID);
  assert.equal(address(nft, 0), mint);
  assert.equal(address(nft, 32), owner);
  assert.equal(nft.readBigUInt64LE(64), 1n);
  assert.equal(nft[108], 2);
  assert.equal(lock.owner, ORCA_WHIRLPOOL_PROGRAM_ID);
  const tickLower = d.readInt32LE(88), tickUpper = d.readInt32LE(92);
  if (range) {
    assert.equal(range.tickLower, tickLower);
    assert.equal(range.tickUpper, tickUpper);
  }
  const amount = liquidity(position);
  assert.ok(amount > 0n);
  return { position: positionPda(mint), tickLower, tickUpper, frozen: true, liquidity: String(amount) };
}
function addresses(owner, mint) {
  const pos = positionPda(mint);
  return [pos, ataAddress(owner, mint, TOKEN_2022_PROGRAM_ID), lockConfigPda(pos)];
}
async function checkReady(label, { body, j }) {
  const rake = j.rakePositions.in;
  assert.ok(body.inputMint === F.mintA ? rake.tickLower > j.tickCurrent : rake.tickUpper < j.tickCurrent);
  const { value: [prior] } = await confirmedAccounts(DEFAULT_RPC_FALLBACKS, [rake.pos], j.snapshotSlot);
  const before = liquidity(prior);
  const mint = j.requiredEphemeralSigners.find(s => s.role === "inUserPosMint")?.pubkey;
  const post = await simulate(label, j.v1WireBase64, [rake.pos, ...(mint ? addresses(body.user, mint) : [j.reusedPositions.in])]);
  report[label].rake = { position: rake.pos, liquidityBefore: String(before), liquidityAfter: String(liquidity(post[0])) };
  assert.ok(liquidity(post[0]) > before);
  if (mint) report[label].user = inspect(body.user, mint, post.slice(1), rake);
  else assert.ok(liquidity(post[1]) > 0n);
}
async function verify() {
  // Existing public project accounts are simulation payers only.
  const b = await build("B", HOLOSOL_TREASURY, true);
  const { body, j } = b;
  if (j.ok) {
    await checkReady("existingB", b);
  } else {
    report.B.protocolSetupUnavailable = true;
    assert.equal(j.userSetupRequired, false);
    assert.ok(!j.setupPlan);
  }

  const a = await build("A", ORCA_FEE_AUTHORITY_12NQ, false);
  assert.ok(a.j.ok, "A no longer available, check current pool tick");
  await checkReady("existingA", a);
  const original = await build("original", RAKE_RECIPIENT_331N, true);
  assert.equal(original.j.setupRequired, j.setupRequired);
  const dual = await build("dual", ORCA_FEE_AUTHORITY_12NQ, false, 45, 45);
  if (j.setupRequired) {
    assert.equal(dual.j.userSetupRequired, false);
    assert.equal(dual.j.rakePositionsReady.out, false);
    assert.ok(!dual.j.setupPlan);
  }
  report.verified = true;
}
try { await verify(); } catch (e) { console.error(e.message); process.exitCode = 1; }
print(JSON.stringify(report, null, 2));
