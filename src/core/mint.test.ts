import test from "node:test";
import assert from "node:assert/strict";
import { readMint, validateLockMints } from "./mint.ts";
import { POPULAR_TOKENS } from "./tokens.ts";
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, RAKE_RECIPIENT_331N } from "./codec.ts";
import { classifyReceipts } from "./uptake.ts";

const account = (decimals: number, extended = false) => {
  const data = Buffer.alloc(extended ? 168 : 82);
  data[44] = decimals;
  data[45] = 1;
  if (extended) data[165] = 1;
  return { owner: extended ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID, data: data.toString("base64") };
};

test("unknown mint uses only confirmed precision and exact address", () => {
  const mint = "CafNJDCEJ1cBZzAt6gboYezTmW6RLE4bJr6NrVWopump";
  const token = readMint(mint, account(8, true));
  assert.equal(token.symbol, "CafN…pump");
  assert.equal(token.mint, mint);
  assert.equal(token.decimals, 8);
  assert.equal(token.tokenProgram, "token22");
  assert.throws(() => readMint(mint, null));
  assert.throws(() => readMint(mint, { ...account(9), executable: true }));
  assert.throws(() => readMint(POPULAR_TOKENS[0].mint, account(6)));
  assert.throws(() => readMint(mint, account(19)));
});

test("NFTs and 0-decimal assets cannot be fractionally locked on either leg", () => {
  const [sol] = POPULAR_TOKENS;
  for (const extended of [false, true]) {
    const nft = readMint("fixture", account(0, extended));
    assert.throws(() => validateLockMints(nft, sol, 1, 0), /Zero-decimal/);
    assert.throws(() => validateLockMints(sol, nft, 0, 45), /Zero-decimal/);
    validateLockMints(nft, sol, 0, 45);
    validateLockMints(sol, nft, 45, 0);
  }
});

test("receipts deduplicate, propagate house attribution, and never count people", () => {
  assert.deepEqual(classifyReceipts([
    {wallet: "swig", sig: "one"}, {wallet: "swig", sig: "two", house: true},
    {wallet: RAKE_RECIPIENT_331N, sig: "three"},
    {wallet: "external", sig: "four"}, {wallet: "external", sig: "four"},
  ]), {houseLocks: 3, houseWallets: 2, otherLocks: 1, otherWallets: 1});
});
