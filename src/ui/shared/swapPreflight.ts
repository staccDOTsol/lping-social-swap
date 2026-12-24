import { decodeBase64, encodeBase58, LP_ZAP_PROGRAM_ID, ORCA_WHIRLPOOL_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, positionPda, ataAddress } from "../../core/codec.ts";
import { calcLockSplit } from "../../core/swap-lock.ts";
import { V0_MAX_TX_BYTES, V0_VERSION_PREFIX } from "../../core/txv0.ts";
import { V1_MAX_TX_BYTES, V1_VERSION_PREFIX } from "../../core/txv1.ts";
import type { BuildTxResult, BuiltTxEntry, SimulationSummary } from "./useSwapLock.ts";
import type { SwapIntent, ProofPosition } from "./swapWire.ts";

// Older Workers returned setup transactions alongside a swap compiled with
// placeholder rake accounts. Neither the setup nor the swap is safe to present.
export function selectSwapWire(built: BuildTxResult, intent: SwapIntent): BuiltTxEntry {
  const bundles = [built.txs, built.v0Txs];
  if (built.setupRequired || built.error === "RAKE_SETUP_REQUIRED" || built.setupPlan?.length ||
      bundles.some((list) => list && (list.length > 1 || list.some((e) => e.role !== "swap_lock")))) {
    const sides = built.setupPlan?.map(p => p.side).join(" + ");
    const reason = built.poolExists === false ? "new pool" : sides ? `rake ${sides} position` : "rake position";
    throw new Error(`LP setup required · ${reason} unavailable. Nothing signed.`);
  }
  if (built.ok !== true) throw new Error(built.detail || built.error || "Swap build failed");
  if ((intent.inBps && built.rakePositionsReady?.in !== true) || (intent.outBps && built.rakePositionsReady?.out !== true)) {
    throw new Error("LP position unavailable · Refresh and retry. Nothing signed.");
  }
  const info = built.disclosure;
  const breakdown = built.breakdown;
  const mask = (intent.inBps ? 9 : 0) | (intent.outBps ? 10 : 0);
  if (built.inputMint !== intent.inputMint || built.outputMint !== intent.outputMint ||
      breakdown?.tier !== intent.tierId || built.legsMask !== mask ||
      !Number.isSafeInteger(built.snapshotSlot) || !(built.snapshotSlot! > 0) ||
      breakdown?.grossIn !== intent.amount || info?.programId !== LP_ZAP_PROGRAM_ID ||
      info.inLockBps !== intent.inBps || info.outLockBps !== intent.outBps || info.slippageBps !== intent.slippageBps) {
    throw new Error("Swap amount or settings changed · Refresh and retry.");
  }
  const expected = BigInt(breakdown.expectedSwapOut ?? "0");
  const input = calcLockSplit(BigInt(intent.amount), intent.inBps);
  const output = calcLockSplit(expected, intent.outBps);
  const minOut = BigInt(breakdown.minOut ?? "0");
  const net = expected - output.total;
  const threshold = expected * BigInt(10_000 - intent.slippageBps) / 10_000n;
  const minimum = threshold - calcLockSplit(threshold, intent.outBps).total;
  if (minOut <= 0n || minOut < minimum || minOut > net || breakdown.netUserOut !== net.toString() ||
      [[input, breakdown.inLock], [output, breakdown.outLock]].some(([split, leg]) =>
        !split || !leg || leg.bps !== split.bps || leg.total !== split.total.toString() ||
        leg.userSave !== split.userSave.toString() || leg.rake331n !== split.rake331n.toString() ||
        (split.bps > 0 && split.rake331n === 0n))) {
    throw new Error("Swap minimum or lock split changed · Refresh and retry.");
  }
  const v1 = intent.format === "v1";
  const entry = bundles.find((list) => list?.[0]?.format === intent.format)?.[0];
  if (!entry?.wireBase64 || entry.exceedsLimit || entry.exceedsAccountLimit ||
      entry.accountCount > 64 || (v1 ? built.exceedsV1Limit : built.exceedsV0Limit)) {
    throw new Error(`${intent.format} unavailable for this route · Refresh or change wallet.`);
  }
  const wire = decodeBase64(entry.wireBase64);
  if (entry.wireBase64 !== (v1 ? built.v1WireBase64 : built.v0WireBase64) ||
      wire.length !== entry.bytesLength || wire.length > (v1 ? V1_MAX_TX_BYTES : V0_MAX_TX_BYTES)) {
    throw new Error("Transaction size or version mismatch · Refresh and retry.");
  }
  // v1 appends signatures. v0 prefixes them, and the account limit (64)
  // keeps both the signature count and static address count to a single byte.
  const count = v1 ? wire[1] : wire[0];
  const header = v1 ? 0 : 1 + count * 64;
  const addressStart = v1 ? 42 : header + 5;
  const required = entry.requiredEphemeralSigners.map((s) => typeof s === "string" ? s : s.pubkey);
  const signatures = v1 ? wire.subarray(-64 * count) : wire.subarray(1, header);
  if (count < 1 || count > 3 || signatures.some(Boolean) || wire[header] !== (v1 ? V1_VERSION_PREFIX : V0_VERSION_PREFIX) ||
      wire[header + 1] !== count || wire[addressStart - 1] < count ||
      count !== info.signerCount || count !== required.length + 1 ||
      encodeBase58(wire.subarray(addressStart, addressStart + 32)) !== intent.payer) {
    throw new Error("Signer mismatch · Reconnect your wallet.");
  }
  const pending = new Set(required);
  for (let i = 1; i < count; i++) {
    const start = addressStart + 32 * i;
    const address = encodeBase58(wire.subarray(start, start + 32));
    if (!intent.positionMints.includes(address) || !pending.delete(address)) {
      throw new Error("Unexpected position signer · Refresh and retry.");
    }
  }
  return entry;
}

export interface SimAccount { owner: string; data: [string,string]; lamports: number }
const POSITION_DISC = [170,188,143,228,122,64,247,208];
const bytes = (a: SimAccount | null | undefined) => a && Array.isArray(a.data) ? decodeBase64(a.data[0]) : null;
const nle = (d: Uint8Array, start: number, size: number) => d.subarray(start,start+size).reduceRight((n,b)=>(n<<8n)|BigInt(b),0n);
function positionLiquidity(a:SimAccount|null|undefined, p:ProofPosition): { liquidity:bigint;mint:string } | null {
  const d=bytes(a);
  if (!d || a?.owner !== ORCA_WHIRLPOOL_PROGRAM_ID || d.length !== 216 || !POSITION_DISC.every((x,i)=>d[i]===x) || encodeBase58(d.subarray(8,40)) !== p.pool) return null;
  const mint=encodeBase58(d.subarray(40,72));
  const v=new DataView(d.buffer,d.byteOffset,d.byteLength);
  if(positionPda(mint)!==p.position || (p.mint && p.mint!==mint) || (p.tickLower!==undefined&&v.getInt32(88,true)!==p.tickLower) || (p.tickUpper!==undefined&&v.getInt32(92,true)!==p.tickUpper)) return null;
  return {liquidity:nle(d,72,16),mint};
}
export function proofAccountAddresses(proofs:readonly ProofPosition[]):string[]{return [...new Set(proofs.flatMap(p=>[p.position,p.ata,...(p.lock?[p.lock]:[])]))]}
// RPC logs can be truncated despite a successful transaction. Verify actual
// simulated post-state for every encoded user and protocol position instead.
// All positions must increase liquidity; a cold user NFT must be newly created,
// permanently frozen, controlled by the requested wallet, and in the exact pool.
export function verifyPositionProofs(proofs:readonly ProofPosition[],before:Map<string,SimAccount|null>,after:Map<string,SimAccount|null>):boolean {
  if(!proofs.length)return false;
  return proofs.every(p=>{
    const pre=before.get(p.position),post=positionLiquidity(after.get(p.position),p),prev=positionLiquidity(pre,p);
    if(!before.has(p.position)||!post||(p.fresh?pre!==null:!prev)||post.liquidity<=(prev?.liquidity??0n))return false;
    const a=after.get(p.ata),d=bytes(a);
    if(!d||d.length<165||a?.owner!==TOKEN_2022_PROGRAM_ID||d[108]!==2||nle(d,64,8)!==1n||encodeBase58(d.subarray(0,32))!==post.mint||encodeBase58(d.subarray(32,64))!==p.owner||p.ata!==ataAddress(p.owner,post.mint,TOKEN_2022_PROGRAM_ID))return false;
    if(p.lock){const lock=after.get(p.lock);if(!lock||lock.owner!==ORCA_WHIRLPOOL_PROGRAM_ID||!bytes(lock)?.length)return false;}
    return true;
  });
}

export interface SimulationValue {
  err?: unknown;
  unitsConsumed?: number;
  fee?: number;
  logs?: string[];
  accounts?: Array<SimAccount|null>;
}

export function readSimulation(val: SimulationValue | undefined, lockMask: number, proofVerified?: boolean): SimulationSummary {
  const logs = Array.isArray(val?.logs) ? val.logs : [];
  const units = val?.unitsConsumed;
  const unitsConsumed = typeof units === "number" && Number.isSafeInteger(units) && units > 0 ? units : null;
  let err: string | null = null;
  if (val?.err != null) {
    const drift = logs.some((line) => line.includes(`Program ${LP_ZAP_PROGRAM_ID} failed: custom program error: `) &&
      /0x1[03]$/.test(line));
    err = drift ? "LP position changed · Refresh and retry." : JSON.stringify(val.err);
  } else if (val?.err !== null || unitsConsumed === null) {
    err = "Incomplete simulation · Retry.";
  } else {
    // A nominally successful swap can still round a requested lock down to zero.
    const masks = logs.map(line => /^Program log: lp_zap:v2:legs=(\d+)$/.exec(line)).filter(Boolean);
    const correctMask = masks.length === 1 && Number(masks[0]![1]) === (lockMask ? lockMask | 8 : 0);
    if (proofVerified === false || (!correctMask && !(masks.length === 0 && lockMask > 0 && proofVerified === true))) {
      err = "Requested LP lock not verified · Refresh and retry.";
    }
  }
  return {
    attempted: true, ok: err === null, err, unitsConsumed, logs: logs.slice(-16),
    fee: typeof val?.fee === "number" && Number.isSafeInteger(val.fee) && val.fee >= 0 ? val.fee : undefined,
  };
}
