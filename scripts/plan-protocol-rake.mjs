// Read-only protocol-owned shared rake planner. It never signs or broadcasts.
// Reuses any currently eligible frozen NFT and refuses incomplete discovery.
// The one-time seed must be funded by the historical protocol payer, not a swapper.
import { FLAGSHIP_WSOL_USDC as F, RAKE_VAULT_PDA } from "../src/core/swap-lock-v2.ts";
import { RAKE_RECIPIENT_331N as payer, TOKEN_PROGRAM_ID, ORCA_WHIRLPOOL_PROGRAM_ID, ataAddress, tickArrayPda } from "../src/core/codec.ts";
import { VERIFIED_12NQ_TIERS } from "../src/core/tokens.ts";
import { rakeRange } from "../src/core/rake.ts";
import { RENT_POSITION_LAMPORTS, RENT_POS_MINT_ATA_LAMPORTS, RENT_LOCK_CONFIG_LAMPORTS, RENT_DYNAMIC_TA_LAMPORTS } from "../src/core/swap-lock.ts";
import { confirmedAccounts, lockState, rpcRequest, QUOTE_ACCOUNT_RPC, DEFAULT_RPC_FALLBACKS } from "../src/worker/solana.ts";
const tier = VERIFIED_12NQ_TIERS.find(t => t.id === "adaptive-12y-1032");
const rpcUrls = [QUOTE_ACCOUNT_RPC, ...DEFAULT_RPC_FALLBACKS];
const s = await lockState({rpcUrls, whirlpool:F.whirlpool,tier,mintA:F.mintA,mintB:F.mintB,inIsA:true,inBps:45,outBps:45,quoteOnly:true});
if (!s.wpSnap.exists || s.directOnly || s.wpSnap.tickCurrent === undefined) throw Error("Full shared owner scan unavailable; never provision from an incomplete snapshot");
const payerAta = ataAddress(payer,F.mintB,TOKEN_PROGRAM_ID);
const missing = !s.rakePositionsReady.out;
const range = missing ? rakeRange(s.wpSnap.tickCurrent,tier.tickSpacing,false) : null;
const taAddrs = range ? [...new Set([range.startLo,range.startHi])].map(n=>tickArrayPda(F.whirlpool,n)) : [];
const {context,value:[payerInfo,ata,...arrays]} = await confirmedAccounts(rpcUrls,[payer,payerAta,...taAddrs],s.snapshotSlot);
if (!payerInfo) throw Error("Protocol payer absent");
const raw = ata && Buffer.from(ata.data[0],"base64");
const seed = raw && ata.owner === TOKEN_PROGRAM_ID && raw.length >= 165 ? raw.readBigUInt64LE(64) : 0n;
const missingArrays = arrays.filter(a=>!a||a.owner!==ORCA_WHIRLPOOL_PROGRAM_ID).length;
const rent = range ? RENT_POSITION_LAMPORTS+RENT_POS_MINT_ATA_LAMPORTS+RENT_LOCK_CONFIG_LAMPORTS+BigInt(missingArrays)*RENT_DYNAMIC_TA_LAMPORTS : 0n;
const floor=250_000_000n, fee=10_000n, needs=100n;
const headroom=BigInt(payerInfo.lamports)-floor;
console.log(JSON.stringify({status:!missing?"reuse_existing":seed<needs?"blocked_protocol_seed":headroom<rent+fee?"blocked_protocol_floor":"ready_for_keeper_preflight",slot:context.slot,whirlpool:F.whirlpool,sharedOwner:RAKE_VAULT_PDA,payer,payerAta,payerSolLamports:String(payerInfo.lamports),payerUsdcAtoms:String(seed),seedRequiredAtoms:String(needs),feeFloorLamports:String(floor),rentEstimateLamports:String(rent),feeEstimateLamports:String(fee),missingArrays,range,existing:s.posDiscovery.rakeOut,positionScan:"owner",userSetupRequired:false,signing:false,broadcast:false},null,2));
