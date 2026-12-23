import { useEffect, useMemo, useRef, useState } from "react";
import {
  useSwapLock,
  POPULAR_TOKENS,
  VERIFIED_12NQ_TIERS,
  LP_ZAP_PROGRAM_ID,
  ORCA_FEE_AUTHORITY_12NQ,
  RAKE_RECIPIENT_331N,
  fmtUnits,
  fmtUsd,
  fmtBpsPct,
  shortAddr,
  type TxStatus,
} from "../shared/useSwapLock.ts";
import "./jup.css";

const QUICK_AMOUNTS = ["0.05", "0.1", "0.5", "1"] as const;
const SLIPPAGE_OPTS = [10, 50, 100, 200] as const;

type BoardTab = "locks" | "savers" | "tiers";
type ModalSide = "in" | "out" | null;

function relTime(ts?: number): string {
  if (!ts) return "now";
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h`;
  return `${Math.floor(sec / 86400)}d`;
}

function txPhaseLabel(status: TxStatus): string | null {
  switch (status) {
    case "building":
      return "CHECKING SWAP…";
    case "signing":
      return "WALLET APPROVAL…";
    case "confirming":
      return "CONFIRMING…";
    default:
      return null;
  }
}

export default function JupApp() {
  const {
    state,
    inToken,
    outToken,
    inMint,
    outMint,
    amountUi,
    inBps,
    outBps,
    slippageBps,
    tierId,
    setInMint,
    setOutMint,
    setAmountUi,
    setInBps,
    setOutBps,
    setSlippageBps,
    setTierId,
    flipPair,
    quote,
    quoteLoading,
    quoteError,
    refreshQuote,
    wallet,
    preview,
    txModeLabel,
    connect,
    disconnect,
    walletError,
    txStatus,
    lastTxResult,
    lastError,
    executeSwapAndLock,
    shareOnXUrl,
  } = useSwapLock("jup");

  const [tab, setTab] = useState<BoardTab>("locks");
  const [modalSide, setModalSide] = useState<ModalSide>(null);
  const [tokenQuery, setTokenQuery] = useState("");
  const [slipOpen, setSlipOpen] = useState(false);
  const [flipped, setFlipped] = useState(false);
  const [dismissedReceipt, setDismissedReceipt] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (lastTxResult || lastError || walletError || quoteError) {
      setDismissedReceipt(false);
    }
  }, [lastTxResult, lastError, walletError, quoteError]);

  useEffect(() => {
    if (!modalSide) return;
    setTokenQuery("");
    const timer = window.setTimeout(() => searchRef.current?.focus(), 20);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setModalSide(null);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKey);
    };
  }, [modalSide]);

  const prices = (state?.prices ?? {}) as Record<string, number | undefined>;
  const inPrice = prices[inMint] ?? 0;
  const outPrice = prices[outMint] ?? 0;
  const amtNum = Number.parseFloat(amountUi) || 0;
  const inUsd = amtNum > 0 && inPrice > 0 ? amtNum * inPrice : 0;

  const tiers = state.orca12Nq.tiers.length ? state.orca12Nq.tiers : VERIFIED_12NQ_TIERS;
  const activeTier = useMemo(
    () => tiers.find((t) => t.id === tierId) ?? tiers[0],
    [tiers, tierId]
  );

  const configsLive = state.orca12Nq.configsLive;
  const totalLockedUsd = state.hub.totalLockedUsd;
  const recentLocks = state.hub.recentLocks;
  const leaderboard = state.hub.leaderboard;
  const whirlpoolProgram = state.constants.whirlpoolProgram;
  const shareUrl = useMemo(() => shareOnXUrl(), [shareOnXUrl]);

  const pending = lastTxResult?.signature ? null : lastTxResult;
  const netOut = pending?.breakdown?.netUserOut ?? quote?.netUserOut;
  const minOut = pending?.breakdown?.minOut;
  const outDisplay = typeof netOut === "string"
    ? fmtUnits(netOut, outToken.decimals, outToken.decimals <= 6 ? 4 : 5)
    : "—";

  const outUsd = useMemo(() => {
    if (!netOut || !outPrice) return 0;
    const units = Number(netOut) / 10 ** outToken.decimals;
    return Number.isFinite(units) ? units * outPrice : 0;
  }, [netOut, outPrice, outToken.decimals]);

  const inLock = pending?.breakdown?.inLock ?? quote?.inLock;
  const outLock = pending?.breakdown?.outLock ?? quote?.outLock;
  const inLockUsd = inLock?.usdTotal ?? (inUsd * inBps) / 10_000;
  const outLockUsd = outLock?.usdTotal ?? (outUsd * outBps) / 10_000;
  const totalLockUsdPreview = inLockUsd + outLockUsd;

  const bothZero = inBps === 0 && outBps === 0;
  const v0 = pending ? pending.format === "v0" : txModeLabel.startsWith("v0");
  const size = pending ? `${pending.txBytesLength} B` : !v0 && quote ? `~${quote.estimatedTxBytes} B` : null;
  const rent = pending?.disclosure?.estimatedRentLamports ?? quote?.estimatedRentLamports;
  const rentSol = rent != null ? fmtUnits(String(rent), 9, 9) : bothZero ? "0" : "—";
  const signers = pending?.disclosure?.signerCount;
  const pool = pending?.whirlpool ?? quote?.whirlpool;

  const routeChip = useMemo(() => {
    const labels = pending?.routeLabels ?? quote?.routeLabels;
    if (labels?.length) {
      const top = labels.slice(0, 2).join(" · ");
      return `${top} · 12Nq`;
    }
    return "Jup v1 · Orca 12Nq";
  }, [pending, quote]);

  const filteredTokens = useMemo(() => {
    const q = tokenQuery.trim().toLowerCase();
    if (!q) return POPULAR_TOKENS;
    return POPULAR_TOKENS.filter(
      (t) =>
        t.symbol.toLowerCase().includes(q) ||
        t.name.toLowerCase().includes(q) ||
        t.mint.toLowerCase().includes(q)
    );
  }, [tokenQuery]);

  const busyLabel = txPhaseLabel(txStatus);
  const isBusy = busyLabel !== null;

  const setup = !pending && !bothZero && quote?.setupRequired;
  const missing = [
    quote?.rakePositionsReady?.in === false && inToken.symbol,
    quote?.rakePositionsReady?.out === false && outToken.symbol,
  ].filter(Boolean).join(" + ");
  const ctaLabel = useMemo(() => {
    if (busyLabel) return busyLabel;
    if (setup) return "CHECK LP SETUP";
    if (!wallet || txModeLabel === "Preview") return bothZero ? "PREVIEW SWAP" : "PREVIEW SWAP & LOCK";
    if (bothZero) return "SWAP (0% LOCK)";
    return "SIGN & LOCK";
  }, [busyLabel, bothZero, wallet, txModeLabel, setup]);

  const onCtaClick = async () => {
    if (isBusy) return;
    await executeSwapAndLock();
  };

  const handleFlip = () => {
    setFlipped((f) => !f);
    flipPair();
  };

  const selectToken = (mint: string) => {
    if (modalSide === "in") {
      if (mint === outMint) {
        flipPair();
      } else {
        setInMint(mint);
      }
    } else if (modalSide === "out") {
      if (mint === inMint) {
        flipPair();
      } else {
        setOutMint(mint);
      }
    }
    setModalSide(null);
  };

  const sliderBg = (bps: number) => {
    const pct = Math.max(0, Math.min(100, (bps / 255) * 100));
    if (bps === 0) {
      return `linear-gradient(90deg, #223042 0%, #223042 100%)`;
    }
    return `linear-gradient(90deg, #c7f284 0%, #22d3ee ${pct}%, #223042 ${pct}%, #223042 100%)`;
  };

  const activeError = preview?.error || lastError || walletError;
  const sim = lastTxResult?.simulation;

  return (
    <div className="jup-shell">
      {/* ── Top Nav ── */}
      <header className="jup-nav">
        <div className="jup-nav-inner">
          <a className="jup-brand" href="/">
            <span className="jup-brand-mark" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                <circle cx="12" cy="12" r="8.5" stroke="#c7f284" strokeWidth="2.2" strokeDasharray="34 20" />
                <ellipse cx="12" cy="12" rx="10.5" ry="4.2" transform="rotate(-24 12 12)" stroke="#22d3ee" strokeWidth="1.9" />
                <circle cx="12" cy="12" r="2.6" fill="#c7f284" />
              </svg>
            </span>
            <span>
              lping<span className="jup-brand-sub">.jup</span>
            </span>
          </a>

          <nav className="jup-switcher" aria-label="Variations">
            <a className="jup-switch-pill is-active" href="https://jup.lping.fun">
              JUP
            </a>
            <a className="jup-switch-pill" href="https://vault.lping.fun">
              VAULT
            </a>
            <a className="jup-switch-pill" href="https://arena.lping.fun">
              ARENA
            </a>
            <a className="jup-switch-pill" href="https://wallet.lping.fun">
              WALLET
            </a>
            <a className="jup-switch-pill" href="https://lping.fun">
              LPING
            </a>
          </nav>

          <div className="jup-nav-right">
            {!preview && <span className="jup-live-pill" title="Orca 12Nq live configs">
              <span className="jup-live-dot" />
              <span>Live</span>
              <span className="jup-live-count">· {configsLive}</span>
            </span>}
            {preview ? (
              <span className="jup-live-pill" title={preview.wallet ?? ""}>
                Read only {preview.wallet && shortAddr(preview.wallet)}
              </span>
            ) : wallet ? (
              <button
                type="button"
                className="jup-connect-btn is-connected"
                onClick={() => disconnect()}
                title="Disconnect wallet"
              >
                <span className="jup-wallet-dot" />
                <span>{shortAddr(wallet)}</span>
              </button>
            ) : (
              <button
                type="button"
                className="jup-connect-btn"
                onClick={() => connect()}
              >
                Connect
              </button>
            )}
          </div>
        </div>
      </header>

      {/* ── Main Centered Lander ── */}
      <main className="jup-main">
        <div className="jup-hero-strip">
          <h1 className="jup-hero-title">
            <span>Swap &amp; Lock</span>
          </h1>
          <div className="jup-hero-stats">
            <span className="jup-stat-chip">
              <span>LOCKED</span>
              <strong>{fmtUsd(totalLockedUsd)}</strong>
            </span>
            <span className="jup-stat-chip">
              <strong>{configsLive}</strong>
              <span>12Nq</span>
            </span>
          </div>
        </div>

        {/* ── Jupiter Swap Card ── */}
        <section className="jup-card" aria-label="Swap and Lock Forever">
          <div className="jup-card-top">
            <span className="jup-mode-badge">
              <span className="jup-mode-dot" />
              {bothZero
                ? "Instant · Lock Off"
                : `Auto-Lock ${fmtBpsPct(inBps)} / ${fmtBpsPct(outBps)}`}
            </span>

            <div className="jup-card-tools">
              <button
                type="button"
                className="jup-tool-pill"
                onClick={() => setSlipOpen((o) => !o)}
                aria-expanded={slipOpen}
              >
                <span>Slip {(slippageBps / 100).toFixed(slippageBps % 100 === 0 ? 0 : 1)}%</span>
              </button>

              {slipOpen && (
                <div className="jup-slip-popover" role="menu">
                  {SLIPPAGE_OPTS.map((bps) => (
                    <button
                      key={bps}
                      type="button"
                      className={`jup-slip-opt ${slippageBps === bps ? "is-active" : ""}`}
                      onClick={() => {
                        setSlippageBps(bps);
                        setSlipOpen(false);
                      }}
                    >
                      {(bps / 100).toFixed(bps % 100 === 0 ? 0 : 1)}%
                    </button>
                  ))}
                </div>
              )}

              <button
                type="button"
                className={`jup-icon-btn ${quoteLoading ? "is-spinning" : ""}`}
                onClick={() => refreshQuote()}
                aria-label="Refresh quote"
                title="Refresh quote"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                  <polyline points="21 3 21 9 15 9" />
                </svg>
              </button>
            </div>
          </div>

          <div className="jup-legs">
            {/* Selling Panel */}
            <div className="jup-leg">
              <div className="jup-leg-head">
                <span className="jup-leg-label">Selling</span>
                <div className="jup-quick-amts">
                  {QUICK_AMOUNTS.map((val) => (
                    <button
                      key={val}
                      type="button"
                      className={`jup-amt-pill ${amountUi === val ? "is-active" : ""}`}
                      onClick={() => setAmountUi(val)}
                    >
                      {val}
                    </button>
                  ))}
                </div>
              </div>

              <div className="jup-leg-main">
                <button
                  type="button"
                  className="jup-token-btn"
                  onClick={() => setModalSide("in")}
                >
                  <span
                    className="jup-token-dot"
                    style={{ background: inToken.color }}
                  >
                    {inToken.symbol[0]}
                  </span>
                  <span>{inToken.symbol}</span>
                  {inToken.badge && <span className="jup-t22-tag">{inToken.badge}</span>}
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
                    <polyline points="6 9 12 15 18 9" />
                  </svg>
                </button>

                <input
                  className="jup-amt-input"
                  type="text"
                  inputMode="decimal"
                  value={amountUi}
                  onChange={(e) => {
                    const v = e.target.value.replace(/[^0-9.]/g, "");
                    const parts = v.split(".");
                    setAmountUi(parts.length > 2 ? `${parts[0]}.${parts.slice(1).join("")}` : v);
                  }}
                  placeholder="0.00"
                  aria-label="Selling amount"
                />
              </div>

              <div className="jup-leg-foot">
                <span>{inUsd > 0 ? fmtUsd(inUsd) : "—"}</span>
                <span className={`jup-delta-pill ${inBps === 0 ? "is-off" : ""}`}>
                  {inBps > 0 && inLock
                    ? `LOCK −${fmtUnits(inLock.total, inToken.decimals, 4)} ${inToken.symbol}`
                    : inBps > 0
                      ? `IN LOCK ${fmtBpsPct(inBps)}`
                      : "LOCK OFF"}
                </span>
              </div>
            </div>

            {/* Flip Button */}
            <div className="jup-flip-wrap">
              <button
                type="button"
                className={`jup-flip-btn ${flipped ? "is-flipped" : ""}`}
                onClick={handleFlip}
                aria-label="Flip pair"
                title="Flip tokens"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M7 4v16" />
                  <path d="m3 8 4-4 4 4" />
                  <path d="M17 20V4" />
                  <path d="m13 16 4 4 4-4" />
                </svg>
              </button>
            </div>

            {/* Buying Panel */}
            <div className="jup-leg">
              <div className="jup-leg-head">
                <span className="jup-leg-label">Buying</span>
                <span className="jup-route-chip" title={routeChip}>
                  {routeChip}
                </span>
              </div>

              <div className="jup-leg-main">
                <button
                  type="button"
                  className="jup-token-btn"
                  onClick={() => setModalSide("out")}
                >
                  <span
                    className="jup-token-dot"
                    style={{ background: outToken.color }}
                  >
                    {outToken.symbol[0]}
                  </span>
                  <span>{outToken.symbol}</span>
                  {outToken.badge && <span className="jup-t22-tag">{outToken.badge}</span>}
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
                    <polyline points="6 9 12 15 18 9" />
                  </svg>
                </button>

                <div className={`jup-out-value ${quoteLoading ? "is-loading" : ""}`}>
                  {outDisplay}
                </div>
              </div>

              <div className="jup-leg-foot">
                <span>
                  {outUsd > 0 ? fmtUsd(outUsd) : "—"}
                  {!pending && quote?.priceImpactPct !== undefined && Number(quote.priceImpactPct) > 0.05
                    ? ` · ${Number(quote.priceImpactPct).toFixed(2)}% imp`
                    : ""}
                </span>
                <span className={`jup-delta-pill ${outBps === 0 ? "is-off" : ""}`}>
                  {outBps > 0 && outLock
                    ? `LOCK −${fmtUnits(outLock.total, outToken.decimals, 4)} ${outToken.symbol}`
                    : outBps > 0
                      ? `OUT LOCK ${fmtBpsPct(outBps)}`
                      : "LOCK OFF"}
                </span>
              </div>
            </div>
          </div>

          {/* ── Dual Lock Forever Sliders ── */}
          <div className={`jup-lock-box ${bothZero ? "is-off" : ""}`}>
            <div className="jup-lock-head">
              <span className="jup-lock-title">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke={bothZero ? "#64778e" : "#c7f284"} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="11" width="18" height="11" rx="2" />
                  <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                </svg>
                <span>Lock Forever · Orca 12Nq</span>
              </span>
              <span className={`jup-lock-total-pill ${bothZero ? "is-off" : ""}`}>
                {bothZero ? "LOCK OFF" : totalLockUsdPreview > 0 ? `~${fmtUsd(totalLockUsdPreview)} to lock` : "LP lock"}
              </span>
            </div>

            {/* IN LOCK */}
            <div className="jup-slider-row">
              <div className="jup-slider-top">
                <span className="jup-slider-label">
                  <span>IN LOCK</span>
                  <strong>{inToken.symbol}</strong>
                </span>
                <span className="jup-slider-val-wrap">
                  {inBps === 0 ? (
                    <span className="jup-off-pill">LOCK OFF</span>
                  ) : (
                    <span className="jup-slider-pct">{fmtBpsPct(inBps)}</span>
                  )}
                </span>
              </div>
              <input
                type="range"
                className={`jup-range ${inBps === 0 ? "is-off" : ""}`}
                min={0}
                max={255}
                step={1}
                value={inBps}
                onChange={(e) => setInBps(Number(e.target.value))}
                style={{ background: sliderBg(inBps) }}
                aria-label="IN token lock percentage"
              />
              <div className="jup-slider-sub">
                <span className={`jup-split-badge ${inBps === 0 ? "is-off" : ""}`}>
                  {inBps === 0
                    ? "0 bps · skipped"
                    : inLock
                      ? `90% you (${fmtUnits(inLock.userSave, inToken.decimals, 4)}) · 10% vault (${fmtUnits(inLock.rake331n, inToken.decimals, 5)})`
                      : "90% you · 10% vault"}
                </span>
                <span>{inBps} / 255 bps</span>
              </div>
            </div>

            {/* OUT LOCK */}
            <div className="jup-slider-row">
              <div className="jup-slider-top">
                <span className="jup-slider-label">
                  <span>OUT LOCK</span>
                  <strong>{outToken.symbol}</strong>
                </span>
                <span className="jup-slider-val-wrap">
                  {outBps === 0 ? (
                    <span className="jup-off-pill">LOCK OFF</span>
                  ) : (
                    <span className="jup-slider-pct">{fmtBpsPct(outBps)}</span>
                  )}
                </span>
              </div>
              <input
                type="range"
                className={`jup-range ${outBps === 0 ? "is-off" : ""}`}
                min={0}
                max={255}
                step={1}
                value={outBps}
                onChange={(e) => setOutBps(Number(e.target.value))}
                style={{ background: sliderBg(outBps) }}
                aria-label="OUT token lock percentage"
              />
              <div className="jup-slider-sub">
                <span className={`jup-split-badge ${outBps === 0 ? "is-off" : ""}`}>
                  {outBps === 0
                    ? "0 bps · skipped"
                    : outLock
                      ? `90% you (${fmtUnits(outLock.userSave, outToken.decimals, 4)}) · 10% vault (${fmtUnits(outLock.rake331n, outToken.decimals, 5)})`
                      : "90% you · 10% vault"}
                </span>
                <span>{outBps} / 255 bps</span>
              </div>
            </div>
          </div>

          {/* ── Compact Truthful Pre-Approval Row ── */}
          <div className="jup-disclosure-row" aria-label="Transaction disclosures">
            <span className="jup-disc-item">
              {pending?.isPreviewOnly ? "Preview · v1" : txModeLabel}{size ? ` · ${size}` : ""} / {v0 ? "1232" : "4096"} B
            </span>
            {typeof signers === "number" && (
              <span className="jup-disc-item">
                {preview ? "Preview wallet" : wallet ? "Wallet" : "Sample wallet"}{signers > 1 ? ` + ${signers - 1} mint${signers === 2 ? "" : "s"}` : " only"}
              </span>
            )}
            {pending?.simulation?.fee != null && (
              <span className="jup-disc-item">Fee {fmtUnits(String(pending.simulation.fee), 9, 9)} SOL</span>
            )}
            {typeof minOut === "string" && (
              <span className="jup-disc-item">Min {fmtUnits(minOut, outToken.decimals, outToken.decimals)} {outToken.symbol}</span>
            )}
            <span className="jup-disc-item">Rent ~{rentSol} SOL</span>
            {!bothZero && (
              <>
                <span className="jup-disc-sep">|</span>
                <span
                  className="jup-disc-item is-lime"
                  title="Holosol x402 ridealong (~60 credits pooled into shared RPC)"
                >
                  +0.0001 SOL RPC pool
                </span>
              </>
            )}
            <span className="jup-disc-sep">|</span>
            <span className="jup-disc-item">
              {activeTier.isAdaptive ? `12Nq Adaptive · ts${activeTier.tickSpacing}` : `12Nq · ts${activeTier.tickSpacing}`}
            </span>
            <span className="jup-disc-sep">|</span>
            <span className="jup-disc-item">
              Slip {(slippageBps / 100).toFixed(slippageBps % 100 === 0 ? 0 : 1)}%
            </span>
            {!bothZero && (
              <span className="jup-disc-item is-lime" title={pool}>
                Permanent LP{pool ? ` ${shortAddr(pool)}` : ""}
              </span>
            )}
            {!bothZero && (
              <span className="jup-disc-item">
                10% rake · fees → 331n
              </span>
            )}
            {setup && (
              <>
                <span className="jup-disc-sep">|</span>
                <span className="jup-disc-item is-warn">
                  {quote?.poolExists ? `${missing} LP position needed` : "Pool setup required"}
                </span>
              </>
            )}
          </div>

          {/* ── ONE Primary CTA ── */}
          <button
            type="button"
            className="jup-cta"
            onClick={onCtaClick}
            disabled={isBusy || amtNum <= 0 || inToken.decimals < 0 || outToken.decimals < 0 || Boolean(preview?.error)}
          >
            {isBusy && <span className="jup-cta-spinner" aria-hidden="true" />}
            <span>{ctaLabel}</span>
          </button>

          {/* ── Live Feedback / Receipt ── */}
          {!dismissedReceipt && txStatus !== "building" && (quoteError || activeError || lastTxResult) && (
            <div
              className={`jup-status-card ${
                activeError || sim?.ok === false || (quoteError && !lastTxResult)
                  ? "is-err"
                  : lastTxResult?.signature
                    ? "is-ok"
                    : "is-sim"
              }`}
              role="status"
            >
              <div className="jup-status-row">
                <span>
                  {activeError
                    ? activeError
                    : lastTxResult?.signature
                      ? `Confirmed · ${shortAddr(lastTxResult.signature)}`
                      : lastTxResult
                        ? `${lastTxResult.format === "v0" ? "Tx v0 (ALT)" : "Tx v1 (0x81)"} · ${lastTxResult.txBytesLength} B / ${lastTxResult.format === "v0" ? "1232" : "4096"} B · ${lastTxResult.accountCount} accts${
                            sim?.attempted
                              ? sim.ok
                                ? ` · sim OK${sim.unitsConsumed ? ` (${sim.unitsConsumed.toLocaleString()} CU)` : ""}`
                                : ` · sim err`
                              : ""
                          }${lastTxResult.holosolClaim?.pooled ? " · RPC pooled" : ""}`
                        : quoteError}
                </span>
                <button
                  type="button"
                  onClick={() => setDismissedReceipt(true)}
                  style={{
                    border: 0,
                    background: "transparent",
                    color: "inherit",
                    cursor: "pointer",
                    fontSize: 13,
                    padding: 0,
                  }}
                  aria-label="Dismiss message"
                >
                  ×
                </button>
              </div>
              {lastTxResult && (
                <>
                  {lastTxResult.walletSupportNote && (
                    <div style={{ opacity: 0.88 }}>{lastTxResult.walletSupportNote}</div>
                  )}
                  {sim?.err && <div style={{ color: "#fecdd3" }}>{sim.err}</div>}
                  <div className="jup-status-links">
                    {lastTxResult.signature && (
                      <a
                        className="jup-inline-link"
                        href={lastTxResult.explorerUrl ?? `https://solscan.io/tx/${lastTxResult.signature}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Solscan ↗
                      </a>
                    )}
                    <a
                      className="jup-inline-link"
                      href={`https://solscan.io/account/${lastTxResult.whirlpool}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Pool {shortAddr(lastTxResult.whirlpool)} ↗
                    </a>
                    <a
                      className="jup-inline-link"
                      href={shareUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Share on X ↗
                    </a>
                  </div>
                </>
              )}
            </div>
          )}
        </section>

        {/* ── Below the Fold Tabs ── */}
        <section className="jup-board" aria-label="Activity and tiers">
          <div className="jup-board-bar">
            <div className="jup-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "locks"}
                className={`jup-tab ${tab === "locks" ? "is-active" : ""}`}
                onClick={() => setTab("locks")}
              >
                Recent Locks
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "savers"}
                className={`jup-tab ${tab === "savers" ? "is-active" : ""}`}
                onClick={() => setTab("savers")}
              >
                Top Savers
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "tiers"}
                className={`jup-tab ${tab === "tiers" ? "is-active" : ""}`}
                onClick={() => setTab("tiers")}
              >
                12Nq Tiers
              </button>
            </div>

            <a
              className="jup-share-btn"
              href={shareUrl}
              target="_blank"
              rel="noreferrer"
            >
              <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
              </svg>
              <span>Share</span>
            </a>
          </div>

          <div className="jup-board-body">
            {tab === "locks" &&
              (recentLocks.length === 0 ? (
                <div className="jup-empty">0 confirmed locks yet — be first</div>
              ) : (
                <div className="jup-list">
                  {recentLocks.map((lock) => (
                    <div className="jup-row" key={lock.sig}>
                      <div className="jup-row-main">
                        <span className="jup-rank-badge is-top">⇄</span>
                        <div>
                          <div className="jup-row-title">
                            {lock.inSymbol}/{lock.outSymbol}
                          </div>
                          <div className="jup-row-sub">
                            {shortAddr(lock.wallet)} · {relTime(lock.ts)}
                          </div>
                        </div>
                      </div>
                      <div className="jup-row-mid">
                        {fmtBpsPct(lock.inBps)} / {fmtBpsPct(lock.outBps)}
                      </div>
                      <div className="jup-row-end">
                        <span className="jup-lime-text">{fmtUsd(lock.usdLocked)}</span>
                        <a
                          className="jup-inline-link"
                          href={`https://solscan.io/tx/${lock.sig}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          tx ↗
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              ))}

            {tab === "savers" &&
              (leaderboard.length === 0 ? (
                <div className="jup-empty">0 confirmed locks yet — be first</div>
              ) : (
                <div className="jup-list">
                  {leaderboard.map((entry, idx) => (
                    <div className="jup-row" key={entry.wallet}>
                      <div className="jup-row-main">
                        <span className={`jup-rank-badge ${idx < 3 ? "is-top" : ""}`}>
                          #{idx + 1}
                        </span>
                        <div>
                          <div className="jup-row-title">{shortAddr(entry.wallet)}</div>
                          <div className="jup-row-sub">{entry.lockCount} locks</div>
                        </div>
                      </div>
                      <div className="jup-row-mid">
                        {entry.streakDays ? `${entry.streakDays}d streak` : "verified"}
                      </div>
                      <div className="jup-row-end">
                        <span className="jup-lime-text">{fmtUsd(entry.usdLocked)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              ))}

            {tab === "tiers" && (
              <div className="jup-list">
                {tiers.map((tier) => {
                  const isActive = tier.id === activeTier.id;
                  return (
                    <button
                      type="button"
                      key={tier.id}
                      className={`jup-row jup-row-tier ${isActive ? "is-active" : ""}`}
                      onClick={() => setTierId(tier.id)}
                    >
                      <div className="jup-row-main">
                        <span className={`jup-rank-badge ${isActive ? "is-top" : ""}`}>
                          {tier.feeTierIndex}
                        </span>
                        <div>
                          <div className="jup-row-title">{tier.label}</div>
                          <div className="jup-row-sub">
                            cfg {shortAddr(tier.config)} · ts{tier.tickSpacing}
                          </div>
                        </div>
                      </div>
                      <div className="jup-row-mid">
                        {tier.poolCountHint} pools
                      </div>
                      <div className="jup-row-end">
                        {isActive && <span className="jup-active-tag">ACTIVE</span>}
                        <a
                          className="jup-inline-link"
                          href={`https://solscan.io/account/${tier.config}`}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                        >
                          ↗
                        </a>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* ── Proof Links Footer ── */}
        <footer className="jup-footer">
          <a href={`https://solscan.io/account/${LP_ZAP_PROGRAM_ID}`} target="_blank" rel="noreferrer">
            lp-zap {shortAddr(LP_ZAP_PROGRAM_ID)}
          </a>
          <span>·</span>
          <a href={`https://solscan.io/account/${ORCA_FEE_AUTHORITY_12NQ}`} target="_blank" rel="noreferrer">
            12Nq {shortAddr(ORCA_FEE_AUTHORITY_12NQ)}
          </a>
          <span>·</span>
          <a href={`https://solscan.io/account/${RAKE_RECIPIENT_331N}`} target="_blank" rel="noreferrer">
            331n {shortAddr(RAKE_RECIPIENT_331N)}
          </a>
          <span>·</span>
          <a href={`https://solscan.io/account/${whirlpoolProgram}`} target="_blank" rel="noreferrer">
            Whirlpool {shortAddr(whirlpoolProgram)}
          </a>
          <span>·</span>
          <a href="https://wallet.lping.fun" target="_blank" rel="noreferrer">
            wallet.lping.fun
          </a>
          <span>·</span>
          <a href="https://lping.fun" target="_blank" rel="noreferrer">
            lping.fun
          </a>
          <span>·</span>
          <a href="https://holosol.xyz" target="_blank" rel="noreferrer">
            holosol.xyz
          </a>
          <span>·</span>
          <a href="https://torosol.fun" target="_blank" rel="noreferrer">
            torosol.fun
          </a>
        </footer>
      </main>

      {/* ── Token Selector Modal ── */}
      {modalSide && (
        <div
          className="jup-modal-backdrop"
          onClick={() => setModalSide(null)}
          role="dialog"
          aria-modal="true"
          aria-label={`Select ${modalSide === "in" ? "selling" : "buying"} token`}
        >
          <div className="jup-modal" onClick={(e) => e.stopPropagation()}>
            <div className="jup-modal-head">
              <span>Select {modalSide === "in" ? "Selling" : "Buying"} Token</span>
              <button
                type="button"
                className="jup-icon-btn"
                onClick={() => setModalSide(null)}
                aria-label="Close modal"
              >
                ×
              </button>
            </div>
            <input
              ref={searchRef}
              className="jup-modal-search"
              type="text"
              value={tokenQuery}
              onChange={(e) => setTokenQuery(e.target.value)}
              placeholder="Search symbol or mint…"
            />
            <div className="jup-modal-list">
              {filteredTokens.map((t) => {
                const selected = modalSide === "in" ? t.mint === inMint : t.mint === outMint;
                return (
                  <button
                    type="button"
                    key={t.mint}
                    className={`jup-modal-item ${selected ? "is-selected" : ""}`}
                    onClick={() => selectToken(t.mint)}
                  >
                    <div className="jup-modal-item-left">
                      <span
                        className="jup-token-dot"
                        style={{ background: t.color, width: 28, height: 28 }}
                      >
                        {t.symbol[0]}
                      </span>
                      <div>
                        <div className="jup-modal-sym">
                          <span>{t.symbol}</span>
                          {t.badge && <span className="jup-t22-tag">{t.badge}</span>}
                        </div>
                        <div className="jup-modal-name">{t.name}</div>
                      </div>
                    </div>
                    <span className="jup-modal-mint">{shortAddr(t.mint)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
