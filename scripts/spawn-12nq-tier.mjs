#!/usr/bin/env node
// Idempotent CLI to spawn Orca Whirlpool permissionless AdaptiveFeeTiers
// on any config whose fee_authority is /Users/stacc/.config/solana/id.json (12Nqk2jy...WNm2).
//
// Usage:
//   node scripts/spawn-12nq-tier.mjs \
//     --config 12yTE48QR6bGK4EMcyY8XsARbX1TRTEbwHYSuuxR1Hp8 \
//     --index 1008 --ts 8 --base-fee 500

import crypto from "node:crypto";
import fs from "node:fs";

const RPC = process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
const KEYPAIR_PATH = process.env.FEE_AUTH_KEYPAIR || "/Users/stacc/.config/solana/id.json";
const WHIRLPOOL_PROGRAM = "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc";
const SYSTEM_PROGRAM = "11111111111111111111111111111111";
const ZERO_PUBKEY = Buffer.alloc(32);
const PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function encodeBase58(b) {
  let n = 0n;
  for (const x of b) n = (n << 8n) | BigInt(x);
  let s = "";
  while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; }
  for (const x of b) { if (x !== 0) break; s = "1" + s; }
  return s || "1";
}
function decodeBase58(s) {
  let n = 0n;
  for (const c of s) {
    const v = B58.indexOf(c);
    if (v < 0) throw new Error(`Invalid base58 char: ${c}`);
    n = n * 58n + BigInt(v);
  }
  const out = [];
  while (n > 0n) { out.unshift(Number(n & 0xffn)); n >>= 8n; }
  for (const c of s) { if (c !== "1") break; out.unshift(0); }
  while (out.length < 32) out.unshift(0);
  return Buffer.from(out.slice(out.length - 32));
}

// Ed25519 curve check via Node SHA-256 + modular arithmetic (same as src/core/codec.ts)
const P = (1n << 255n) - 19n;
const mod = (a) => { const r = a % P; return r < 0n ? r + P : r; };
const modPow = (b, e, m) => { let r = 1n; b %= m; while (e > 0n) { if (e & 1n) r = (r * b) % m; b = (b * b) % m; e >>= 1n; } return r; };
const D = mod(-121665n * modPow(121666n, P - 2n, P));
function isOnCurve(buf) {
  const b = Buffer.from(buf);
  b[31] &= 0x7f;
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(b[i]);
  if (y >= P) return false;
  const y2 = mod(y * y);
  const u = mod(y2 - 1n);
  const v = mod(D * y2 + 1n);
  const v3 = mod(v * v * v);
  const x = mod(u * v3 * modPow(mod(u * v3 * v3 * v), (P - 5n) / 8n, P));
  const vx2 = mod(v * x * x);
  return vx2 === u || vx2 === mod(-u);
}
function findPda(seeds, programId) {
  const pid = decodeBase58(programId);
  const marker = Buffer.from("ProgramDerivedAddress");
  for (let bump = 255; bump >= 0; bump--) {
    const h = crypto.createHash("sha256").update(Buffer.concat([...seeds, Buffer.of(bump), pid, marker])).digest();
    if (!isOnCurve(h)) return encodeBase58(h);
  }
  throw new Error("no viable PDA bump");
}

function loadKeypair(filePath) {
  const raw = Buffer.from(JSON.parse(fs.readFileSync(filePath, "utf8")));
  const privateKey = crypto.createPrivateKey({ key: Buffer.concat([PKCS8_PREFIX, raw.subarray(0, 32)]), format: "der", type: "pkcs8" });
  return { pubkey: encodeBase58(raw.subarray(32, 64)), pubBytes: raw.subarray(32, 64), privateKey };
}

function u16le(v) { const b = Buffer.alloc(2); b.writeUInt16LE(v, 0); return b; }
function u32le(v) { const b = Buffer.alloc(4); b.writeUInt32LE(v, 0); return b; }
function compactU16(v) {
  const out = [];
  let x = v;
  do { let b = x & 0x7f; x >>>= 7; if (x) b |= 0x80; out.push(b); } while (x);
  return Buffer.from(out);
}

async function rpc(method, params) {
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = await res.json();
  if (json.error) throw new Error(`RPC ${method}: ${JSON.stringify(json.error)}`);
  return json.result;
}

function parseArgs(argv) {
  const get = (flag, fallback) => {
    const i = argv.indexOf(flag);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
  };
  const config = get("--config");
  const feeTierIndex = Number(get("--index"));
  const tickSpacing = Number(get("--ts"));
  const defaultBaseFeeRate = Number(get("--base-fee"));
  if (!config || !Number.isInteger(feeTierIndex) || !Number.isInteger(tickSpacing) || !Number.isInteger(defaultBaseFeeRate)) {
    throw new Error("Required: --config <pubkey> --index <u16> --ts <u16> --base-fee <u16>");
  }
  if (feeTierIndex === tickSpacing) throw new Error("fee_tier_index must differ from tick_spacing for AdaptiveFeeTier");
  return {
    config,
    feeTierIndex,
    tickSpacing,
    defaultBaseFeeRate,
    filterPeriod: Number(get("--filter-period", "30")),
    decayPeriod: Number(get("--decay-period", "600")),
    reductionFactor: Number(get("--reduction-factor", "5000")),
    adaptiveFeeControlFactor: Number(get("--control-factor", "20000")),
    maxVolatilityAccumulator: Number(get("--max-vol", "100000")),
    tickGroupSize: Number(get("--tick-group", String(tickSpacing))),
    majorSwapThresholdTicks: Number(get("--major-swap-ticks", String(tickSpacing))),
    dryRun: argv.includes("--dry-run"),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const auth = loadKeypair(KEYPAIR_PATH);
  const feeTierPda = findPda([Buffer.from("fee_tier"), decodeBase58(args.config), u16le(args.feeTierIndex)], WHIRLPOOL_PROGRAM);

  const existing = await rpc("getAccountInfo", [feeTierPda, { encoding: "base64" }]);
  if (existing?.value) {
    console.log(JSON.stringify({ ok: true, alreadyExists: true, config: args.config, feeTier: feeTierPda, feeTierIndex: args.feeTierIndex, tickSpacing: args.tickSpacing, baseFeeRate: args.defaultBaseFeeRate }));
    return;
  }

  const disc = crypto.createHash("sha256").update("global:initialize_adaptive_fee_tier").digest().subarray(0, 8);
  const ixData = Buffer.concat([
    disc,
    u16le(args.feeTierIndex),
    u16le(args.tickSpacing),
    ZERO_PUBKEY, // initialize_pool_authority = default (permissionless!)
    ZERO_PUBKEY, // delegated_fee_authority = none
    u16le(args.defaultBaseFeeRate),
    u16le(args.filterPeriod),
    u16le(args.decayPeriod),
    u16le(args.reductionFactor),
    u32le(args.adaptiveFeeControlFactor),
    u32le(args.maxVolatilityAccumulator),
    u16le(args.tickGroupSize),
    u16le(args.majorSwapThresholdTicks),
  ]);

  const { value: bh } = await rpc("getLatestBlockhash", [{ commitment: "confirmed" }]);
  // Legacy tx (1 signer: auth == funder == fee_authority):
  // [0]=auth(ws), [1]=feeTier(wn), [2]=config(rn), [3]=system(rn), [4]=whirlpool(rn)
  const keys = [auth.pubkey, feeTierPda, args.config, SYSTEM_PROGRAM, WHIRLPOOL_PROGRAM];
  const msg = Buffer.concat([
    Buffer.from([1, 0, 3]), // 1 req sig, 0 ro signed, 3 ro unsigned
    compactU16(keys.length),
    ...keys.map(decodeBase58),
    decodeBase58(bh.blockhash),
    compactU16(1), // 1 ix
    Buffer.from([4]), // program index = whirlpool
    compactU16(5),
    Buffer.from([2, 1, 0, 0, 3]), // config, adaptive_fee_tier, funder, fee_authority, system_program
    compactU16(ixData.length),
    ixData,
  ]);
  const sig = crypto.sign(null, msg, auth.privateKey);
  const txBase64 = Buffer.concat([compactU16(1), sig, msg]).toString("base64");

  const sim = await rpc("simulateTransaction", [txBase64, { encoding: "base64", sigVerify: true, commitment: "confirmed" }]);
  if (sim?.value?.err) {
    console.error(JSON.stringify({ ok: false, stage: "simulate", feeTier: feeTierPda, err: sim.value.err, logs: sim.value.logs }));
    process.exit(1);
  }
  if (args.dryRun) {
    console.log(JSON.stringify({ ok: true, dryRun: true, feeTier: feeTierPda, cu: sim.value.unitsConsumed }));
    return;
  }

  const txSig = await rpc("sendTransaction", [txBase64, { encoding: "base64", preflightCommitment: "confirmed" }]);
  let slot = 0;
  for (let i = 0; i < 30; i++) {
    const st = await rpc("getSignatureStatuses", [[txSig], { searchTransactionHistory: true }]);
    const item = st?.value?.[0];
    if (item?.err) throw new Error(`Tx failed: ${JSON.stringify(item.err)}`);
    if (item?.confirmationStatus === "confirmed" || item?.confirmationStatus === "finalized") {
      slot = item.slot || 0;
      break;
    }
    await new Promise((r) => setTimeout(r, 1200));
  }

  // Verify live account state
  const created = await rpc("getAccountInfo", [feeTierPda, { encoding: "base64" }]);
  const d = Buffer.from(created.value.data[0], "base64");
  console.log(JSON.stringify({
    ok: true,
    sig: txSig,
    slot,
    config: args.config,
    feeTier: feeTierPda,
    len: d.length,
    feeTierIndex: d.readUInt16LE(40),
    tickSpacing: d.readUInt16LE(42),
    initAuth: encodeBase58(d.subarray(44, 76)),
    defaultBaseFeeRate: d.readUInt16LE(108),
  }));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
