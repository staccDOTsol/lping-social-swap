import {
  decodeBase58,
  ORCA_WHIRLPOOL_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  whirlpoolPda,
} from "../core/codec.ts";
import { calcLockSplit, FLAG_IN_IS_A, isValidPubkey } from "../core/swap-lock.ts";
import {
  FLAG_TORO_AXIS, FLAG_USE_SHARED_VAULT, RAKE_VAULT_PDA, SAVER_VAULT_PDA,
} from "../core/swap-lock-v2.ts";
import { VERIFIED_12NQ_TIERS } from "../core/tokens.ts";
import { parseSwapAndLockIxData } from "./solana.ts";

const SWIG = "swigypWHEksbC64pWKwah1WTeh9JXwx8H1rJHLdbQMB";
// lp-zap/src/swap_lock.rs D_INC_LIQ_BY_AMTS_V2, also used by rake_vault.rs.
const INCREASE = [239, 251, 9, 124, 210, 198, 53, 43];

interface ParsedIx {
  programId: string;
  stackHeight?: number | null;
  data?: string;
  accounts?: string[];
  parsed?: {
    type?: string;
    info?: {
      source?: string;
      destination?: string;
      mint?: string;
      authority?: string;
      tokenAmount?: { amount: string; decimals: number };
    };
  };
}

interface TokenBalance {
  accountIndex: number;
  mint: string;
  uiTokenAmount: { amount: string; decimals: number };
}

/** Only jsonParsed getTransaction results are accepted. */
export interface RpcTxResult {
  slot: number;
  blockTime: number | null;
  meta: {
    err: unknown;
    innerInstructions?: Array<{ index: number; instructions: ParsedIx[] }> | null;
    preTokenBalances?: TokenBalance[];
    postTokenBalances?: TokenBalance[];
  } | null;
  transaction: {
    signatures: string[];
    message: {
      accountKeys: Array<{ pubkey: string; signer: boolean }>;
      instructions: ParsedIx[];
    };
  };
}

function requireEvidence(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Error(reason);
}

function locateLock(tx: RpcTxResult, program: string) {
  const outer = tx.transaction.message.instructions;
  const calls: Array<{ ix: ParsedIx; parent?: ParsedIx; children: ParsedIx[] }> = [];
  const groups = tx.meta?.innerInstructions ?? [];
  for (const [i, ix] of outer.entries()) {
    const children = groups.find(g => g.index === i)?.instructions ?? [];
    if (ix.programId === program) calls.push({ ix, children });
    for (const [j, child] of children.entries()) {
      if (child.programId !== program) continue;
      requireEvidence(ix.programId === SWIG && child.stackHeight === 2, "unsupported nested lp-zap call");
      // Do not attribute sibling Swig actions (or their transfers) to this lock.
      const end = children.findIndex((next, k) => k > j && (next.stackHeight ?? 0) <= 2);
      calls.push({ ix: child, parent: ix, children: children.slice(j + 1, end < 0 ? undefined : end) });
    }
  }
  const locks = calls.filter(({ ix }) => ix.data && parseSwapAndLockIxData(ix.data));
  requireEvidence(locks.length === 1, "expected exactly one lp-zap swap_and_lock call");
  return locks[0];
}

export function readLockEvidence(tx: RpcTxResult, sig: string, program: string) {
  requireEvidence(tx.meta?.err === null && tx.transaction?.signatures?.[0] === sig, "failed or mismatched transaction");
  requireEvidence(Number.isSafeInteger(tx.slot) && tx.slot > 0 && tx.blockTime && tx.blockTime > 0, "missing confirmed slot or block time");
  const { ix, parent, children } = locateLock(tx, program);
  const parsedIx = parseSwapAndLockIxData(ix.data!);
  requireEvidence(parsedIx && (parsedIx.inBps || parsedIx.outBps), "0/0 swaps do not create lock receipts");
  const { tag, flags, inBps, outBps, mintAIdx, mintBIdx, whirlpoolIdx } = parsedIx;
  requireEvidence(tag !== 3 || !(flags & FLAG_TORO_AXIS), "three-leg locks require a separate receipt format");
  requireEvidence(mintAIdx !== null && mintBIdx !== null && whirlpoolIdx !== null && ix.accounts, "missing lock accounts");
  const keys = tx.transaction.message.accountKeys;
  const [wallet] = ix.accounts;
  const mintA = ix.accounts[mintAIdx], mintB = ix.accounts[mintBIdx], whirlpool = ix.accounts[whirlpoolIdx];
  requireEvidence(mintA !== mintB && [wallet, mintA, mintB, whirlpool].every(
    addr => isValidPubkey(addr) && keys.some(k => k.pubkey === addr),
  ), "unknown lock accounts");
  // lp-zap requires its first account to sign. For Swig that is the signing PDA,
  // not necessarily the transaction fee payer or any externally owned key.
  requireEvidence(parent ? parent.accounts?.includes(wallet) : keys.some(k => k.pubkey === wallet && k.signer),
    "missing lp-zap signer");
  const [inMint, outMint] = flags & FLAG_IN_IS_A ? [mintA, mintB] : [mintB, mintA];
  const tierId = VERIFIED_12NQ_TIERS.find(t =>
    whirlpoolPda(t.config, mintA, mintB, t.feeTierIndex) === whirlpool,
  )?.id ?? "unknown";

  // Measure actual deposits, not intended bps or whole-transaction balance
  // changes. This works even when a temporary wSOL account has been closed.
  const deposits = new Map<string, { total: bigint; rake331n: bigint; decimals: number; vault: string }>();
  const height = parent ? 3 : 2;
  const userAuthority = tag === 3 && (flags & FLAG_USE_SHARED_VAULT) ? SAVER_VAULT_PDA : wallet;
  let increase: string[] | undefined;
  for (const child of children) {
    if (child.stackHeight === height) {
      increase = undefined;
      if (child.programId !== ORCA_WHIRLPOOL_PROGRAM_ID || child.accounts?.[0] !== whirlpool || !child.data) continue;
      const data = decodeBase58(child.data);
      if (INCREASE.every((b, i) => b === data[i])) increase = child.accounts;
      continue;
    }
    if (!increase || child.stackHeight !== height + 1 || child.parsed?.type !== "transferChecked") continue;
    const info = child.parsed.info;
    if (!info?.tokenAmount || info.tokenAmount.amount === "0") continue;
    const { amount, decimals } = info.tokenAmount;
    const { mint, destination, source, authority } = info;
    requireEvidence(mint === mintA || mint === mintB, "unexpected deposit mint");
    const side = mint === mintA ? 0 : 1;
    requireEvidence(
      (child.programId === TOKEN_PROGRAM_ID || child.programId === TOKEN_2022_PROGRAM_ID) &&
      child.programId === increase[1 + side] && mint === increase[7 + side] &&
      source && source === increase[9 + side] && destination && destination === increase[11 + side] &&
      authority && authority === increase[4], "ambiguous Orca transfer",
    );
    const leg = deposits.get(mint) ?? { total: 0n, rake331n: 0n, decimals, vault: destination };
    requireEvidence(leg.decimals === decimals && leg.vault === destination && Number.isInteger(decimals) &&
      decimals > 0 && decimals <= 255 && /^\d+$/.test(amount), "invalid deposit amount or precision");
    // Tag 1 opens the user's position first, then funds the rake from the same
    // signer. Tag 3 deposits the rake from the persistent protocol vault.
    const rake = tag === 1 ? leg.total > 0n : authority === RAKE_VAULT_PDA;
    requireEvidence(authority === (rake && tag === 3 ? RAKE_VAULT_PDA : userAuthority) &&
      (rake ? leg.total > 0n && leg.rake331n === 0n : leg.total === 0n), "ambiguous position funding");
    if (rake) leg.rake331n = BigInt(amount);
    leg.total += BigInt(amount);
    deposits.set(mint, leg);
  }

  function leg(mint: string, bps: number) {
    const deposit = deposits.get(mint);
    if (!bps && !deposit) return { total: 0n, rake331n: 0n, decimals: 0 };
    requireEvidence(bps && deposit && deposit.total > 0n, "missing or unexpected lock deposit");
    // Reject transfer fees or other activity in this vault if we cannot prove
    // the amount that reached liquidity. Neither is safely attributable here.
    const index = keys.findIndex(k => k.pubkey === deposit.vault);
    const before = tx.meta?.preTokenBalances?.find(b => b.accountIndex === index);
    const after = tx.meta?.postTokenBalances?.find(b => b.accountIndex === index);
    requireEvidence(index >= 0 && after?.mint === mint && (!before || before.mint === mint) &&
      after.uiTokenAmount.decimals === deposit.decimals &&
      BigInt(after.uiTokenAmount.amount) - BigInt(before?.uiTokenAmount.amount ?? "0") === deposit.total,
      "unverified Orca vault credit");
    return deposit;
  }

  const inSplit = leg(inMint, inBps);
  const outSplit = leg(outMint, outBps);
  requireEvidence(inSplit.total <= calcLockSplit(parsedIx.grossIn, inBps).total, "unexpected input lock amount");
  const legsMask = (inSplit.total ? 1 : 0) | (outSplit.total ? 2 : 0) | (inSplit.rake331n || outSplit.rake331n ? 8 : 0);
  return {
    wallet, whirlpool, tierId, inMint, outMint, inSplit, outSplit, parsedIx, legsMask,
    inDec: inSplit.decimals, outDec: outSplit.decimals, slot: tx.slot, ts: tx.blockTime * 1000,
  };
}
