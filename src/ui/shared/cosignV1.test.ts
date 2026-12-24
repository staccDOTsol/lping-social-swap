import test from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@solana/web3.js";
import { compileUnsignedTransactionV1 } from "../../core/txv1.ts";
import { completeApprovedCosignV1 } from "./cosignV1.ts";

async function sign(k: Keypair, bytes: Uint8Array) {
  const prefix = Uint8Array.from([0x30,0x2e,0x02,0x01,0x00,0x30,0x05,0x06,0x03,0x2b,0x65,0x70,0x04,0x22,0x04,0x20]);
  const pkcs8 = new Uint8Array(48); pkcs8.set(prefix); pkcs8.set(k.secretKey.subarray(0,32),16);
  const key = await crypto.subtle.importKey("pkcs8",pkcs8,{name:"Ed25519"},false,["sign"]);
  return new Uint8Array(await crypto.subtle.sign("Ed25519",key,bytes as BufferSource));
}
test("co-signers sign final authority-approved bytes without replacing either slot", async () => {
  const payer=Keypair.generate(), authority=Keypair.generate(), mint=Keypair.generate();
  const p=payer.publicKey.toBase58(), a=authority.publicKey.toBase58(), m=mint.publicKey.toBase58();
  const t=compileUnsignedTransactionV1(p,"11111111111111111111111111111111",[{programId:"swigypWHEksbC64pWKwah1WTeh9JXwx8H1rJHLdbQMB",keys:[{address:a,isSigner:true,isWritable:false},{address:m,isSigner:true,isWritable:true}],data:Uint8Array.of(1)}]);
  const wire=t.wireBytes.slice(), end=t.messageBytes.length;
  for (const k of [payer,authority]) wire.set(await sign(k,t.messageBytes),end+t.signerPubkeys.indexOf(k.publicKey.toBase58())*64);
  const out=await completeApprovedCosignV1(wire,new Set([m]),new Map([[m,mint]]),sign);
  assert.deepEqual(out.subarray(0,end),t.messageBytes);
  for(const k of [p,a]) {const i=t.signerPubkeys.indexOf(k);assert.deepEqual(out.subarray(end+i*64,end+(i+1)*64),wire.subarray(end+i*64,end+(i+1)*64));}
  const corrupt=wire.slice();corrupt[8]^=1;
  await assert.rejects(completeApprovedCosignV1(corrupt,new Set([m]),new Map([[m,mint]]),sign));
  await assert.rejects(completeApprovedCosignV1(wire,new Set([m,p]),new Map([[m,mint],[p,payer]]),sign));
  await assert.rejects(completeApprovedCosignV1(wire,new Set([a]),new Map([[a,authority]]),sign));
});
