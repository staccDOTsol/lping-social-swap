import type { Keypair } from "@solana/web3.js";
import { encodeBase58 } from "../../core/codec.ts";
import { V1_MAX_TX_BYTES } from "../../core/txv1.ts";

// Trust the selected wallet's explicit approval; never change the message bytes after approval.
// All unsigned slots must match fresh keys we generated for this specific quote.
export async function completeApprovedCosignV1(
  wire: Uint8Array,
  expectedEphemeral: ReadonlySet<string>,
  keypairs: ReadonlyMap<string, Keypair>,
  sign: (kp: Keypair, msg: Uint8Array) => Promise<Uint8Array | null>,
): Promise<Uint8Array> {
  if (!(wire instanceof Uint8Array) || wire[0] !== 0x81 || wire.length > V1_MAX_TX_BYTES ||
      wire.length < 42 || wire[1] < 2 || wire[1] > wire[41]) throw new Error("Invalid approved co-sign wire");
  const n = wire[1];
  const end = wire.length - n * 64;
  if (end < 42 + 32 * wire[41] + 4 * wire[40]) throw new Error("Truncated approved message");
  const out = wire.slice();
  const message = out.subarray(0, end);
  const seen = new Set<string>();
  let walletSigners = 0;
  for (let i = 0; i < n; i++) {
    const pub = out.subarray(42 + i * 32, 74 + i * 32);
    const pk = encodeBase58(pub);
    if (seen.has(pk)) throw new Error("Duplicate signer");
    seen.add(pk);
    const sig = out.subarray(end + i * 64, end + (i + 1) * 64);
    if (expectedEphemeral.has(pk)) {
      if (sig.some(b => b !== 0) || !keypairs.has(pk)) throw new Error("Unexpected position signature");
      const signed = await sign(keypairs.get(pk)!, message);
      if (!signed || signed.length !== 64) throw new Error("Position signing failed");
      sig.set(signed);
    } else {
      if (!sig.some(b => b !== 0)) throw new Error("Missing approved wallet signature");
      walletSigners++;
    }
    const key = await crypto.subtle.importKey("raw", pub as BufferSource, {name:"Ed25519"}, false, ["verify"]);
    if (!await crypto.subtle.verify("Ed25519", key, sig as BufferSource, message as BufferSource)) {
      throw new Error("Approved message signature failed verification");
    }
  }
  if (walletSigners < 1 || [...expectedEphemeral].some(pk => !seen.has(pk))) throw new Error("Co-sign set changed");
  return out;
}
