// Mainnet-only preparation; execution requires separate explicit --execute.
// Fixed protocol payer, pair, exact seed, budget and permanent PDA. A local
// key-derived mint is stable for this exact side/range; retries do not mint a
// different NFT. Before any future send, acquire singleton lock and rerun full
// discovery; preserve any already valid position and never recreate it.
import { readFileSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { createHmac, createHash, createPrivateKey, sign } from 'node:crypto';
import { Keypair, PublicKey } from '@solana/web3.js';
import { FLAGSHIP_WSOL_USDC as F, RAKE_VAULT_PDA, buildInitVaultPosInstruction } from '../src/core/swap-lock-v2.ts';
import { RAKE_RECIPIENT_331N as payer, TOKEN_PROGRAM_ID, ORCA_WHIRLPOOL_PROGRAM_ID, ataAddress, tickArrayPda, positionPda } from '../src/core/codec.ts';
import { VERIFIED_12NQ_TIERS } from '../src/core/tokens.ts';
import { rakeRange } from '../src/core/rake.ts';
import { RENT_POSITION_LAMPORTS, RENT_POS_MINT_ATA_LAMPORTS, RENT_LOCK_CONFIG_LAMPORTS, RENT_DYNAMIC_TA_LAMPORTS } from '../src/core/swap-lock.ts';
import { compileUnsignedTransactionV1 } from '../src/core/txv1.ts';
import { confirmedAccounts, lockState, rpcRequest, fetchJupiterSwapInstructions, jupIxToRaw, QUOTE_ACCOUNT_RPC, DEFAULT_RPC_FALLBACKS, JUP_QUOTE_V1_URL } from '../src/worker/solana.ts';
const execute=process.argv.includes('--execute');
const cap=6_540_000n;
const lockPath=`${process.env.HOME}/Library/Application Support/torosol/protocol-rake-${F.whirlpool}-B.lock`;
let uncertain=false;
if(execute){
  mkdirSync(lockPath,{mode:0o700});
  process.on('exit',()=>{if(!uncertain)rmSync(lockPath,{recursive:true,force:true})});
}
const tier=VERIFIED_12NQ_TIERS.find(t=>t.id==='adaptive-12y-1032');
const rpcUrls=[QUOTE_ACCOUNT_RPC,...DEFAULT_RPC_FALLBACKS];
const readState=()=>lockState({rpcUrls,whirlpool:F.whirlpool,tier,mintA:F.mintA,mintB:F.mintB,inIsA:true,inBps:45,outBps:45,quoteOnly:true});
const s=await readState();
if(!s.wpSnap.exists||s.directOnly||s.wpSnap.tickCurrent===undefined) throw Error('Incomplete owner or pool scan; no preparation');
if(s.rakePositionsReady.out){console.log(JSON.stringify({status:'reuse_existing',existing:s.posDiscovery.rakeOut,slot:s.snapshotSlot}));process.exit(0)}
const range=rakeRange(s.wpSnap.tickCurrent,tier.tickSpacing,false);
const payerKey=Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(process.env.KEYPAIR_PATH||`${process.env.HOME}/hooked.json`,'utf8'))));
if(payerKey.publicKey.toBase58()!==payer)throw Error('Existing historical protocol payer mismatch');
const domain=`lping:shared-rake:v1:${F.whirlpool}:B:${range.tickLower}:${range.tickUpper}`;
const mint=Keypair.fromSeed(createHmac('sha256',payerKey.secretKey.subarray(0,32)).update(domain).digest());
const posMint=mint.publicKey.toBase58(), pos=positionPda(posMint), payerAta=ataAddress(payer,F.mintB,TOKEN_PROGRAM_ID);
const tas=[...new Set([range.startLo,range.startHi])].map(n=>tickArrayPda(F.whirlpool,n));
const accounts=await confirmedAccounts(rpcUrls,[payer,payerAta,pos,...tas],s.snapshotSlot);
const [p,ata,existing,...arrays]=accounts.value;
if(!p||!ata||ata.owner!==TOKEN_PROGRAM_ID)throw Error('Protocol payer or pre-existing USDC ATA unavailable');
if(existing)throw Error('Deterministic position address exists but is not currently eligible; do not duplicate/reopen');
const priorSol=BigInt(p.lamports), priorUSDC=Buffer.from(ata.data[0],'base64').readBigUInt64LE(64);
const rent=RENT_POSITION_LAMPORTS+RENT_POS_MINT_ATA_LAMPORTS+RENT_LOCK_CONFIG_LAMPORTS+BigInt(arrays.filter(a=>!a||a.owner!==ORCA_WHIRLPOOL_PROGRAM_ID).length)*RENT_DYNAMIC_TA_LAMPORTS;
if(rent>6_373_280n)throw Error('Unexpected new tick-array rent; exceeds approved setup budget');
let fundingQuote=null, fundingIxs=[];
const seed=100n, deficit=priorUSDC>=seed?0n:seed-priorUSDC;
if(deficit>0n){
 const q=await fetch(JUP_QUOTE_V1_URL+'?'+new URLSearchParams({inputMint:F.mintA,outputMint:F.mintB,amount:String(deficit),swapMode:'ExactOut',slippageBps:'50',onlyDirectRoutes:'true'}));
 fundingQuote=await q.json();
 if(!q.ok||fundingQuote.error||fundingQuote.swapMode!=='ExactOut'||fundingQuote.inputMint!==F.mintA||fundingQuote.outputMint!==F.mintB||BigInt(fundingQuote.outAmount)!==deficit||BigInt(fundingQuote.otherAmountThreshold)>5000n)throw Error('Exact seed funding quote unavailable or excessive');
 const f=await fetchJupiterSwapInstructions(fundingQuote,payer);
 fundingIxs=[...f.setupInstructions.map(jupIxToRaw),jupIxToRaw(f.swapInstruction),...(f.cleanupInstruction?[jupIxToRaw(f.cleanupInstruction)]:[])];
 if(fundingIxs.some(ix=>ix.keys.some(k=>k.isSigner&&k.address!==payer)))throw Error('Unexpected funding signer');
}
const newer=await readState();
if(newer.directOnly||newer.rakePositionsReady.out||newer.wpSnap.tickCurrent===undefined)throw Error('Shared position became ready or owner scan changed; rerun');
const newRange=rakeRange(newer.wpSnap.tickCurrent,tier.tickSpacing,false);
if(newRange.tickLower!==range.tickLower||newRange.tickUpper!==range.tickUpper)throw Error('Tick range moved; rerun');
const setup=buildInitVaultPosInstruction({user:payer,tier,mintA:F.mintA,mintB:F.mintB,tokenProgramA:s.inTokenProgram,tokenProgramB:s.outTokenProgram,vaultA:s.wpSnap.vaultA,vaultB:s.wpSnap.vaultB,poolExists:true,legIsA:false,seedAmount:seed,...range,posMint,initialSqrtPriceX64:BigInt(s.wpSnap.sqrtPriceX64)});
const {value:{blockhash,lastValidBlockHeight}}=await rpcRequest(DEFAULT_RPC_FALLBACKS,'getLatestBlockhash',[{commitment:'confirmed'}]);
const tx=compileUnsignedTransactionV1(payer,blockhash,[...fundingIxs,setup.instruction],{computeUnitLimit:1_400_000,loadedAccountsDataSizeLimit:67108864});
if(tx.signerPubkeys.length!==2||!tx.signerPubkeys.includes(payer)||!tx.signerPubkeys.includes(posMint))throw Error('Unexpected signer set');
const wire=Buffer.from(tx.wireBase64,'base64');
if(wire[0]!==0x81||!wire.subarray(-128).every(x=>x===0))throw Error('Not unsigned v1');
const v=await rpcRequest(DEFAULT_RPC_FALLBACKS,'simulateTransaction',[tx.wireBase64,{encoding:'base64',commitment:'confirmed',sigVerify:false,replaceRecentBlockhash:false,accounts:{encoding:'base64',addresses:[payer,payerAta,pos,setup.instruction.keys[28].address,setup.instruction.keys[29].address]}}],15000);
const val=v.value;const post=val.accounts?.[0],cost=post?priorSol-BigInt(post.lamports):null;
const posAccount=val.accounts?.[2], nftAccount=val.accounts?.[3], lockAccount=val.accounts?.[4];
const pb=posAccount&&Buffer.from(posAccount.data[0],'base64');
const nb=nftAccount&&Buffer.from(nftAccount.data[0],'base64');
const liquidity=pb&&pb.subarray(72,88).reduceRight((n,b)=>(n<<8n)|BigInt(b),0n);
const frozenProof=Boolean(posAccount?.owner===ORCA_WHIRLPOOL_PROGRAM_ID&&pb?.length>=96&&new PublicKey(pb.subarray(8,40)).toBase58()===F.whirlpool&&new PublicKey(pb.subarray(40,72)).toBase58()===posMint&&liquidity>0n&&nftAccount?.owner==='TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'&&nb?.length>=165&&new PublicKey(nb.subarray(0,32)).toBase58()===posMint&&new PublicKey(nb.subarray(32,64)).toBase58()===RAKE_VAULT_PDA&&nb.readBigUInt64LE(64)===1n&&nb[108]===2&&lockAccount?.owner===ORCA_WHIRLPOOL_PROGRAM_ID);
const report={status:val.err?'simulation_failed':'unsigned_simulation_only',payer,payerAta,priorSol:String(priorSol),priorUSDC:String(priorUSDC),whirlpool:F.whirlpool,sharedOwner:RAKE_VAULT_PDA,range,posMint,pos,idempotenceKey:domain,quote:fundingQuote&&{inAmount:fundingQuote.inAmount,outAmount:fundingQuote.outAmount,maxIn:fundingQuote.otherAmountThreshold,route:fundingQuote.routePlan.map(x=>x.swapInfo.label)},rentEstimate:String(rent),fee:val.fee??null,payerDeltaLamports:cost?.toString()??null,postPayerLamports:post?.lamports??null,simulationSlot:v.context.slot,err:val.err,units:val.unitsConsumed,frozenProof,positionLiquidity:liquidity?.toString()??null,accountRents:[posAccount?.lamports??null,nftAccount?.lamports??null,lockAccount?.lamports??null],wireHash:createHash('sha256').update(wire).digest('hex'),signed:false,broadcast:false,lastValidBlockHeight};
console.log(JSON.stringify(report,null,2));
if(val.err||!frozenProof||cost===null||cost<0n||BigInt(post.lamports)<250_000_000n||cost>cap)throw Error('Exact live simulation failed or exceeded approved all-in cap/floor; no sign/send');
if(execute){
  const latest=await readState();
  if(latest.directOnly||latest.rakePositionsReady.out||latest.wpSnap.tickCurrent===undefined)throw Error('Protocol position already available or scan unverified; stop');
  const finalRange=rakeRange(latest.wpSnap.tickCurrent,tier.tickSpacing,false);
  if(finalRange.tickLower!==range.tickLower||finalRange.tickUpper!==range.tickUpper)throw Error('Final tick changed; stop');
  const finalAccounts=await confirmedAccounts(rpcUrls,[payer,payerAta,pos],latest.snapshotSlot);
  const [fp,fa,fpos]=finalAccounts.value;
  if(fpos||!fp||!fa||BigInt(fp.lamports)!==priorSol||Buffer.from(fa.data[0],'base64').readBigUInt64LE(64)!==priorUSDC)throw Error('Payer or deterministic position state changed; stop');
  const h=await rpcRequest(DEFAULT_RPC_FALLBACKS,'getBlockHeight',[{commitment:'confirmed'}]);
  if(h>lastValidBlockHeight-10)throw Error('Blockhash near expiry; no signing');
  const message=wire.subarray(0,-128);
  const keyByAddress=new Map([[payer,payerKey],[posMint,mint]]);
  const signatures=tx.signerPubkeys.map(address=>{const kp=keyByAddress.get(address);if(!kp)throw Error('Unexpected signer');const der=Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),Buffer.from(kp.secretKey.subarray(0,32))]);return sign(null,message,createPrivateKey({key:der,format:'der',type:'pkcs8'}))});
  const signed=Buffer.concat([message,...signatures]);
  const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const b58=(b)=>{let n=BigInt('0x'+b.toString('hex')),out='';while(n){out=alphabet[Number(n%58n)]+out;n/=58n;}for(const x of b){if(x)break;out='1'+out;}return out};
  const signature=b58(signatures[0]);
  writeFileSync(`${lockPath}/submitted.json`,JSON.stringify({signature,posMint,pos,lastValidBlockHeight,cap:String(cap),simulatedCost:String(cost),preparedHash:report.wireHash,submittedAt:new Date().toISOString()}),{mode:0o600,flag:'wx'});
  uncertain=true; // never auto-retry if send response is uncertain
  console.log(JSON.stringify({event:'protocol_setup_submission',signature,posMint,cap:String(cap)}));
  const endpoint='https://api.mainnet.solana.com';
  const body=await fetch(endpoint,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'sendTransaction',params:[signed.toString('base64'),{encoding:'base64',skipPreflight:false,preflightCommitment:'confirmed',maxRetries:0}]}),signal:AbortSignal.timeout(15000)}).then(r=>r.json());
  if(body.error||body.result!==signature)throw Error('Submission response not verified; retain lock and inspect signature '+signature+' '+JSON.stringify(body.error??{}));
  for(let i=0;i<25;i++){
    const st=await rpcRequest(DEFAULT_RPC_FALLBACKS,'getSignatureStatuses',[[signature],{searchTransactionHistory:true}]);
    const x=st.value[0];
    if(x?.err)throw Error('Final transaction failed; inspect retained receipt '+signature);
    if(x?.confirmationStatus==='finalized'){
      const after=await readState();
      if(after.directOnly||!after.rakePositionsReady.out||after.posDiscovery.rakeOut?.posMint!==posMint)throw Error('Finalized but shared position reuse not yet verified; retain lock');
      uncertain=false;
      console.log(JSON.stringify({event:'protocol_setup_finalized',signature,slot:x.slot,posMint,sharedPosition:after.posDiscovery.rakeOut,estimatedCostLamports:String(cost),walletFloorLamports:'250000000'}));break;
    }
    await new Promise(r=>setTimeout(r,2000));
  }
  if(uncertain)throw Error('Finalization pending; lock retained; never automatically resubmit');
}

