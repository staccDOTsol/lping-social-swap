import { isValidPubkey } from "../../core/swap-lock.ts";

// Optional deep links for an unsigned mainnet simulation. Even an invalid
// preview request must stay disconnected and never become a signing flow.
export function readPreview(query: URLSearchParams) {
  if (!query.has("previewWallet")) return null;
  const wallet = query.get("previewWallet")!.trim();
  const amount = query.get("amount")?.trim() ?? "0.1";
  const bps = (side: string) => {
    const value = query.get(side) ?? "45";
    return /^\d{1,3}$/.test(value) && Number(value) <= 255 ? Number(value) : null;
  };
  const inBps = bps("inBps");
  const outBps = bps("outBps");
  const validKey = wallet.length <= 44 && isValidPubkey(wallet);
  const validAmount = /^\d{1,20}(?:\.\d{1,18})?$/.test(amount);
  return {
    wallet: validKey ? wallet : null,
    amount: validAmount ? amount : "",
    inBps: inBps ?? 45,
    outBps: outBps ?? 45,
    error: !validKey ? "Invalid preview wallet" :
      !validAmount || inBps === null || outBps === null ? "Invalid preview parameters" : null,
  };
}
