import { VersionedTransaction } from "@solana/web3.js";
import {
  ataAddress, decodeBase64, encodeBase58, LP_ZAP_PROGRAM_ID, orderWhirlpoolMints,
  TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, whirlpoolPda, positionPda, lockConfigPda,
} from "../../core/codec.ts";
import { FLAG_IN_IS_A } from "../../core/swap-lock.ts";
import { FLAG_TORO_AXIS, FLAG_USE_SHARED_VAULT, FLAG_REUSE_IN_USER_POS, FLAG_REUSE_OUT_USER_POS, RAKE_VAULT_PDA, STATIC_ALT_ADDRESS } from "../../core/swap-lock-v2.ts";
import { VERIFIED_12NQ_TIERS } from "../../core/tokens.ts";
import { parseSwapAndLockIxData } from "../../worker/solana.ts";
import type { BuiltTxEntry } from "./useSwapLock.ts";

export type SwapIntent = {
  payer: string;
  amount: string;
  inputMint: string;
  outputMint: string;
  tierId: string;
  inBps: number;
  outBps: number;
  slippageBps: number;
  format: "v1" | "v0";
  positionMints: readonly string[];
};

export type ProofPosition = { position: string; ata: string; owner: string; pool: string; mint?: string; lock?: string; tickLower?: number; tickUpper?: number; fresh: boolean };

type Instruction = { programIdIndex: number; accountKeyIndexes: number[]; data: Uint8Array };

// Match the compact layout used by compileUnsignedTransactionV1, including
// the optional transaction configuration between addresses and instructions.
function decodeV1(wire: Uint8Array) {
  const view = new DataView(wire.buffer, wire.byteOffset, wire.byteLength);
  const keys = Array.from({ length: wire[41] }, (_, i) =>
    encodeBase58(wire.subarray(42 + 32 * i, 74 + 32 * i)));
  const mask = view.getUint32(4, true);
  if (mask & ~31 || (mask & 3) % 3 !== 0) throw new Error("Invalid v1 configuration");
  const configBytes = [1, 2, 4, 8, 16].filter(bit => bit & mask).length * 4;
  const headers = 42 + 32 * keys.length + configBytes;
  let payload = headers + 4 * wire[40];
  const instructions: Instruction[] = [];
  for (let i = 0; i < wire[40]; i++) {
    const header = headers + 4 * i;
    const dataStart = payload + wire[header + 1];
    const end = dataStart + view.getUint16(header + 2, true);
    instructions.push({
      programIdIndex: wire[header],
      accountKeyIndexes: [...wire.subarray(payload, dataStart)],
      data: wire.subarray(dataStart, end),
    });
    payload = end;
  }
  if (payload !== wire.length - 64 * wire[1]) throw new Error("Invalid v1 transaction length");
  return { keys, instructions };
}

async function decodeV0(wire: Uint8Array, loadAlt: () => Promise<string[]>) {
  const { message } = VersionedTransaction.deserialize(wire);
  const keys = message.staticAccountKeys.map(k => k.toBase58());
  const lookups = message.addressTableLookups;
  if (lookups.length) {
    const [lookup] = lookups;
    if (lookups.length !== 1 || lookup.accountKey.toBase58() !== STATIC_ALT_ADDRESS) {
      throw new Error("Unexpected address lookup table");
    }
    const addresses = await loadAlt();
    for (const index of [...lookup.writableIndexes, ...lookup.readonlyIndexes]) {
      if (!addresses[index]) throw new Error("Missing lookup address");
      keys.push(addresses[index]);
    }
  }
  return { keys, instructions: message.compiledInstructions };
}

// Verify the actual transaction chosen for simulation. Metadata alone can't
// distinguish a stale build or a swap-only retry from the requested LP lock.
export async function verifySwapInstruction(
  entry: BuiltTxEntry, intent: SwapIntent, minOut: string, pool: string,
  loadAlt: () => Promise<string[]>,
) {
  const wire = decodeBase64(entry.wireBase64);
  const { keys, instructions } = entry.format === "v1" ? decodeV1(wire) : await decodeV0(wire, loadAlt);
  const zaps = instructions.filter(ix => keys[ix.programIdIndex] === LP_ZAP_PROGRAM_ID);
  if (keys.length !== entry.accountCount || zaps.length !== 1) throw new Error("Expected one lp-zap swap");
  const ix = zaps[0];
  const zap = parseSwapAndLockIxData(encodeBase58(ix.data));
  const key = (i: number) => keys[ix.accountKeyIndexes[i]];
  const matchesAta = (i: number, mint: string) => [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID].some(
    program => key(i) === ataAddress(intent.payer, mint, program));
  if (zap?.tag !== 3 || zap.grossIn.toString() !== intent.amount || zap.minOut.toString() !== minOut ||
      zap.inBps !== intent.inBps || zap.outBps !== intent.outBps ||
      (zap.flags & (FLAG_TORO_AXIS | FLAG_USE_SHARED_VAULT)) ||
      key(0) !== intent.payer || !matchesAta(zap.userAtaInIdx, intent.inputMint) ||
      !matchesAta(zap.userAtaOutIdx, intent.outputMint)) {
    throw new Error("Swap instruction changed · Refresh and retry.");
  }
  const proofs: ProofPosition[] = [];
  if (intent.inBps || intent.outBps) {
    const tier = VERIFIED_12NQ_TIERS.find(t => t.id === intent.tierId);
    const { mintA, mintB, xIsA } = orderWhirlpoolMints(intent.inputMint, intent.outputMint);
    if (!tier || zap.whirlpoolIdx === null || zap.mintAIdx === null || zap.mintBIdx === null ||
        key(zap.mintAIdx) !== mintA || key(zap.mintBIdx) !== mintB ||
        Boolean(zap.flags & FLAG_IN_IS_A) !== xIsA || key(zap.whirlpoolIdx) !== pool ||
        pool !== whirlpoolPda(tier.config, mintA, mintB, tier.feeTierIndex)) {
      throw new Error("LP destination changed · Refresh and retry.");
    }
    // The verified Tag 3 wire ends with one 26-byte position descriptor per
    // requested leg. Bind post-simulation proofs to the actual wire, never
    // to untrusted response metadata. Reject substituted wallet/rake NFTs.
    const sides = [{ bps: intent.inBps, reuse: Boolean(zap.flags & FLAG_REUSE_IN_USER_POS) },
      { bps: intent.outBps, reuse: Boolean(zap.flags & FLAG_REUSE_OUT_USER_POS) }].filter(x => x.bps > 0);
    const start = ix.data.length - sides.length * 26;
    if (start < 17 || key(ix.data[start - 17 + 14]) !== RAKE_VAULT_PDA) throw new Error("Unexpected shared rake authority");
    const view = new DataView(ix.data.buffer, ix.data.byteOffset, ix.data.byteLength);
    for (const [i, side] of sides.entries()) {
      const o = start + i * 26;
      const mint = key(ix.data[o + 18]), position = key(ix.data[o + 19]), ata = key(ix.data[o + 20]), lock = key(ix.data[o + 21]);
      const rakePosition = key(ix.data[o + 24]), rakeAta = key(ix.data[o + 25]);
      if (!mint || !position || !ata || !lock || !rakePosition || !rakeAta ||
          position !== positionPda(mint) || ata !== ataAddress(intent.payer, mint, TOKEN_2022_PROGRAM_ID) || lock !== lockConfigPda(position) ||
          (!side.reuse && !intent.positionMints.includes(mint))) throw new Error("LP position accounts changed · Refresh and retry.");
      proofs.push({ position, ata, lock, mint, owner: intent.payer, pool, fresh: !side.reuse,
        tickLower: view.getInt32(o,true), tickUpper: view.getInt32(o+4,true) },
      { position: rakePosition, ata: rakeAta, owner: RAKE_VAULT_PDA, pool, fresh: false });
    }
  }
  return proofs;
}
