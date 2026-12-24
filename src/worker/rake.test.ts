// Deterministic account-layout regressions only. scripts/verify-rake.mjs
// separately exercises the real Worker and confirmed mainnet simulations.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  ORCA_WHIRLPOOL_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, ataAddress,
  decodeBase58, positionPda, tickArrayPda,
} from "../core/codec.ts";
import { randomPlaceholderPubkey } from "../core/swap-lock.ts";
import { FLAGSHIP_WSOL_USDC as F, RAKE_VAULT_PDA } from "../core/swap-lock-v2.ts";
import { DEFAULT_TIER } from "../core/tokens.ts";
import {
  rpcRequest, DEFAULT_RPC_FALLBACKS, QUOTE_ACCOUNT_RPC, confirmedAccounts, decodeMint, decodeWhirlpoolAccount, discoverFrozenOrcaPositions,
  fetchJupiterQuote, lockState, resolveRakeAndUserPositions,
} from "./solana.ts";

const rpcUrls = ["https://unit.invalid/"];
const owner = RAKE_VAULT_PDA;
const user = randomPlaceholderPubkey(200);
const options = {
  rpcUrls, user, whirlpool: F.whirlpool, tickCurrent: -28459, tickSpacing: 128,
  inIsA: false, needIn: true, needOut: true, minContextSlot: 98,
};

function rpc(t: TestContext, handle: (method: string, params: any[]) => unknown) {
  t.mock.method(globalThis, "fetch", async (_: unknown, init: RequestInit) => {
    const req = JSON.parse(init.body as string);
    return Response.json({ result: handle(req.method, req.params) });
  });
}
function account(bytes: Buffer, program = ORCA_WHIRLPOOL_PROGRAM_ID) {
  return { owner: program, data: bytes.toString("base64"), lamports: 1 };
}
function token(mint: string, who = owner) {
  const d = Buffer.alloc(166);
  d.set(decodeBase58(mint), 0);
  d.set(decodeBase58(who), 32);
  d.writeBigUInt64LE(1n, 64);
  d[108] = 2;
  d[165] = 2;
  return d;
}
function item(mint: string, who = owner, d = token(mint, who)) {
  return { pubkey: ataAddress(who, mint, TOKEN_2022_PROGRAM_ID), account: account(d, TOKEN_2022_PROGRAM_ID) };
}
function position(mint: string, lo = -443520, hi = -28672) {
  const d = Buffer.alloc(216);
  d.set([170, 188, 143, 228, 122, 64, 247, 208]);
  d.set(decodeBase58(F.whirlpool), 8);
  d.set(decodeBase58(mint), 40);
  d.writeInt32LE(lo, 88);
  d.writeInt32LE(hi, 92);
  return d;
}
const reply = (value: unknown, slot = 100) => ({ value, context: { slot } });

test("a valid dynamic replacement after 100 other NFTs is selected for either B direction", async t => {
  const newer = randomPlaceholderPubkey(170);
  const tokens = Array.from({ length: 100 }, (_, i) => item(randomPlaceholderPubkey(i)));
  const entries = [F.rakeB, F.rakeA, { posMint: newer, tickLower: -443520, tickUpper: -28672 }];
  const accounts = new Map(entries.map(p => [positionPda(p.posMint), account(position(p.posMint, p.tickLower, p.tickUpper))]));
  const batches: number[] = [];
  rpc(t, (method, [key, conf, slice]) => {
    if (method === "getTokenAccountsByOwner") {
      assert.equal(slice.minContextSlot, 98);
      return reply(key === owner ? [...tokens, ...entries.map(p => item(p.posMint))] : [], 99);
    }
    assert.equal(method, "getMultipleAccounts");
    assert.equal(conf.minContextSlot, 99);
    batches.push(key.length);
    return reply(key.map((k: string) => accounts.get(k) ?? null));
  });
  const b = await resolveRakeAndUserPositions(options);
  assert.equal(b.rakeIn?.posMint, newer);
  assert.equal(b.rakeIn?.taHi, tickArrayPda(F.whirlpool, -33792));
  assert.equal(b.rakeOut?.posMint, F.rakeA.posMint);
  assert.equal(b.userIn, null);
  const a = await resolveRakeAndUserPositions({ ...options, inIsA: true });
  assert.deepEqual(a.rakeOut, b.rakeIn);
  assert.deepEqual(a.rakeIn, b.rakeOut);
  assert.deepEqual(batches, [100, 3, 100, 3]);
});

test("discovery enforces account program, canonical ATA, frozen state, owner, amount, pool, mint and exact layout", async t => {
  const m = randomPlaceholderPubkey;
  const bad = [0, 1, 2].map(i => token(m(i)));
  bad[0][108] = 1;
  bad[1][64] = 2;
  bad[2][165] = 1;
  const rejected = [
    ...bad.map((d, i) => item(m(i), owner, d)), item(m(3), user),
    { ...item(m(4)), pubkey: user }, { ...item(m(5)), account: account(token(m(5)), TOKEN_PROGRAM_ID) },
  ];
  const positions = [position(m(6)), position(m(7)), position(m(8)), position(m(9)), position(m(10)), position(m(11))];
  positions[0][0] ^= 1;
  positions[1][8] ^= 1;
  positions[2][40] ^= 1;
  positions[3] = positions[3].subarray(0, 96);
  rpc(t, (method, [keys]) => {
    if (method === "getTokenAccountsByOwner") {
      return reply([...rejected, ...positions.map((_, i) => item(m(i + 6)))]);
    }
    assert.deepEqual(keys, positions.map((_, i) => positionPda(m(i + 6))));
    return reply(positions.map((d, i) => account(d, i === 4 ? TOKEN_PROGRAM_ID : undefined)));
  });
  const found = await discoverFrozenOrcaPositions(rpcUrls, owner, F.whirlpool);
  assert.deepEqual(found.map(p => p.posMint), [m(11)]);
});

test("short, stale or failed RPC snapshots never authorize setup", async t => {
  rpc(t, (method, [key]) => {
    if (method === "getTokenAccountsByOwner") throw Error("RPC failed");
    return key.length === 2 ? reply([null]) : reply([null], 20);
  });
  await assert.rejects(confirmedAccounts(rpcUrls, [F.mintA, F.mintB]));
  await assert.rejects(confirmedAccounts(rpcUrls, [F.mintA], 21));
  await assert.rejects(resolveRakeAndUserPositions(options), /RPC failed/);
});

test("invalid flagship account is unavailable, never a new pool", async t => {
  const mint = Buffer.alloc(82);
  mint[45] = 1;
  mint[44] = 9;
  const usdc = Buffer.from(mint);
  usdc[44] = 6;
  const malformed = account(Buffer.alloc(653));
  assert.equal(decodeWhirlpoolAccount(F.whirlpool, malformed).exists, false);
  rpc(t, () => reply([malformed, account(mint, TOKEN_PROGRAM_ID), account(usdc, TOKEN_PROGRAM_ID)]));
  await assert.rejects(lockState({
    rpcUrls, tier: DEFAULT_TIER, mintA: F.mintA, mintB: F.mintB, whirlpool: F.whirlpool,
    inIsA: true, inBps: 45, outBps: 45,
  }), /Invalid Whirlpool/);
});

test("uses actual mint decimals, rejects uninitialized mints and non-mints", () => {
  const d = Buffer.alloc(82);
  d[44] = 5;
  assert.throws(() => decodeMint(account(d, TOKEN_PROGRAM_ID)));
  d[45] = 1;
  assert.equal(decodeMint(account(d, TOKEN_PROGRAM_ID)).decimals, 5);
  const extended = Buffer.concat([d, Buffer.alloc(100)]);
  extended[165] = 1;
  assert.equal(decodeMint(account(extended, TOKEN_2022_PROGRAM_ID)).decimals, 5);
  extended[165] = 2;
  assert.throws(() => decodeMint(account(extended, TOKEN_2022_PROGRAM_ID)));
  assert.throws(() => decodeMint(null));
});

test("Jupiter quote must match the user's exact input, pair and slippage", async t => {
  const opts = { inputMint: F.mintA, outputMint: F.mintB, amount: 10000n, slippageBps: 50 };
  const q = { inputMint: F.mintA, outputMint: F.mintB, inAmount: "10000", swapMode: "ExactIn",
    outAmount: "500", otherAmountThreshold: "497", slippageBps: 50 };
  let reply: Record<string, unknown> = q;
  t.mock.method(globalThis, "fetch", async () => Response.json(reply));
  await fetchJupiterQuote(opts);
  for (const mismatch of [{ inputMint: "unknown" }, { inAmount: "10001" }, { slippageBps: 5000 },
    { otherAmountThreshold: "0" }, { otherAmountThreshold: "496" }, { otherAmountThreshold: "501" }, { swapMode: "ExactOut" }]) {
    reply = { ...q, ...mismatch };
    await assert.rejects(fetchJupiterQuote(opts), /does not match/);
  }
});

test("build endpoint withholds missing B, adopts a later replacement, and rejects mid-build drift", async t => {
  const { build } = await import("esbuild");
  const bundle = await build({
    entryPoints: ["src/worker/index.ts"], platform: "neutral", bundle: true, format: "esm",
    loader: { ".md": "text" }, external: ["cloudflare:workers"], write: false,
  });
  const code = bundle.outputFiles[0].text.replaceAll('"cloudflare:workers"', '"data:text/javascript,export%20class%20DurableObject%20%7B%7D"');
  const { default: worker } = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
  const replacement = randomPlaceholderPubkey(33);
  const mint = (decimals: number) => {
    const bytes = Buffer.alloc(82);
    bytes[44] = decimals;
    bytes[45] = 1;
    return account(bytes, TOKEN_PROGRAM_ID);
  };
  function pool(tick: number) {
    const d = Buffer.alloc(653);
    d.set([63, 149, 209, 12, 225, 128, 99, 9]);
    d.set(decodeBase58(F.config), 8);
    d.writeUInt16LE(128, 41);
    d.writeInt32LE(tick, 81);
    d.set(decodeBase58(F.mintA), 101);
    d.set(decodeBase58(F.vaultA), 133);
    d.set(decodeBase58(F.mintB), 181);
    d.set(decodeBase58(F.vaultB), 213);
    return account(d);
  }
  let available = false;
  let drift = false;
  let unavailable = false;
  const quoteReads: string[] = [];
  let quoteDown = false;
  let brokenAta = false;
  let wrongPool = false;
  const positions = new Map([
    [F.rakeB.pos as string, account(position(F.rakeB.posMint, -443520, -28416))],
    [positionPda(replacement), account(position(replacement))],
  ]);
  const payload = {
    inputMint: F.mintB, outputMint: F.mintA, user, inBps: 45, outBps: 0, slippageBps: 50, amount: "100000",
  };
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.includes("/price/v3")) return Response.json({});
    if (url.includes("/swap/v1/quote")) return Response.json({
      ...payload, inAmount: "99550", swapMode: "ExactIn", outAmount: "1800000", otherAmountThreshold: "1791000",
    });
    if (url.includes("/swap-instructions")) return Response.json({
      setupInstructions: [], swapInstruction: { programId: randomPlaceholderPubkey(20), accounts: [], data: "AA==" },
    });
    const { method, params: [keys] } = JSON.parse(init.body as string);
    if (url === QUOTE_ACCOUNT_RPC) {
      quoteReads.push(method);
      if (quoteDown) return new Response(null, {status: 429});
    }
    if (method === "getAccountInfo") return Response.json({ result: reply(null) });
    if (method === "getLatestBlockhash") return Response.json({ result: reply({ blockhash: F.mintA }) });
    if (method === "getTokenAccountsByOwner") {
      if (unavailable) throw Error("unavailable");
      const items = [item(F.rakeB.posMint), ...(available ? [item(replacement)] : [])];
      return Response.json({ result: reply(keys === owner ? items : []) });
    }
    assert.equal(method, "getMultipleAccounts");
    if (keys.length === 9 && keys[0] === F.whirlpool) {
      const a = position(F.rakeA.posMint, -28160, 443520);
      if (wrongPool) a[8] ^= 1;
      const b = token(F.rakeB.posMint);
      if (brokenAta) b[108] = 1;
      return Response.json({result:reply([pool(-28459), mint(9), mint(6),
        item(F.rakeA.posMint).account, account(a),
        account(b, TOKEN_2022_PROGRAM_ID), account(position(F.rakeB.posMint, -443520, -28416)), null, null])});
    }
    const values = keys[0] !== F.whirlpool
      ? keys.map((k: string) => positions.get(k))
      : keys.length === 1 ? [pool(drift ? -28672 : -28459)] : [pool(-28459), mint(9), mint(6)];
    return Response.json({ result: reply(values) });
  });
  async function request() {
    const result = await worker.fetch(new Request("https://jup.lping.fun/api/build-tx", {
      method: "POST", body: JSON.stringify(payload), headers: { "content-type": "application/json" },
    }), {}, {});
    const json = await result.json();
    if (result.status !== 200) {
      for (const key of ["wireBase64", "v1WireBase64", "v0WireBase64", "txs", "v0Txs"]) assert.ok(!(key in json));
    }
    return { status: result.status, json };
  }
  const quote = () => worker.fetch(new Request("https://jup.lping.fun/api/quote?" +
    new URLSearchParams({ inputMint: F.mintB, outputMint: F.mintA, amount: "100000",
      inBps: "45", outBps: "0", slippageBps: "50" })), {}, {});
  assert.ok(!(DEFAULT_RPC_FALLBACKS as readonly string[]).includes(QUOTE_ACCOUNT_RPC));
  for (const rateLimited of [false, true]) {
    quoteDown = rateLimited;
    const res = await quote();
    assert.equal(res.status, 200);
    const result = await res.json();
    assert.equal(result.setupRequired, true);
    assert.equal(result.rakePositionsReady.in, false);
    assert.equal(result.wireBase64, undefined);
  }
  assert.ok(quoteReads.includes("getMultipleAccounts") && quoteReads.includes("getTokenAccountsByOwner"));
  assert.ok(quoteReads.every(m => ["getMultipleAccounts", "getTokenAccountsByOwner"].includes(m)));
  const beforeBuild = quoteReads.length;
  const missing = await request();
  assert.equal(missing.status, 409);
  assert.equal(missing.json.error, "RAKE_SETUP_REQUIRED");
  assert.equal(missing.json.userSetupRequired, false);
  assert.equal(missing.json.setupOwner, RAKE_VAULT_PDA);
  assert.ok(!missing.json.setupPlan);
  available = true;
  const ready = await request();
  assert.equal(ready.status, 200);
  assert.equal(ready.json.rakePositions.in.posMint, replacement);
  const bytes = Buffer.from(ready.json.v1WireBase64, "base64");
  const hasKey = (key: string) => bytes.includes(Buffer.from(decodeBase58(key)));
  assert.ok(hasKey(positionPda(replacement)));
  assert.ok(hasKey(ataAddress(owner, replacement, TOKEN_2022_PROGRAM_ID)));
  assert.ok(!hasKey(F.rakeB.pos));
  assert.equal(ready.json.legsMask, 9);
  drift = true;
  const moved = await request();
  assert.equal(moved.status, 409);
  assert.equal(moved.json.error, "TICK_MOVED");
  unavailable = true;
  const offline = await request();
  assert.equal(offline.status, 503);
  assert.ok(!offline.json.setupPlan);
  assert.equal(quoteReads.length, beforeBuild);
  drift = false;
  const partial = await (await quote()).json();
  assert.equal(partial.positionScan, "direct");
  assert.equal(partial.setupRequired, true);
  assert.equal(partial.rakePositionsReady.in, false);
  assert.match(partial.setupReason, /unverified/);
  assert.ok(!partial.setupPlan && !partial.wireBase64);
  for (const invalid of ["ata", "pool"]) {
    brokenAta = invalid === "ata";
    wrongPool = invalid === "pool";
    const bad = await (await quote()).json();
    assert.equal(bad.rakePositionsReady.in, false);
    assert.equal(bad.setupRequired, true);
    assert.equal(bad.sharedSetupRentLamports, null);
    assert.ok(!bad.setupPlan && !bad.wireBase64);
  }
});

test("quote reader bounds lag retries, enforces the slot floor and refuses other methods", async t => {
  let calls = 0;
  let status = 200;
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    calls++;
    const {params} = JSON.parse(init.body as string);
    assert.equal(params[1].minContextSlot, 100);
    return Response.json({error:{code:-32016}}, {status});
  });
  await assert.rejects(confirmedAccounts([QUOTE_ACCOUNT_RPC], [F.whirlpool], 100));
  assert.equal(calls, 2);
  status = 429;
  await assert.rejects(confirmedAccounts([QUOTE_ACCOUNT_RPC], [F.whirlpool], 100));
  assert.equal(calls, 3);
  await assert.rejects(rpcRequest(QUOTE_ACCOUNT_RPC, "getBalance", []), /account reads only/);
  assert.equal(calls, 3);
});
