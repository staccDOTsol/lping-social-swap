import { calcLockSplit } from "../../core/swap-lock.ts";
import { RAKE_VAULT_PDA } from "../../core/swap-lock-v2.ts";
import { V0_MAX_TX_BYTES } from "../../core/txv0.ts";
import { V1_MAX_TX_BYTES } from "../../core/txv1.ts";
import { fmtUnits, parseUiAmount, shortAddr, type SwapLockHook } from "./useSwapLock.ts";

// A build can re-quote the route. Show its amounts, fees and signer count while
// the wallet is open. A completed receipt never describes the next swap.
export function tradeDisplay(swap: SwapLockHook) {
  const { quote, quoteError, quoteLoading, wallet, connecting, txModeLabel, txStatus, lastTxResult,
    inBps, outBps, outToken, executeSwapAndLock, refreshQuote } = swap;
  const pending = lastTxResult?.signature || !lastTxResult
    || lastTxResult.inputMint !== swap.inMint || lastTxResult.outputMint !== swap.outMint
    || lastTxResult.breakdown?.grossIn !== parseUiAmount(swap.amountUi, swap.inToken.decimals).toString()
    || lastTxResult.breakdown?.tier !== swap.tierId ? null : lastTxResult;
  const data = pending?.breakdown;
  const disclosure = pending?.disclosure;
  const lock = !!(inBps || outBps);
  const v0 = pending ? pending.format === "v0" : txModeLabel.startsWith("v0");
  const previewOnly = !!swap.previewWallet || !wallet || txModeLabel === "Preview";
  const wireBytes = pending?.txBytesLength ?? (!v0 ? quote?.estimatedTxBytes : null) ?? null;
  const wireMaxBytes = v0 ? V0_MAX_TX_BYTES : V1_MAX_TX_BYTES;
  const wireLabel = `${previewOnly || pending?.isPreviewOnly ? "Preview · " : ""}${v0 ? "Tx v0" : "Tx v1"}`;
  const pool = pending?.whirlpool ?? quote?.whirlpool;
  const rakeVault = pending?.rakeVault ?? RAKE_VAULT_PDA;
  const rent = disclosure?.estimatedRentLamports ?? quote?.userPositionRentLamports;
  const rentSol = rent != null ? fmtUnits(String(rent), 9, 9) : lock ? "—" : "0";
  const rentLabel = pending || quote?.userPositionsVerified ? "User LP rent" : "User LP rent (up to)";
  const sharedRent = quote?.sharedSetupRentLamports;
  const sharedSetupRentSol = !quote?.setupRequired ? null :
    sharedRent == null ? "unverified" : fmtUnits(String(sharedRent), 9, 9) + " SOL";
  const fee = pending?.simulation?.fee;
  const feeSol = fee == null ? null : fmtUnits(String(fee), 9, 9);
  const rpcSol = lock ? fmtUnits(String(disclosure?.holosolLamports ?? "100000"), 9, 9) : "0";
  const signers = disclosure?.signerCount;
  const walletLabel = swap.previewWallet ? `Read only · ${shortAddr(swap.previewWallet)}` :
    wallet ? shortAddr(wallet) : "Wallet not connected";
  const signerLabel = typeof signers === "number" && signers > 1
    ? `${walletLabel} + ${signers - 1} mint${signers === 2 ? "" : "s"}` : walletLabel;
  const net = data?.netUserOut ?? quote?.netUserOut;
  const netOut = net == null ? "—" : fmtUnits(String(net), outToken.decimals, 6);
  // Jupiter's threshold is gross. lp-zap applies the requested output lock.
  const grossMin = quote && /^\d+$/.test(quote.otherAmountThreshold) ? BigInt(quote.otherAmountThreshold) : null;
  const minimum = data?.minOut ?? (grossMin == null ? null : grossMin - calcLockSplit(grossMin, outBps).total);
  const minOut = minimum == null ? null : fmtUnits(String(minimum), outToken.decimals, outToken.decimals);
  const inUsd = data?.inLock?.usdTotal ?? quote?.inLock.usdTotal;
  const outUsd = data?.outLock?.usdTotal ?? quote?.outLock.usdTotal;
  // The price source can return 0 when a mint has no USD value available.
  const lockUsd = (inBps && !(Number(inUsd) > 0)) || (outBps && !(Number(outUsd) > 0))
    ? null : (inUsd ?? 0) + (outUsd ?? 0);

  const setupReason = quote?.setupRequired ? quote.setupReason || "LP setup required" : null;
  // An unresolved mint uses zero precision provisionally. Keep retry available
  // when the mint lookup fails so a transient RPC outage can recover.
  const checkingInput = swap.inToken.name === swap.inMint && !swap.inToken.badge;
  const checkingOutput = outToken.name === swap.outMint && !outToken.badge;
  const invalid = swap.previewWallet === "Invalid" || swap.inMint === "Invalid mint" ||
    swap.outMint === "Invalid mint" || swap.inMint === swap.outMint ||
    (!checkingInput && (parseUiAmount(swap.amountUi, swap.inToken.decimals) <= 0n ||
      (inBps > 0 && !swap.inToken.decimals))) ||
    (!checkingOutput && outBps > 0 && !outToken.decimals);
  const retry = !invalid && !!quoteError;
  const busy = txStatus === "building" || txStatus === "signing" || txStatus === "confirming";
  const needsWallet = !wallet && !swap.previewWallet;
  const disabled = busy || connecting || quoteLoading || invalid || !!setupReason || (!quote && !retry) || (needsWallet && !retry && !swap.walletAvailable);
  const cta = (() => {
    if (txStatus === "building") return "Checking swap…";
    if (txStatus === "signing") return "Wallet approval…";
    if (txStatus === "confirming") return "Confirming…";
    if (connecting) return "Connecting…";
    if (quoteLoading) return "Quoting…";
    if (invalid) return "Check swap settings";
    if (setupReason) return quote?.poolExists === false ? "Protocol pool not initialized" : "Protocol LP unavailable · checking";
    if (quoteError) return "Retry quote";
    if (!quote) return "Check amount & pair";
    if (needsWallet) return "Connect wallet";
    if (previewOnly) return lock ? "Preview swap & lock" : "Preview swap";
    return lock ? "Sign & lock" : "Swap (0% lock)";
  })();
  const onCta = () => {
    if (disabled) return;
    if (retry) refreshQuote();
    else if (needsWallet) void swap.connect();
    else void executeSwapAndLock();
  };
  return { pending, v0, wireBytes, wireMaxBytes, wireLabel, rentSol, rentLabel, sharedSetupRentSol, feeSol, rpcSol, signerLabel,
    pool, rakeVault, minOut, netOut, lockUsd, setupReason, previewOnly, busy, disabled, cta, onCta };
}
