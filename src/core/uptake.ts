import { RAKE_RECIPIENT_331N } from "./codec.ts";

// Public fee wallets and the founder's Swig account. An unrecognized
// signer is an address, never evidence of a distinct person or new user.
const HOUSE = new Set([
  RAKE_RECIPIENT_331N,
  "12Nqk2jyA3XNe3rPxAaLFixytmohnMrBfCsdwrCfWNm2",
  "85fJJ6t5Kn5RqsypkLU48h7PNSYUzt8HkASkamLXFCSH",
  "B2iZNUnLjHrtDU7ayVcJMvd7AumvWDdR5PZBanjnn98S",
  "5Zfe5WVig7ACbNXvw1occD6QxEvYCkYuxxovGguNNpb8",
]);
export function isHouse(wallet: string) { return HOUSE.has(wallet); }

export function classifyReceipts(receipts: readonly {wallet: string; sig: string; house?: boolean}[]) {
  const seen = new Set<string>(), house = new Set<string>(), other = new Set<string>();
  for (const receipt of receipts) {
    if (receipt.house && receipt.wallet && receipt.sig) house.add(receipt.wallet);
  }
  let houseLocks = 0;
  for (const {wallet, sig, house: internal} of receipts) {
    if (!sig || !wallet || seen.has(sig)) continue;
    seen.add(sig);
    if (internal || house.has(wallet) || isHouse(wallet)) { house.add(wallet); houseLocks++; }
    else other.add(wallet);
  }
  return {houseLocks, houseWallets: house.size, otherLocks: seen.size - houseLocks, otherWallets: other.size};
}
