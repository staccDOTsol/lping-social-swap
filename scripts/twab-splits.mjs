#!/usr/bin/env node
// Rolling TWAB snapshotter for toroSOL + $WIRE holders -> writes dynamic 70% slice into rake-splits.json
// Fixed: 10% house2 + 20% 331n + 70% dynamic (clamped 20..80% between toroSOL & $WIRE by live USD mcap).
// Keeps Swig smart wallets & Squads treasuries eligible; only excludes explicit policy.excludeOwners.
// Usage:
//   node scripts/twab-splits.mjs             # dry-run (never mutates rake-splits.json)
//   node scripts/twab-splits.mjs --apply     # accumulates TWAB sample & updates rake-splits.json

import fs from "node:fs";
import path from "node:path";
import { PublicKey } from "@solana/web3.js";

const DIR = path.dirname(new URL(import.meta.url).pathname);
const SPLITS_PATH = process.env.SPLITS_PATH || path.join(DIR, "rake-splits.json");
const STATE_PATH = process.env.TWAB_STATE_PATH || path.join(DIR, "twab-state.json");
const APPLY = process.argv.includes("--apply");
const MAX_RECIPIENTS = Number(process.env.MAX_TWAB_RECIPIENTS || "40");
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const WSOL_MINT = "So11111111111111111111111111111111111111112";
const TOROSOL_MINT = "Gmd2K22WVRjhMH7eFfAWNa2y782zKSgHcgd8Gd457Mzt";
const TOROSOL_POOL = "3X1zrKG6mkWPrbKNuBckNEwUKeQkEB3FEcbSAUdzzAfp";
const AMM_POOL_OWNERS = new Set([
  "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA", // PumpSwap
  "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P", // Pump.fun
  "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc", // Orca Whirlpool
  "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8", // Raydium AMM v4
  "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK", // Raydium CLMM
  "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C", // Raydium CP-Swap
  "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo", // Meteora DLMM
  "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG", // Meteora DAMM v2
  "Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB", // Meteora DAMM v1
  "SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy", // SPL StakePool
  "SP12tWFxD9oJsVWNavTTBZvMbA6gkAmxtVgxdqvyvhY", // Sanctum StakePool
  "SPMBzsVUuoHA4Jm6KunbsotaahvVikZs1JyTW6iJvbn", // Sanctum SPMB
  "ETZVHjJsKTN6xdByfuEmaNmxmYDzpp8LmiTzpNqX4AnQ", // lp-zap vaults
]);

const RPCS = [
  process.env.RPC_URL,
  "https://api.mainnet-beta.solana.com",
  "https://api.mainnet.solana.com",
  "https://solana-rpc.publicnode.com",
].filter(Boolean);

async function rpcJson(method, params) {
  let lastErr;
  for (const url of RPCS) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(25_000),
      });
      if (!res.ok) {
        lastErr = new Error(`${url} HTTP ${res.status}`);
        continue;
      }
      const j = await res.json();
      if (j.error) {
        lastErr = new Error(`${url} RPC ${JSON.stringify(j.error)}`);
        continue;
      }
      return { result: j.result, rpcUrl: url };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error(`All RPCs failed for ${method}`);
}

async function fetchPrices(mints) {
  const url = `https://lite-api.jup.ag/price/v3?ids=${encodeURIComponent(mints.join(","))}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Jupiter price HTTP ${res.status}`);
  const j = await res.json();
  const out = {};
  for (const m of mints) {
    out[m] = Number(j?.[m]?.usdPrice ?? j?.data?.[m]?.price ?? 0);
  }
  return out;
}

function readToken2022Account(b64) {
  const buf = Buffer.from(b64, "base64");
  if (buf.length < 72) return null;
  return {
    owner: new PublicKey(buf.subarray(32, 64)).toBase58(),
    amount: buf.readBigUInt64LE(64),
  };
}

async function main() {
  const cfg = JSON.parse(fs.readFileSync(SPLITS_PATH, "utf8"));
  const p = cfg.policy;
  if (!p || !Array.isArray(p.coins) || p.coins.length !== 2) {
    throw new Error("Missing policy.coins (expected 2 coins)");
  }
  const fixedShares = Array.isArray(p.fixedShares)
    ? p.fixedShares
    : [
        { label: "house2", wallet: p.house2Wallet, bps: p.house2Bps },
        { label: "331n", wallet: p.ownerWallet, bps: p.ownerBps },
      ];
  const fixedLabels = new Map(fixedShares.map((s) => [s.wallet, s.label]));
  const fixedSum = fixedShares.reduce((a, s) => a + Number(s.bps || 0), 0) + p.twabPoolBps;
  if (fixedSum !== 10_000) throw new Error(`Policy bps sum ${fixedSum} !== 10000`);

  const excluded = new Set(p.excludeOwners || []);
  const prices = await fetchPrices([...p.coins.map((c) => c.mint), WSOL_MINT]);
  if (!(prices[TOROSOL_MINT] > 0) && prices[WSOL_MINT] > 0) {
    try {
      const { result: poolInfo } = await rpcJson("getAccountInfo", [TOROSOL_POOL, { encoding: "base64" }]);
      const b = Buffer.from(poolInfo.value.data[0], "base64");
      const tl = Number(b.readBigUInt64LE(258));
      const ps = Number(b.readBigUInt64LE(266));
      if (ps > 0 && tl > 0) prices[TOROSOL_MINT] = (tl / ps) * prices[WSOL_MINT];
    } catch {
      // leave 0 if unreachable
    }
  }
  const nowSec = Math.floor(Date.now() / 1000);

  // Load rolling TWAB accumulator: { lastTs, samples, weights: { [mint]: { [owner]: string } } }
  const state = fs.existsSync(STATE_PATH)
    ? JSON.parse(fs.readFileSync(STATE_PATH, "utf8"))
    : { lastTs: nowSec, samples: 0, weights: {} };
  const dt = Math.max(1, state.samples === 0 ? 1 : nowSec - (state.lastTs || nowSec));

  const coinStats = [];
  for (const coin of p.coins) {
    const { result, rpcUrl } = await rpcJson("getProgramAccounts", [
      TOKEN_2022_PROGRAM,
      {
        encoding: "base64",
        dataSlice: { offset: 0, length: 72 },
        filters: [{ memcmp: { offset: 0, bytes: coin.mint } }],
      },
    ]);
    const liveByOwner = new Map();
    for (const item of result || []) {
      const parsed = readToken2022Account(item.account.data[0]);
      if (!parsed || parsed.amount <= 0n || excluded.has(parsed.owner)) continue;
      liveByOwner.set(parsed.owner, (liveByOwner.get(parsed.owner) || 0n) + parsed.amount);
    }

    // Automatically exclude AMM/LP/stake-pool PDA owners (keeps Swig & Squads smart wallets!)
    const topOwners = [...liveByOwner.entries()]
      .sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0))
      .slice(0, Math.max(MAX_RECIPIENTS * 2, 80))
      .map(([o]) => o);
    const ammExcluded = [];
    for (let i = 0; i < topOwners.length; i += 100) {
      const chunk = topOwners.slice(i, i + 100);
      const { result: infoRes } = await rpcJson("getMultipleAccounts", [
        chunk,
        { encoding: "base64", dataSlice: { offset: 0, length: 0 } },
      ]);
      for (let j = 0; j < chunk.length; j++) {
        const acctOwner = infoRes?.value?.[j]?.owner;
        if (acctOwner && AMM_POOL_OWNERS.has(acctOwner)) {
          liveByOwner.delete(chunk[j]);
          ammExcluded.push(chunk[j]);
        }
      }
    }
    let eligibleTotal = 0n;
    for (const amt of liveByOwner.values()) eligibleTotal += amt;

    const coinW = state.weights[coin.mint] || {};
    for (const [owner, amt] of liveByOwner) {
      coinW[owner] = (BigInt(coinW[owner] || "0") + amt * BigInt(dt)).toString();
    }
    state.weights[coin.mint] = coinW;

    const uiSupply = Number(eligibleTotal) / 10 ** coin.decimals;
    const price = prices[coin.mint] || 0;
    const eligibleMcapUsd = uiSupply * price;
    coinStats.push({
      symbol: coin.symbol,
      mint: coin.mint,
      rpcUrl,
      holders: liveByOwner.size,
      ammExcludedCount: ammExcluded.length,
      priceUsd: price,
      eligibleMcapUsd,
      totalWeight: Object.values(coinW).reduce((a, v) => a + BigInt(v), 0n),
    });
  }

  state.lastTs = nowSec;
  state.samples = (state.samples || 0) + 1;

  // Dynamic ratio between coin[0] and coin[1] by live eligible USD mcap, clamped [20%, 80%]
  const m0 = coinStats[0].eligibleMcapUsd;
  const m1 = coinStats[1].eligibleMcapUsd;
  let share0 = 0.5;
  if (m0 > 0 && m1 > 0) {
    share0 = Math.max(0.2, Math.min(0.8, m0 / (m0 + m1)));
  } else if (m0 > 0) {
    share0 = 0.8;
  } else if (m1 > 0) {
    share0 = 0.2;
  }
  const poolBps0 = Math.round(p.twabPoolBps * share0);
  const poolBps1 = p.twabPoolBps - poolBps0;
  coinStats[0].poolBps = poolBps0;
  coinStats[1].poolBps = poolBps1;

  // Allocate bps per wallet across both coins (merge duplicate holders!)
  const bpsByWallet = new Map();
  const addBps = (w, bps) => {
    if (bps > 0) bpsByWallet.set(w, (bpsByWallet.get(w) || 0) + bps);
  };
  for (const cs of coinStats) {
    if (cs.totalWeight <= 0n || cs.poolBps <= 0) continue;
    const coinW = state.weights[cs.mint] || {};
    const entries = Object.entries(coinW)
      .map(([owner, w]) => ({ owner, w: BigInt(w) }))
      .sort((a, b) => (b.w > a.w ? 1 : b.w < a.w ? -1 : 0))
      .slice(0, MAX_RECIPIENTS);
    const subTotal = entries.reduce((a, e) => a + e.w, 0n);
    if (subTotal <= 0n) continue;
    let allocated = 0;
    for (const e of entries) {
      const b = Number((e.w * BigInt(cs.poolBps)) / subTotal);
      allocated += b;
      addBps(e.owner, b);
    }
    const rem = cs.poolBps - allocated;
    if (rem > 0) addBps(p.ownerWallet, rem);
  }

  // Merge fixed shares (10% house2 + 10% house3 + 10% 331n)
  for (const s of fixedShares) {
    addBps(s.wallet, s.bps);
  }

  const shares = [...bpsByWallet.entries()]
    .map(([wallet, bps]) => ({
      label: fixedLabels.get(wallet) || `twab:${wallet.slice(0, 4)}…${wallet.slice(-4)}`,
      wallet,
      bps,
    }))
    .sort((a, b) => b.bps - a.bps);

  const sumBps = shares.reduce((a, s) => a + s.bps, 0);
  if (sumBps !== 10_000) throw new Error(`Final bps sum ${sumBps} !== 10000`);

  const summary = {
    ok: true,
    applied: APPLY,
    samples: state.samples,
    dtSec: dt,
    coins: coinStats.map((c) => ({
      symbol: c.symbol,
      holders: c.holders,
      ammExcludedCount: c.ammExcludedCount,
      priceUsd: c.priceUsd,
      eligibleMcapUsd: Number(c.eligibleMcapUsd.toFixed(2)),
      poolBps: c.poolBps,
      rpcUrl: c.rpcUrl,
    })),
    shareCount: shares.length,
    sumBps,
    top5: shares.slice(0, 5),
  };

  if (APPLY) {
    fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
    cfg.shares = shares;
    cfg.lastTwabAt = new Date().toISOString();
    fs.writeFileSync(SPLITS_PATH, JSON.stringify(cfg, null, 2) + "\n");
  }
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((e) => {
  console.error(JSON.stringify({ ok: false, error: e instanceof Error ? e.message : String(e) }));
  process.exit(1);
});
