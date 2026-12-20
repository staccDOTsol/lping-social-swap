#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";

const V1_VERSION_PREFIX = 0x81;
const V1_MAX_TX_BYTES = 4_096;
const V1_MAX_ACCOUNTS = 64;
const V1_MAX_TRACE = 60; // safe margin under Agave MAX_INSTRUCTION_TRACE_LENGTH=64
const V1_CFG_CU_LIMIT = 0x04;
const V1_CFG_LOADED_ACCOUNTS_DATA_SIZE = 0x08;
const V1_DEFAULT_LOADED_DATA_BYTES = 1_048_576; // Required on 0x81 so Token/ATA programs never trip MaxLoadedAccountsDataSizeExceeded

function compileAndSignTxV1(signer, recentBlockhash, ixs, cuLimit, loadedDataBytes = V1_DEFAULT_LOADED_DATA_BYTES) {
  const map = new Map();
  const touch = (pk, isSigner, isWritable) => {
    const key = pk.toBase58();
    const prev = map.get(key);
    if (prev) {
      prev.isSigner ||= isSigner;
      prev.isWritable ||= isWritable;
    } else {
      map.set(key, { pk, isSigner, isWritable });
    }
  };
  touch(signer.publicKey, true, true);
  for (const ix of ixs) {
    touch(ix.programId, false, false);
    for (const k of ix.keys) touch(k.pubkey, k.isSigner, k.isWritable);
  }
  const ws = [signer.publicKey], rs = [], wn = [], rn = [];
  for (const [addr, e] of map) {
    if (addr === signer.publicKey.toBase58()) continue;
    if (e.isSigner && e.isWritable) ws.push(e.pk);
    else if (e.isSigner) rs.push(e.pk);
    else if (e.isWritable) wn.push(e.pk);
    else rn.push(e.pk);
  }
  const staticAddrs = [...ws, ...rs, ...wn, ...rn];
  const idxMap = new Map(staticAddrs.map((p, i) => [p.toBase58(), i]));
  let cfgMask = 0;
  const cfgVals = [];
  if (cuLimit) {
    cfgMask |= V1_CFG_CU_LIMIT;
    const b = Buffer.alloc(4);
    b.writeUInt32LE(cuLimit, 0);
    cfgVals.push(b);
  }
  if (loadedDataBytes) {
    cfgMask |= V1_CFG_LOADED_ACCOUNTS_DATA_SIZE;
    const b = Buffer.alloc(4);
    b.writeUInt32LE(loadedDataBytes, 0);
    cfgVals.push(b);
  }
  const headerParts = [];
  const payloadParts = [];
  for (const ix of ixs) {
    const h = Buffer.alloc(4);
    h[0] = idxMap.get(ix.programId.toBase58());
    h[1] = ix.keys.length;
    h.writeUInt16LE(ix.data.length, 2);
    headerParts.push(h);
    payloadParts.push(Buffer.from(ix.keys.map((k) => idxMap.get(k.pubkey.toBase58()))));
    payloadParts.push(Buffer.from(ix.data));
  }
  const bhBytes = new PublicKey(recentBlockhash).toBuffer();
  const cfgMaskBuf = Buffer.alloc(4);
  cfgMaskBuf.writeUInt32LE(cfgMask, 0);
  const msg = Buffer.concat([
    Buffer.from([V1_VERSION_PREFIX, ws.length + rs.length, rs.length, rn.length]),
    cfgMaskBuf,
    bhBytes,
    Buffer.from([ixs.length, staticAddrs.length]),
    ...staticAddrs.map((p) => p.toBuffer()),
    ...cfgVals,
    ...headerParts,
    ...payloadParts,
  ]);
  const pkcs8 = Buffer.concat([
    Buffer.from("302e020100300506032b657004220420", "hex"),
    Buffer.from(signer.secretKey.subarray(0, 32)),
  ]);
  const priv = crypto.createPrivateKey({ key: pkcs8, format: "der", type: "pkcs8" });
  const sig = crypto.sign(null, msg, priv);
  const wire = Buffer.concat([msg, sig]);
  return { wire, accountCount: staticAddrs.length, bytes: wire.length, sig };
}

function packPayoutsV1(ops, signer, recentBlockhash, existingAtas) {
  const batches = [];
  let curOps = [];
  let curIxs = [];
  let curTrace = 0;
  const flush = () => {
    if (curIxs.length === 0) return;
    const estCu = Math.min(1_400_000, 20_000 + curOps.length * 40_000);
    batches.push({ ops: curOps, ...compileAndSignTxV1(signer, recentBlockhash, curIxs, estCu) });
    curOps = [];
    curIxs = [];
    curTrace = 0;
  };
  for (const op of ops) {
    const isWarm = existingAtas.has(op.toAta.toBase58());
    const opIxs = isWarm
      ? [makeTransferCheckedIx(op.source, op.mint, op.toAta, signer.publicKey, op.amount, op.dec, op.tp)]
      : [
          makeCreateAtaIdempotentIx(signer.publicKey, op.toAta, op.owner, op.mint, op.tp),
          makeTransferCheckedIx(op.source, op.mint, op.toAta, signer.publicKey, op.amount, op.dec, op.tp),
        ];
    const opTrace = isWarm ? 1 : 6; // Verified mainnet: 10 cold (60 trace, 1236 B, err:null) vs 11 cold (MaxInstructionTraceLengthExceeded); 60 warm (3238 B, 64 accts) in 1 tx
    if (curIxs.length > 0) {
      const trial = compileAndSignTxV1(signer, recentBlockhash, [...curIxs, ...opIxs], 200_000);
      if (trial.bytes > V1_MAX_TX_BYTES || trial.accountCount > V1_MAX_ACCOUNTS || curTrace + opTrace > V1_MAX_TRACE) {
        flush();
      }
    }
    curOps.push(op);
    curIxs.push(...opIxs);
    curTrace += opTrace;
  }
  flush();
  return batches;
}

const LP_ZAP_PROGRAM = new PublicKey("ETZVHjJsKTN6xdByfuEmaNmxmYDzpp8LmiTzpNqX4AnQ");
const WHIRLPOOL_PROGRAM = new PublicKey("whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc");
const TOKEN_2022_PROGRAM = new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
const ATA_PROGRAM = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const RECIPIENT_331N = new PublicKey("331nEBz4i3XjyaUHVyHnpw9xBoW7D6P1qMPnUPd76Mth");
const [RAKE_VAULT_PDA] = PublicKey.findProgramAddressSync([Buffer.from("rake_vault")], LP_ZAP_PROGRAM);

const TICK_ARRAY_SIZE = 88;
const DRY_RUN = process.argv.includes("--dry-run");
const FORCE = process.argv.includes("--force");
const KEYPAIR_PATH = process.env.KEYPAIR_PATH || "/Users/stacc/hooked.json";
const SPLITS_PATH = process.env.SPLITS_PATH || path.join(path.dirname(new URL(import.meta.url).pathname), "rake-splits.json");
const MIN_FEE_ATOMIC = BigInt(process.env.MIN_FEE_ATOMIC || "1");

function loadSplits() {
  if (!fs.existsSync(SPLITS_PATH)) {
    return { minPayoutAtomic: 10_000n, shares: [{ label: "331n", wallet: RECIPIENT_331N.toBase58(), bps: 10_000 }] };
  }
  const raw = JSON.parse(fs.readFileSync(SPLITS_PATH, "utf8"));
  const shares = Array.isArray(raw.shares) ? raw.shares : [];
  const totalBps = shares.reduce((acc, s) => acc + Number(s.bps || 0), 0);
  if (shares.length === 0 || totalBps !== 10_000 || shares.some((s) => !Number.isInteger(s.bps) || s.bps < 0)) {
    throw new Error(`Invalid rake-splits.json: bps must be non-negative integers summing to 10000 (got ${totalBps})`);
  }
  for (const s of shares) new PublicKey(s.wallet);
  return { minPayoutAtomic: BigInt(raw.minPayoutAtomic || "10000"), shares };
}

function makeCreateAtaIdempotentIx(payer, ata, owner, mint, tokenProgram) {
  return new TransactionInstruction({
    programId: ATA_PROGRAM,
    keys: [
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: ata, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: false, isWritable: false },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: tokenProgram, isSigner: false, isWritable: false },
    ],
    data: Buffer.from([1]),
  });
}

function makeTransferCheckedIx(source, mint, dest, owner, amount, decimals, tokenProgram) {
  const data = Buffer.alloc(10);
  data[0] = 12; // TransferChecked
  data.writeBigUInt64LE(amount, 1);
  data[9] = decimals;
  return new TransactionInstruction({
    programId: tokenProgram,
    keys: [
      { pubkey: source, isSigner: false, isWritable: true },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: dest, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: true, isWritable: false },
    ],
    data,
  });
}

function computeShares(total, shares) {
  if (total <= 0n) return [];
  const out = [];
  let assigned = 0n;
  for (let i = 0; i < shares.length; i++) {
    const s = shares[i];
    const amt = i === shares.length - 1 ? total - assigned : (total * BigInt(s.bps)) / 10_000n;
    assigned += amt;
    if (amt > 0n && s.wallet !== RECIPIENT_331N.toBase58()) {
      out.push({ ...s, amount: amt });
    }
  }
  return out;
}
const RPCS = [
  process.env.RPC_URL,
  "https://api.mainnet.solana.com",
  "https://api.mainnet-beta.solana.com",
  "https://solana-rpc.publicnode.com",
].filter(Boolean);

function log(entry) {
  console.log(JSON.stringify({ ts: new Date().toISOString(), ...entry }));
}

function getStartTickIndex(tickIndex, tickSpacing, offset = 0) {
  const ticksInArray = TICK_ARRAY_SIZE * tickSpacing;
  const realIndex = Math.floor(tickIndex / ticksInArray);
  return (realIndex + offset) * ticksInArray;
}

function findAta(owner, tokenProgram, mint) {
  return PublicKey.findProgramAddressSync(
    [owner.toBuffer(), tokenProgram.toBuffer(), mint.toBuffer()],
    ATA_PROGRAM,
  )[0];
}

function findTickArray(whirlpool, startTick) {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("tick_array"), whirlpool.toBuffer(), Buffer.from(String(startTick))],
    WHIRLPOOL_PROGRAM,
  )[0];
}

function readTokenAmount(buf) {
  if (!buf || buf.length < 72) return 0n;
  return buf.readBigUInt64LE(64);
}

async function rpcJson(method, params) {
  let lastErr;
  for (const url of RPCS) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) {
        lastErr = new Error(`${url} HTTP ${res.status}`);
        continue;
      }
      const json = await res.json();
      if (json.error) {
        lastErr = new Error(`${url} RPC ${JSON.stringify(json.error)}`);
        continue;
      }
      return { result: json.result, rpcUrl: url };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error(`All RPCs failed for ${method}`);
}

function parsePosition(data) {
  // Whirlpool Position: 8B disc, 32B whirlpool, 32B position_mint, 16B liquidity, i32 tick_lower, i32 tick_upper, 16B fga, 8B fee_owed_a, 16B fgb, 8B fee_owed_b
  if (!data || data.length < 164) return null;
  return {
    whirlpool: new PublicKey(data.subarray(8, 40)),
    positionMint: new PublicKey(data.subarray(40, 72)),
    liquidity: data.readBigUInt64LE(72) + (data.readBigUInt64LE(80) << 64n),
    tickLower: data.readInt32LE(88),
    tickUpper: data.readInt32LE(92),
    feeOwedA: data.readBigUInt64LE(112),
    feeOwedB: data.readBigUInt64LE(136),
  };
}

function parseWhirlpool(data) {
  if (!data || data.length < 245) return null;
  return {
    tickSpacing: data.readUInt16LE(41),
    mintA: new PublicKey(data.subarray(101, 133)),
    vaultA: new PublicKey(data.subarray(133, 165)),
    mintB: new PublicKey(data.subarray(181, 213)),
    vaultB: new PublicKey(data.subarray(213, 245)),
  };
}

async function main() {
  const rawKey = JSON.parse(fs.readFileSync(path.resolve(KEYPAIR_PATH), "utf8"));
  const caller = Keypair.fromSecretKey(Uint8Array.from(rawKey));
  const splits = loadSplits();

  // Discover all frozen Token-2022 NFT accounts owned by ["rake_vault"] PDA
  const { result: taRes, rpcUrl } = await rpcJson("getTokenAccountsByOwner", [
    RAKE_VAULT_PDA.toBase58(),
    { programId: TOKEN_2022_PROGRAM.toBase58() },
    { encoding: "base64" },
  ]);
  const connection = new Connection(rpcUrl, "confirmed");
  const candidates = [];
  for (const item of taRes?.value || []) {
    const buf = Buffer.from(item.account.data[0], "base64");
    if (buf.length < 109) continue;
    const mint = new PublicKey(buf.subarray(0, 32));
    const amount = buf.readBigUInt64LE(64);
    const state = buf[108]; // 2 = Frozen (LockType::Permanent)
    if (amount === 1n && state === 2) {
      const [posPda] = PublicKey.findProgramAddressSync(
        [Buffer.from("position"), mint.toBuffer()],
        WHIRLPOOL_PROGRAM,
      );
      candidates.push({ posMint: mint, posPda, posAta: new PublicKey(item.pubkey) });
    }
  }

  if (candidates.length === 0) {
    log({ ok: true, rakeVault: RAKE_VAULT_PDA.toBase58(), positions: 0, claimed: 0 });
    return;
  }

  const posInfos = await rpcJson("getMultipleAccounts", [
    candidates.map((c) => c.posPda.toBase58()),
    { encoding: "base64" },
  ]);

  let claimed = 0;
  let skipped = 0;
  for (let i = 0; i < candidates.length; i++) {
    const cand = candidates[i];
    const info = posInfos.result?.value?.[i];
    if (!info || info.owner !== WHIRLPOOL_PROGRAM.toBase58()) {
      skipped++;
      continue;
    }
    const pos = parsePosition(Buffer.from(info.data[0], "base64"));
    if (!pos) {
      skipped++;
      continue;
    }

    const wpRes = await rpcJson("getAccountInfo", [pos.whirlpool.toBase58(), { encoding: "base64" }]);
    const wp = wpRes.result?.value
      ? parseWhirlpool(Buffer.from(wpRes.result.value.data[0], "base64"))
      : null;
    if (!wp) {
      skipped++;
      continue;
    }

    const mintRes = await rpcJson("getMultipleAccounts", [
      [wp.mintA.toBase58(), wp.mintB.toBase58()],
      { encoding: "base64" },
    ]);
    const tpA = new PublicKey(mintRes.result.value[0].owner);
    const tpB = new PublicKey(mintRes.result.value[1].owner);
    const decA = Buffer.from(mintRes.result.value[0].data[0], "base64")[44] ?? 9;
    const decB = Buffer.from(mintRes.result.value[1].data[0], "base64")[44] ?? 6;
    const destA = findAta(RECIPIENT_331N, tpA, wp.mintA);
    const destB = findAta(RECIPIENT_331N, tpB, wp.mintB);
    const taLo = findTickArray(pos.whirlpool, getStartTickIndex(pos.tickLower, wp.tickSpacing));
    const taHi = findTickArray(pos.whirlpool, getStartTickIndex(pos.tickUpper, wp.tickSpacing));

    const preDestRes = await rpcJson("getMultipleAccounts", [
      [destA.toBase58(), destB.toBase58()],
      { encoding: "base64" },
    ]);
    const preA = preDestRes.result.value[0]
      ? readTokenAmount(Buffer.from(preDestRes.result.value[0].data[0], "base64"))
      : 0n;
    const preB = preDestRes.result.value[1]
      ? readTokenAmount(Buffer.from(preDestRes.result.value[1].data[0], "base64"))
      : 0n;

    const ix = new TransactionInstruction({
      programId: LP_ZAP_PROGRAM,
      keys: [
        { pubkey: caller.publicKey, isSigner: true, isWritable: true },
        { pubkey: WHIRLPOOL_PROGRAM, isSigner: false, isWritable: false },
        { pubkey: pos.whirlpool, isSigner: false, isWritable: true },
        { pubkey: RAKE_VAULT_PDA, isSigner: false, isWritable: false },
        { pubkey: cand.posPda, isSigner: false, isWritable: true },
        { pubkey: cand.posAta, isSigner: false, isWritable: false },
        { pubkey: taLo, isSigner: false, isWritable: false },
        { pubkey: taHi, isSigner: false, isWritable: false },
        { pubkey: wp.mintA, isSigner: false, isWritable: false },
        { pubkey: wp.mintB, isSigner: false, isWritable: false },
        { pubkey: wp.vaultA, isSigner: false, isWritable: true },
        { pubkey: wp.vaultB, isSigner: false, isWritable: true },
        { pubkey: RECIPIENT_331N, isSigner: false, isWritable: false },
        { pubkey: destA, isSigner: false, isWritable: true },
        { pubkey: destB, isSigner: false, isWritable: true },
        { pubkey: tpA, isSigner: false, isWritable: false },
        { pubkey: tpB, isSigner: false, isWritable: false },
        { pubkey: MEMO_PROGRAM, isSigner: false, isWritable: false },
        { pubkey: ATA_PROGRAM, isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data: Buffer.from([4]),
    });

    const { blockhash } = await connection.getLatestBlockhash("confirmed");
    const tx = new Transaction({ feePayer: caller.publicKey, recentBlockhash: blockhash }).add(ix);
    const wireB64 = tx.serialize({ requireAllSignatures: false }).toString("base64");

    const sim = await rpcJson("simulateTransaction", [
      wireB64,
      {
        encoding: "base64",
        sigVerify: false,
        replaceRecentBlockhash: true,
        accounts: { encoding: "base64", addresses: [destA.toBase58(), destB.toBase58()] },
      },
    ]);
    const val = sim.result?.value;
    if (!val || val.err) {
      log({ ok: false, action: "sim_error", pos: cand.posPda.toBase58(), err: val?.err ?? "empty" });
      skipped++;
      continue;
    }
    const postA = val.accounts?.[0]?.data?.[0]
      ? readTokenAmount(Buffer.from(val.accounts[0].data[0], "base64"))
      : 0n;
    const postB = val.accounts?.[1]?.data?.[0]
      ? readTokenAmount(Buffer.from(val.accounts[1].data[0], "base64"))
      : 0n;
    const deltaA = postA - preA;
    const deltaB = postB - preB;

    if (!FORCE && deltaA < MIN_FEE_ATOMIC && deltaB < MIN_FEE_ATOMIC) {
      log({
        ok: true,
        action: "skip_no_fees",
        pos: cand.posPda.toBase58(),
        whirlpool: pos.whirlpool.toBase58(),
        deltaA: deltaA.toString(),
        deltaB: deltaB.toString(),
        cu: val.unitsConsumed ?? null,
      });
      skipped++;
      continue;
    }
    if (DRY_RUN) {
      log({
        ok: true,
        action: "dry_run_would_claim",
        pos: cand.posPda.toBase58(),
        whirlpool: pos.whirlpool.toBase58(),
        deltaA: deltaA.toString(),
        deltaB: deltaB.toString(),
        cu: val.unitsConsumed ?? null,
      });
      continue;
    }

    tx.sign(caller);
    const sig = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: false });
    await connection.confirmTransaction(sig, "confirmed");
    const splitSigs = [];
    if (caller.publicKey.equals(RECIPIENT_331N)) {
      const payoutsA = computeShares(deltaA, splits.shares).filter((p) => p.amount >= splits.minPayoutAtomic);
      const payoutsB = computeShares(deltaB, splits.shares).filter((p) => p.amount >= splits.minPayoutAtomic);
      const ops = [
        ...payoutsA.map((p) => {
          const owner = new PublicKey(p.wallet);
          return { ...p, owner, toAta: findAta(owner, tpA, wp.mintA), mint: wp.mintA, source: destA, dec: decA, tp: tpA };
        }),
        ...payoutsB.map((p) => {
          const owner = new PublicKey(p.wallet);
          return { ...p, owner, toAta: findAta(owner, tpB, wp.mintB), mint: wp.mintB, source: destB, dec: decB, tp: tpB };
        }),
      ];
      if (ops.length > 0) {
        // Detect warm ATAs in chunks of 10 (compatible with publicnode) to omit CreateIdempotent & maximize Tx v1 (0x81) density.
        const existingAtas = new Set();
        const uniqueAtas = [...new Set(ops.map((o) => o.toAta.toBase58()))];
        for (let off = 0; off < uniqueAtas.length; off += 10) {
          const slice = uniqueAtas.slice(off, off + 10);
          const infoRes = await rpcJson("getMultipleAccounts", [
            slice,
            { encoding: "base64", dataSlice: { offset: 0, length: 0 } },
          ]);
          slice.forEach((addr, idx) => {
            if (infoRes.result?.value?.[idx]) existingAtas.add(addr);
          });
        }
        const bh2 = await connection.getLatestBlockhash("confirmed");
        const batches = packPayoutsV1(ops, caller, bh2.blockhash, existingAtas);
        for (const batch of batches) {
          const b64 = batch.wire.toString("base64");
          const { result: sSig } = await rpcJson("sendTransaction", [
            b64,
            { encoding: "base64", skipPreflight: false, preflightCommitment: "confirmed" },
          ]);
          await connection.confirmTransaction(sSig, "confirmed");
          splitSigs.push({ sig: sSig, version: 1, bytes: batch.bytes, accounts: batch.accountCount, payouts: batch.ops.length });
        }
      }
    }
    log({
      ok: true,
      action: "claimed",
      pos: cand.posPda.toBase58(),
      whirlpool: pos.whirlpool.toBase58(),
      deltaA: deltaA.toString(),
      deltaB: deltaB.toString(),
      sig,
      splitSigs,
    });
    claimed++;
  }

  log({
    ok: true,
    rakeVault: RAKE_VAULT_PDA.toBase58(),
    positions: candidates.length,
    sharesCount: splits.shares.length,
    claimed,
    skipped,
    dryRun: DRY_RUN,
    rpcUrl,
  });
}

main().catch((e) => {
  log({ ok: false, error: e instanceof Error ? e.message : String(e) });
  process.exit(1);
});
