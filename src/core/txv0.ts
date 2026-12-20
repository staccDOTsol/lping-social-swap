// Zero-dependency bit-exact Solana Transaction v0 (0x80, <= 1,232 B) compiler with ALT compression.
// Wire format matches @solana/web3.js VersionedTransaction.deserialize() exactly:
//   [sigs: compactU16(S) + 64B*S]
//   [msg: 0x80, numReqSig, numROSigned, numROUnsigned,
//         compactU16(N_static) + 32B*N_static,
//         recentBlockhash(32B),
//         compactU16(M_ix) + (programIdIdx, compactU16(K), keyIdxs[K], compactU16(D), data[D])*M,
//         compactU16(L_alt) + (altKey(32B), compactU16(W), wIdxs[W], compactU16(R), rIdxs[R])*L]

import { decodeBase58, encodeBase64 } from "./codec.ts";
import type { RawInstruction } from "./txv1.ts";

export const V0_VERSION_PREFIX = 0x80;
export const V0_MAX_TX_BYTES = 1_232;

export interface AddressLookupTableInput {
  key: string;
  addresses: readonly string[];
}

export interface CompiledV0Unsigned {
  version: 0;
  feePayer: string;
  signerPubkeys: string[];
  staticAddresses: string[];
  loadedWritable: string[];
  loadedReadable: string[];
  addressTableLookups: Array<{
    accountKey: string;
    writableIndexes: number[];
    readonlyIndexes: number[];
  }>;
  numRequiredSignatures: number;
  numReadonlySignedAccounts: number;
  numReadonlyUnsignedAccounts: number;
  messageBytes: Uint8Array;
  wireBytes: Uint8Array;
  wireBase64: string;
  txBytesLength: number;
  accountCount: number;
  exceedsV0Limit: boolean;
  exceedsAccountLimit: boolean;
}

function compactU16(value: number): Uint8Array {
  if (!Number.isInteger(value) || value < 0 || value > 0xffff) {
    throw new RangeError(`compactU16 out of range: ${value}`);
  }
  const out: number[] = [];
  let rem = value;
  for (;;) {
    let elem = rem & 0x7f;
    rem >>= 7;
    if (rem === 0) {
      out.push(elem);
      break;
    }
    elem |= 0x80;
    out.push(elem);
  }
  return Uint8Array.from(out);
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let len = 0;
  for (const p of parts) len += p.length;
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function compileUnsignedTransactionV0(
  feePayer: string,
  recentBlockhash: string,
  instructions: RawInstruction[],
  lookupTables: readonly AddressLookupTableInput[] = [],
): CompiledV0Unsigned {
  if (instructions.length === 0 || instructions.length > 255) {
    throw new Error(`invalid instruction count: ${instructions.length}`);
  }

  const meta = new Map<
    string,
    { address: string; isSigner: boolean; isWritable: boolean; isProgram: boolean }
  >();
  const touch = (address: string, isSigner: boolean, isWritable: boolean, isProgram: boolean) => {
    const prev = meta.get(address);
    if (prev) {
      prev.isSigner ||= isSigner;
      prev.isWritable ||= isWritable;
      prev.isProgram ||= isProgram;
    } else {
      meta.set(address, { address, isSigner, isWritable, isProgram });
    }
  };

  touch(feePayer, true, true, false);
  for (const ix of instructions) {
    touch(ix.programId, false, false, true);
    for (const k of ix.keys) {
      touch(k.address, k.isSigner, k.isWritable, false);
    }
  }

  const ws: string[] = [feePayer];
  const rs: string[] = [];
  const wnCandidates: string[] = [];
  const rnCandidates: string[] = [];

  for (const e of meta.values()) {
    if (e.address === feePayer) continue;
    if (e.isSigner && e.isWritable) ws.push(e.address);
    else if (e.isSigner) rs.push(e.address);
    else if (e.isWritable) wnCandidates.push(e.address);
    else rnCandidates.push(e.address);
  }

  const wnStatic: string[] = [];
  const rnStatic: string[] = [];
  const loadedWritable: string[] = [];
  const loadedReadable: string[] = [];

  // Map non-signer, non-invoked accounts into lookup tables (first matching ALT wins).
  const lookupMap = new Map<
    string,
    { accountKey: string; wSet: Map<number, string>; rSet: Map<number, string> }
  >();
  const findInAlts = (addr: string): { key: string; index: number } | null => {
    for (const alt of lookupTables) {
      const idx = alt.addresses.indexOf(addr);
      if (idx >= 0 && idx <= 255) return { key: alt.key, index: idx };
    }
    return null;
  };
  const ensureLookup = (key: string) => {
    let entry = lookupMap.get(key);
    if (!entry) {
      entry = { accountKey: key, wSet: new Map(), rSet: new Map() };
      lookupMap.set(key, entry);
    }
    return entry;
  };

  const wnSet = new Set(wnCandidates);
  const rnSet = new Set(rnCandidates);
  const placedW = new Set<string>();
  const placedR = new Set<string>();

  for (const addr of wnCandidates) {
    const entry = meta.get(addr)!;
    // Invoked programs cannot be loaded via ALT in Solana v0.
    const hit = !entry.isProgram ? findInAlts(addr) : null;
    if (hit) {
      ensureLookup(hit.key).wSet.set(hit.index, addr);
      placedW.add(addr);
    } else {
      wnStatic.push(addr);
    }
  }
  for (const addr of rnCandidates) {
    const entry = meta.get(addr)!;
    const hit = !entry.isProgram ? findInAlts(addr) : null;
    if (hit) {
      ensureLookup(hit.key).rSet.set(hit.index, addr);
      placedR.add(addr);
    } else {
      rnStatic.push(addr);
    }
  }

  // Build lookup tables & combined account key index matching Solana v0 spec order:
  //   [staticKeys..., allAltWritableKeys..., allAltReadonlyKeys...]
  const addressTableLookups: CompiledV0Unsigned["addressTableLookups"] = [];
  for (const entry of lookupMap.values()) {
    const writableIndexes = [...entry.wSet.keys()].sort((a, b) => a - b);
    const readonlyIndexes = [...entry.rSet.keys()].sort((a, b) => a - b);
    if (writableIndexes.length === 0 && readonlyIndexes.length === 0) continue;
    for (const i of writableIndexes) loadedWritable.push(entry.wSet.get(i)!);
    for (const i of readonlyIndexes) loadedReadable.push(entry.rSet.get(i)!);
    addressTableLookups.push({
      accountKey: entry.accountKey,
      writableIndexes,
      readonlyIndexes,
    });
  }

  // Guard sanity: every candidate was placed.
  if (placedW.size + wnStatic.length !== wnSet.size || placedR.size + rnStatic.length !== rnSet.size) {
    throw new Error("internal v0 account partitioning mismatch");
  }

  const staticAddresses = [...ws, ...rs, ...wnStatic, ...rnStatic];
  const allAddresses = [...staticAddresses, ...loadedWritable, ...loadedReadable];
  const idxMap = new Map<string, number>();
  allAddresses.forEach((a, i) => idxMap.set(a, i));

  const ixParts: Uint8Array[] = [];
  for (const ix of instructions) {
    const pidIdx = idxMap.get(ix.programId);
    if (pidIdx === undefined || pidIdx > 255) {
      throw new Error(`invalid v0 program index for ${ix.programId}`);
    }
    const keyIdxs = new Uint8Array(ix.keys.length);
    for (let i = 0; i < ix.keys.length; i++) {
      const ki = idxMap.get(ix.keys[i]!.address);
      if (ki === undefined || ki > 255) {
        throw new Error(`invalid v0 account index for ${ix.keys[i]!.address}`);
      }
      keyIdxs[i] = ki;
    }
    ixParts.push(
      Uint8Array.of(pidIdx),
      compactU16(ix.keys.length),
      keyIdxs,
      compactU16(ix.data.length),
      ix.data,
    );
  }

  const lookupParts: Uint8Array[] = [];
  for (const l of addressTableLookups) {
    lookupParts.push(
      decodeBase58(l.accountKey, 32),
      compactU16(l.writableIndexes.length),
      Uint8Array.from(l.writableIndexes),
      compactU16(l.readonlyIndexes.length),
      Uint8Array.from(l.readonlyIndexes),
    );
  }

  const numRequiredSignatures = ws.length + rs.length;
  const messageBytes = concatBytes([
    Uint8Array.of(V0_VERSION_PREFIX, numRequiredSignatures, rs.length, rnStatic.length),
    compactU16(staticAddresses.length),
    ...staticAddresses.map((a) => decodeBase58(a, 32)),
    decodeBase58(recentBlockhash, 32),
    compactU16(instructions.length),
    ...ixParts,
    compactU16(addressTableLookups.length),
    ...lookupParts,
  ]);

  const wireBytes = concatBytes([
    compactU16(numRequiredSignatures),
    new Uint8Array(numRequiredSignatures * 64),
    messageBytes,
  ]);

  return {
    version: 0,
    feePayer,
    signerPubkeys: [...ws, ...rs],
    staticAddresses,
    loadedWritable,
    loadedReadable,
    addressTableLookups,
    numRequiredSignatures,
    numReadonlySignedAccounts: rs.length,
    numReadonlyUnsignedAccounts: rnStatic.length,
    messageBytes,
    wireBytes,
    wireBase64: encodeBase64(wireBytes),
    txBytesLength: wireBytes.length,
    accountCount: allAddresses.length,
    exceedsV0Limit: wireBytes.length > V0_MAX_TX_BYTES,
    exceedsAccountLimit: allAddresses.length > 64,
  };
}
