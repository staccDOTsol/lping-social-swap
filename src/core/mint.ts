import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, decodeBase64, shortAddr } from "./codec.ts";
import { findToken, type TokenInfo } from "./tokens.ts";

export type MintAccount = { owner: string; data: [string, string] | string; executable?: boolean };

// Canonical SPL Mint layout, followed for extended Token-2022 mints by
// padding up to the token account size, AccountType::Mint and TLV data.
export function readMint(address: string, account: MintAccount | null): TokenInfo {
  const t22 = account?.owner === TOKEN_2022_PROGRAM_ID;
  if (!account || account.executable || (!t22 && account.owner !== TOKEN_PROGRAM_ID)) {
    throw new Error("Address is not an SPL or Token-2022 mint.");
  }
  const data = decodeBase64(Array.isArray(account.data) ? account.data[0] : account.data);
  const extended = t22 && data.length > 165 && data.length !== 355 && data[165] === 1 &&
    data.subarray(82, 165).every(b => b === 0);
  if ((data.length !== 82 && !extended) || data[45] !== 1 ||
      new DataView(data.buffer, data.byteOffset).getUint32(0, true) > 1 ||
      new DataView(data.buffer, data.byteOffset).getUint32(46, true) > 1) {
    throw new Error("Address is not an initialized token mint.");
  }
  const decimals = data[44];
  if (decimals > 18) throw new Error("Mint precision exceeds 18 decimals.");
  const known = findToken(address);
  const tokenProgram = t22 ? "token22" : "spl";
  if (known && (known.decimals !== decimals || known.tokenProgram !== tokenProgram)) {
    throw new Error("Mint data changed. Check the token before trading.");
  }
  return known ?? { mint: address, decimals, tokenProgram, name: address, symbol: shortAddr(address),
    color: "#7bb2bb", badge: t22 ? "T22" : "SPL" };
}

export function validateLockMints(input: TokenInfo, output: TokenInfo, inBps: number, outBps: number) {
  if ((inBps > 0 && !input.decimals) || (outBps > 0 && !output.decimals)) {
    throw new Error("Zero-decimal token · Set its lock to 0% to keep NFTs and SFTs whole.");
  }
}
