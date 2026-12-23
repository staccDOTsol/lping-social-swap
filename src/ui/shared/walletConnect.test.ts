import assert from "node:assert/strict";
import test from "node:test";
import { checkWalletReady, waitForWallet } from "./walletConnect.ts";

test("wallet connection never accepts a late approval or masks rejection", async () => {
  let accept!: (address: string) => void;
  const first = new Promise<string>(resolve => { accept = resolve; });
  let connected = "";
  await assert.rejects(waitForWallet(first, 5).then(v => { connected = v; }), /timed out/);
  await assert.rejects(waitForWallet(Promise.reject(new Error("Cancelled"))), /Cancelled/);
  connected = await waitForWallet(Promise.resolve("new"));
  accept("stale");
  await first;
  assert.equal(connected, "new");
});

test("only a timed-out status read is retried, once", async () => {
  let attempts = 0;
  const noReply = new Promise(() => {});
  await checkWalletReady(() => ++attempts === 1 ? noReply : Promise.resolve({}), 5, 10);
  assert.equal(attempts, 2);
  attempts = 0;
  await assert.rejects(checkWalletReady(() => { attempts++; return noReply; }, 5, 5), /Open Savings Wallet/);
  assert.equal(attempts, 2);
  attempts = 0;
  await assert.rejects(checkWalletReady(async () => { attempts++; throw new Error("offline"); }), /reconnect/);
  assert.equal(attempts, 1);
});
