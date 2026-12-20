// Bit-exact Solana Transaction v1 (SIMD-0385, prefix 0x81, <= 4,096 B, zero ALT) compiler.
// Matches verified mainnet wire layout from torosol/src/lib_v1_atomic_claim.ts:
//   [0]        u8      0x81
//   [1]        u8      numRequiredSignatures
//   [2]        u8      numReadonlySignedAccounts
//   [3]        u8      numReadonlyUnsignedAccounts
//   [4..8]     u32le   configMask
//   [8..40]    [u8;32] recentBlockhash
//   [40]       u8      numInstructions
//   [41]       u8      numAddresses
//   [42..+32N] [32B]*N staticAddresses (writableSigners[payer first], readonlySigners, writableNonSigners, readonlyNonSigners)
//   [..+4P]    configValues (ascending mask bits: priorityFee u64le [0x03], cuLimit u32le [0x04], loadedData u32le [0x08], heap u32le [0x10])
//   [..+4M]    instruction headers: [programIdIndex:u8, numAccounts:u8, dataLen:u16le] * M
//   [..+sum]   instruction payloads: [accountIndices:u8[numAccounts], data:u8[dataLen]] * M
//   [end-64S..end] signatures (zero-filled placeholders until signed)

import { decodeBase58, encodeBase64 } from "./codec.ts";

export const V1_VERSION_PREFIX = 0x81;
export const V1_MAX_TX_BYTES = 4_096;
export const V1_CFG_PRIORITY_FEE = 0x03; // u64le total priority fee in lamports
export const V1_CFG_CU_LIMIT = 0x04; // u32le CU limit
export const V1_CFG_LOADED_ACCOUNTS_DATA_SIZE = 0x08;
export const V1_CFG_HEAP_SIZE = 0x10;

export interface RawAccountMeta {
  address: string;
  isSigner: boolean;
  isWritable: boolean;
}

export interface RawInstruction {
  programId: string;
  keys: RawAccountMeta[];
  data: Uint8Array;
}

export interface V1Config {
  priorityFeeLamports?: bigint;
  computeUnitLimit?: number;
  loadedAccountsDataSizeLimit?: number;
  heapSize?: number;
}

export interface CompiledV1Unsigned {
  version: 1;
  feePayer: string;
  signerPubkeys: string[];
  staticAddresses: string[];
  numRequiredSignatures: number;
  numReadonlySignedAccounts: number;
  numReadonlyUnsignedAccounts: number;
  configMask: number;
  messageBytes: Uint8Array;
  wireBytes: Uint8Array;
  wireBase64: string;
  txBytesLength: number;
  accountCount: number;
  exceedsV1Limit: boolean;
  exceedsAccountLimit: boolean;
}

function u16le(v: number): Uint8Array {
  return Uint8Array.of(v & 0xff, (v >>> 8) & 0xff);
}
function u32le(v: number): Uint8Array {
  return Uint8Array.of(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
}
function u64le(v: bigint): Uint8Array {
  const out = new Uint8Array(8);
  let x = v;
  for (let i = 0; i < 8; i++) {
    out[i] = Number(x & 0xffn);
    x >>= 8n;
  }
  return out;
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

export function compileUnsignedTransactionV1(
  feePayer: string,
  recentBlockhash: string,
  instructions: RawInstruction[],
  config: V1Config = {},
): CompiledV1Unsigned {
  if (instructions.length === 0 || instructions.length > 255) {
    throw new Error(`invalid instruction count: ${instructions.length}`);
  }
  const map = new Map<string, { address: string; isSigner: boolean; isWritable: boolean; isProgram: boolean }>();
  const touch = (address: string, isSigner: boolean, isWritable: boolean, isProgram: boolean) => {
    const prev = map.get(address);
    if (prev) {
      prev.isSigner ||= isSigner;
      prev.isWritable ||= isWritable;
      prev.isProgram ||= isProgram;
    } else {
      map.set(address, { address, isSigner, isWritable, isProgram });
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
  const wn: string[] = [];
  const rn: string[] = [];

  for (const e of map.values()) {
    if (e.address === feePayer) continue;
    if (e.isSigner && e.isWritable) ws.push(e.address);
    else if (e.isSigner) rs.push(e.address);
    else if (e.isWritable) wn.push(e.address);
    else rn.push(e.address);
  }

  const staticAddresses = [...ws, ...rs, ...wn, ...rn];
  const idxMap = new Map<string, number>();
  staticAddresses.forEach((a, i) => idxMap.set(a, i));

  let configMask = 0;
  const configParts: Uint8Array[] = [];
  if (config.priorityFeeLamports !== undefined) {
    configMask |= V1_CFG_PRIORITY_FEE;
    configParts.push(u64le(config.priorityFeeLamports));
  }
  if (config.computeUnitLimit !== undefined) {
    configMask |= V1_CFG_CU_LIMIT;
    configParts.push(u32le(config.computeUnitLimit));
  }
  if (config.loadedAccountsDataSizeLimit !== undefined) {
    configMask |= V1_CFG_LOADED_ACCOUNTS_DATA_SIZE;
    configParts.push(u32le(config.loadedAccountsDataSizeLimit));
  }
  if (config.heapSize !== undefined) {
    configMask |= V1_CFG_HEAP_SIZE;
    configParts.push(u32le(config.heapSize));
  }

  const headerParts: Uint8Array[] = [];
  const payloadParts: Uint8Array[] = [];
  for (const ix of instructions) {
    const pidIdx = idxMap.get(ix.programId);
    if (pidIdx === undefined) throw new Error("missing program index");
    headerParts.push(Uint8Array.of(pidIdx, ix.keys.length), u16le(ix.data.length));
    const acctBytes = new Uint8Array(ix.keys.length);
    for (let i = 0; i < ix.keys.length; i++) {
      const ki = idxMap.get(ix.keys[i].address);
      if (ki === undefined) throw new Error("missing key index");
      acctBytes[i] = ki;
    }
    payloadParts.push(acctBytes, ix.data);
  }

  const messageBytes = concatBytes([
    Uint8Array.of(V1_VERSION_PREFIX, ws.length + rs.length, rs.length, rn.length),
    u32le(configMask),
    decodeBase58(recentBlockhash, 32),
    Uint8Array.of(instructions.length, staticAddresses.length),
    ...staticAddresses.map((a) => decodeBase58(a, 32)),
    ...configParts,
    ...headerParts,
    ...payloadParts,
  ]);

  const sigBytes = new Uint8Array((ws.length + rs.length) * 64);
  const wireBytes = concatBytes([messageBytes, sigBytes]);

  return {
    version: 1,
    feePayer,
    signerPubkeys: [...ws, ...rs],
    staticAddresses,
    numRequiredSignatures: ws.length + rs.length,
    numReadonlySignedAccounts: rs.length,
    numReadonlyUnsignedAccounts: rn.length,
    configMask,
    messageBytes,
    wireBytes,
    wireBase64: encodeBase64(wireBytes),
    txBytesLength: wireBytes.length,
    accountCount: staticAddresses.length,
    exceedsV1Limit: wireBytes.length > V1_MAX_TX_BYTES,
    exceedsAccountLimit: staticAddresses.length > 64,
  };
}
