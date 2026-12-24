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
} from "../shared/useSwapLock.ts";
import { tradeDisplay } from "../shared/tradeDisplay.ts";
import { isHouse } from "../../core/uptake.ts";
import "./arena.css";

const WHIRLPOOL_PROG = "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc";
const QUICK_SIZES = ["0.05", "0.1", "0.5", "1"] as const;
const SLIP_STEPS = [10, 50, 100] as const;

type ArenaTab = "Leaderboard" | "Live Tape" | "Tiers";
type PickerSide = "in" | "out" | null;

function solscanAccount(addr: string): string {
  return `https://solscan.io/account/${addr}`;
}

function solscanTx(sig: string): string {
  return `https://solscan.io/tx/${sig}`;
}

function fmtAge(ts: number): string {
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h`;
  return `${Math.floor(hr / 24)}d`;
}

export default function ArenaApp() {
  const swap = useSwapLock("arena");
  const trade = tradeDisplay(swap);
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
    wallet,
    walletAvailable,
    connecting,
    connect,
    disconnect,
    walletError,
    txStatus,
    lastTxResult,
    lastError,
    shareOnXUrl,
  } = swap;

  const [tab, setTab] = useState<ArenaTab>("Leaderboard");
  const [pickerSide, setPickerSide] = useState<PickerSide>(null);
  const [tokQuery, setTokQuery] = useState("");
  const [flashKey, setFlashKey] = useState(0);
  const prevOutRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    const outVal = quote?.netUserOut;
    if (outVal && prevOutRef.current && outVal !== prevOutRef.current) {
      setFlashKey((k) => k + 1);
    }
    prevOutRef.current = outVal;
  }, [quote?.netUserOut]);

  useEffect(() => {
    if (!pickerSide) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPickerSide(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pickerSide]);

  const activeTier = useMemo(
    () => VERIFIED_12NQ_TIERS.find((t) => t.id === tierId) ?? VERIFIED_12NQ_TIERS[0],
    [tierId],
  );

  const configsLive = state.orca12Nq.configsLive;
  const configsIndexed = state.orca12Nq.configsIndexed;
  const poolsIndexed = state.orca12Nq.poolsIndexed;
  const activePools = state.orca12Nq.activePools;
  const totalLockedUsd = state.hub.totalLockedUsd;
  const totalRakeUsd = state.hub.totalRakeUsd;
  const totalLocks = state.hub.totalLocks;
  const { available, uptake } = state.hub;
  const snapshot = state.orcaSnapshotDate;
  const leaderboard = available ? state.hub.leaderboard.filter(row => !row.house && !isHouse(row.wallet)) : [];
  const recentLocks = available ? state.hub.recentLocks : [];
  const isStale = state.stale;

  const prices = state.prices;
  const inPrice = prices[inMint] ?? null;
  const outPrice = prices[outMint] ?? null;
  const numAmount = Number(amountUi);
  const inUsdEst = Number.isFinite(numAmount) && inPrice !== null ? numAmount * inPrice : null;

  const outUsdDisplay = useMemo(() => {
    if (!quote || outPrice === null || isStale) return null;
    const units = Number(trade.pending?.breakdown?.netUserOut ?? quote.netUserOut) / 10 ** outToken.decimals;
    return Number.isFinite(units) ? units * outPrice : null;
  }, [quote, outPrice, outToken.decimals, trade.pending, isStale]);

  const priceImpact = quote ? Number(quote.priceImpactPct) : NaN;
  const impactHigh = Number.isFinite(priceImpact) && priceImpact >= 1.5;

  const { wireMaxBytes, wireLabel, pending, setupReason, busy } = trade;
  const routeLabel = pending?.routeLabels?.[0] ?? quote?.routeLabels?.[0];
  const wireBytes = trade.wireBytes ?? 0;
  const wireIsExact = !!pending;
  const sim = lastTxResult?.simulation;
  const alert = lastError || walletError || quoteError || setupReason;
  const wirePct = Math.min(100, (wireBytes / wireMaxBytes) * 100);
  const wireOver = wireBytes > wireMaxBytes;

  const filteredTokens = useMemo(() => {
    const q = tokQuery.trim().toLowerCase();
    if (!q) return POPULAR_TOKENS;
    return POPULAR_TOKENS.filter(
      (t) =>
        t.symbol.toLowerCase().includes(q) ||
        t.name.toLowerCase().includes(q) ||
        t.mint.toLowerCase().includes(q),
    );
  }, [tokQuery]);

  const allZero = inBps === 0 && outBps === 0;

  const cycleSlippage = () => {
    const cur = SLIP_STEPS.indexOf(slippageBps as (typeof SLIP_STEPS)[number]);
    setSlippageBps(SLIP_STEPS[(cur + 1) % SLIP_STEPS.length]);
  };

  const inPct = `${((inBps / 255) * 100).toFixed(1)}%`;
  const outPct = `${((outBps / 255) * 100).toFixed(1)}%`;

  return (
    <div className="arena-shell">
      {/* Top Bar */}
      <header className="arena-top">
        <a className="arena-brand" href="/">
          <span className="arena-brand-mark" aria-hidden="true">
            <span className="arena-brand-dot" />
          </span>
          <span>
            LPING <span className="arena-brand-sub">/ Arena</span>
          </span>
        </a>

        <nav className="arena-switch" aria-label="LPing products">
          <a href="https://jup.lping.fun">Exchange</a>
          <a href="https://vault.lping.fun">Vault</a>
          <a href="https://arena.lping.fun" className="active">
            Arena
          </a>
          <a href="https://wallet.lping.fun">Wallet</a>
          <a href="https://lping.fun">Home</a>
        </nav>

        <div className="arena-top-right">
          {!swap.previewWallet && <div className={`arena-live-pill tnum${isStale ? " stale" : ""}`}>
            <span className="arena-live-dot" aria-hidden="true" />
            <span>{isStale ? "Price delay" : "Prices"}</span>
          </div>}
          {swap.previewWallet ? (
            <span className="arena-read-only" title={swap.previewWallet}>Read only · {shortAddr(swap.previewWallet)}</span>
          ) : !wallet && !walletAvailable ? (
            <a className="arena-connect-btn" href="https://wallet.lping.fun">Get wallet</a>
          ) : (
            <button
              type="button"
              disabled={connecting || busy}
              title={wallet ? `Disconnect ${wallet}` : "Connect wallet"}
              className={`arena-connect-btn tnum${wallet ? " connected" : ""}`}
              onClick={() => (wallet ? disconnect() : void connect())}
            >
              {connecting ? "Connecting…" : wallet ? shortAddr(wallet) : "Connect"}
            </button>
          )}
        </div>
      </header>

      <section className="arena-intro" aria-label="Evidence workspace">
        <div><span className="arena-eyebrow">03 / ARENA · PUBLIC EVIDENCE</span><h1>Follow the liquidity.</h1><p>Inspect the actual lock feed, pool coverage, wallet attribution and program proofs before making a trade.</p></div>
        <div className="arena-evidence-key"><span className="arena-eyebrow">EVIDENCE LEGEND</span><div><i /> Recorded on-chain activity</div><div><i /> House vs unattributed wallets</div><div><i /> Unavailable data stays unavailable</div></div>
      </section>
      {/* KPI Strip */}
      <section className="arena-kpis tnum" aria-label="Protocol metrics">
        <div className="arena-kpi">
          <span className="arena-kpi-label">Recorded locks</span>
          <span className="arena-kpi-val accent">{available ? "~" + fmtUsd(totalLockedUsd) : "—"}</span>
          <span className="arena-kpi-sub">
            {!available ? "Feed unavailable" : uptake ? `${totalLocks} total · ${uptake.houseLocks} house` : `${totalLocks} total · all wallets`}
          </span>
        </div>
        <div className="arena-kpi">
          <span className="arena-kpi-label">Unattributed wallets</span>
          <span className="arena-kpi-val">{available ? uptake?.otherWallets ?? "—" : "—"}</span>
          <span className="arena-kpi-sub">{available && uptake ? `${uptake.otherLocks} other locks` : "No breakdown"}</span>
        </div>
        <div className="arena-kpi">
          <span className="arena-kpi-label">12Nq · {snapshot ?? "snapshot"}</span>
          <span className="arena-kpi-val">{snapshot ? `${configsLive} / ${configsIndexed}` : "—"}</span>
          <span className="arena-kpi-sub">{snapshot ? `${activePools} active · ${poolsIndexed} pools` : "Configs indexed"}</span>
        </div>
        <div className="arena-kpi">
          <span className="arena-kpi-label">Protocol rake</span>
          <span className="arena-kpi-val">10% of locks</span>
          <span className="arena-kpi-sub">{available ? `${fmtUsd(totalRakeUsd)} recorded` : "Feed unavailable"}</span>
        </div>
      </section>

      {/* 2-Column Terminal Layout */}
      <main className="arena-grid">
        {/* Left — Swap & Lock */}
        <section className="arena-card" aria-label="Swap and Lock">
          <div className="arena-card-head">
            <span className="arena-card-title">Inspect &amp; execute a swap</span>
            <span className="arena-route-pill tnum">
              {quoteLoading ? "Quoting…" : routeLabel ? `Jupiter · ${routeLabel}` : "Jupiter"}
            </span>
          </div>

          <div className="arena-engine-body">
            {/* Stacked Sell / Buy Wells */}
            <div className="arena-wells">
              <div className="arena-well">
                <div className="arena-well-top">
                  <span className="arena-well-label">Sell</span>
                  <div className="arena-presets" role="group" aria-label="Quick sizes">
                    {(inToken.decimals === 0 ? ["1", "2", "5", "10"] : QUICK_SIZES).map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        className={`arena-preset-btn tnum${amountUi === sz ? " active" : ""}`}
                        onClick={() => setAmountUi(sz)}
                      >
                        {sz}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="arena-well-main">
                  <button
                    type="button"
                    className="arena-tok-btn"
                    onClick={() => {
                      setTokQuery("");
                      setPickerSide("in");
                    }}
                  >
                    <span className="arena-tok-badge" style={{ background: inToken.color }}>
                      {inToken.symbol.slice(0, 1)}
                    </span>
                    <span>{inToken.symbol}</span>
                    {inToken.badge && <span className="arena-tok-t22">{inToken.badge}</span>}
                    <span className="arena-tok-caret">▾</span>
                  </button>
                  <input
                    type="text"
                    inputMode="decimal"
                    className="arena-amt-input tnum"
                    aria-label="Sell amount"
                    value={amountUi}
                    onChange={(e) => {
                      const raw = e.target.value.replace(/[^0-9.]/g, "");
                      const dot = raw.indexOf(".");
                      const v = dot === -1 ? raw : `${raw.slice(0, dot + 1)}${raw.slice(dot + 1).replace(/\./g, "")}`;
                      setAmountUi(v);
                    }}
                    placeholder="0.0"
                  />
                </div>
                <div className="arena-well-foot tnum">
                  <a href={solscanAccount(inMint)} target="_blank" rel="noreferrer" title={inMint}>{inToken.name === inMint ? inToken.symbol : inToken.name} ↗</a>
                  <span>{!isStale && inUsdEst !== null ? fmtUsd(inUsdEst) : "—"}</span>
                </div>
              </div>

              <div className="arena-flip-wrap">
                <button
                  type="button"
                  className="arena-flip-btn"
                  title="Flip pair"
                  aria-label="Flip input and output tokens"
                  onClick={flipPair}
                >
                  ⇅
                </button>
              </div>

              <div className={`arena-well${flashKey > 0 ? " flash-tick" : ""}`} key={flashKey}>
                <div className="arena-well-top">
                  <span className="arena-well-label">Receive</span>
                  <div className="arena-meta-chips tnum">
                    <span className={`arena-chip${allZero ? "" : " accent"}`}>
                      {allZero ? "No lock" : trade.lockUsd == null || isStale ? "LP lock" : `Lock ~${fmtUsd(trade.lockUsd)}`}
                    </span>
                    <span className={`arena-chip${impactHigh ? " danger" : ""}`}>
                      {Number.isFinite(priceImpact) ? `${priceImpact.toFixed(2)}%` : "—"} imp
                    </span>
                  </div>
                </div>
                <div className="arena-well-main">
                  <button
                    type="button"
                    className="arena-tok-btn"
                    onClick={() => {
                      setTokQuery("");
                      setPickerSide("out");
                    }}
                  >
                    <span className="arena-tok-badge" style={{ background: outToken.color }}>
                      {outToken.symbol.slice(0, 1)}
                    </span>
                    <span>{outToken.symbol}</span>
                    {outToken.badge && <span className="arena-tok-t22">{outToken.badge}</span>}
                    <span className="arena-tok-caret">▾</span>
                  </button>
                  <div
                    className={`arena-amt-out tnum${quoteLoading ? " loading" : ""}${quoteError ? " err" : ""}`}
                    title={quote ? `${trade.pending?.breakdown?.netUserOut ?? quote.netUserOut} atomic` : undefined}
                  >
                    {trade.netOut}
                  </div>
                </div>
                <div className="arena-well-foot tnum">
                  <a href={solscanAccount(outMint)} target="_blank" rel="noreferrer" title={outMint}>{outToken.name === outMint ? outToken.symbol : outToken.name} ↗</a>
                  <span>{outUsdDisplay !== null ? fmtUsd(outUsdDisplay) : "—"}</span>
                </div>
              </div>
            </div>

            {/* Dual Lock Sliders */}
            <div className="arena-sliders">
              <div className={`arena-slider-box${inBps === 0 ? " off" : ""}`}>
                <div className="arena-slider-head">
                  <span className="arena-slider-label">IN Lock · {inToken.symbol}</span>
                  <span className="arena-slider-val tnum">{inBps === 0 ? "Off" : fmtBpsPct(inBps)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={255}
                  step={1}
                  value={inBps}
                  aria-label="IN lock percent"
                  className="arena-range"
                  style={{ ["--pct" as string]: inPct, ["--track-fill" as string]: inBps === 0 ? "rgba(255,255,255,0.22)" : "#a3e635" }}
                  onChange={(e) => setInBps(Number(e.target.value))}
                />
                <div className="arena-slider-sub tnum">
                  <span>{inBps ? "90% you" : "Skipped"}{quote && inBps > 0 ? ` · ${fmtUnits(pending?.breakdown?.inLock?.userSave ?? quote.inLock.userSave, inToken.decimals, 4)}` : ""}</span>
                  {inBps > 0 && <span>10% rake</span>}
                </div>
              </div>

              <div className={`arena-slider-box${outBps === 0 ? " off" : ""}`}>
                <div className="arena-slider-head">
                  <span className="arena-slider-label">OUT Lock · {outToken.symbol}</span>
                  <span className="arena-slider-val tnum">{outBps === 0 ? "Off" : fmtBpsPct(outBps)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={255}
                  step={1}
                  value={outBps}
                  aria-label="OUT lock percent"
                  className="arena-range"
                  style={{ ["--pct" as string]: outPct, ["--track-fill" as string]: outBps === 0 ? "rgba(255,255,255,0.22)" : "#a3e635" }}
                  onChange={(e) => setOutBps(Number(e.target.value))}
                />
                <div className="arena-slider-sub tnum">
                  <span>{outBps ? "90% you" : "Skipped"}{quote && outBps > 0 ? ` · ${fmtUnits(pending?.breakdown?.outLock?.userSave ?? quote.outLock.userSave, outToken.decimals, 4)}` : ""}</span>
                  {outBps > 0 && <span>10% rake</span>}
                </div>
              </div>
            </div>

            <details className="arena-tier-picker">
              <summary className="arena-section-head">
                <span>Orca fee tier · {(activeTier.baseFeeBps / 100).toFixed(2)}%</span>
                <span className="mono">{activeTier.config.slice(0, 6)}… · ts{activeTier.tickSpacing} ▾</span>
              </summary>
              <div className="arena-tier-grid" role="group" aria-label="12Nq fee tiers">
                {VERIFIED_12NQ_TIERS.map((tier) => (
                  <button
                    key={tier.id}
                    type="button"
                    className={`arena-tier-pill tnum${tier.id === activeTier.id ? " active" : ""}`}
                    onClick={() => setTierId(tier.id)}
                  >
                    <span className="arena-tier-fee">
                      <span>{(tier.baseFeeBps / 100).toFixed(2)}%</span>
                      <span className="arena-tier-meta">ts{tier.tickSpacing}</span>
                    </span>
                    <span className="arena-tier-meta">
                      {tier.config.slice(0, 5)}… · ~{tier.poolCountHint} pools
                    </span>
                  </button>
                ))}
              </div>
            </details>

            {/* Single Clean Wire-Size Progress Bar */}
            <div className="arena-wire-row">
              <div className="arena-wire-head tnum">
                <span className="arena-wire-label">{wireLabel}</span>
                <span className={`arena-wire-num mono${wireOver ? " over" : ""}`}>
                  {wireBytes > 0 ? `${wireIsExact ? "" : "~"}${wireBytes.toLocaleString("en-US")}` : "—"} / {wireMaxBytes.toLocaleString("en-US")} B
                  {pending?.accountCount ? ` · ${pending.accountCount} accts` : ""}
                </span>
              </div>
              <div
                className="arena-wire-track"
                role="progressbar"
                aria-label="Transaction size in bytes"
                aria-valuenow={Math.min(wireBytes, wireMaxBytes)}
                aria-valuemin={0}
                aria-valuemax={wireMaxBytes}
              >
                <div
                  className={`arena-wire-fill${wireOver ? " over" : ""}`}
                  style={{ width: `${wireBytes > 0 ? Math.max(4, wirePct) : 0}%` }}
                />
              </div>
            </div>

            <div className="arena-disclosure tnum" aria-label="Transaction disclosures">
              <span>{trade.signerLabel}</span>
              <button type="button" className="arena-slip-btn" onClick={cycleSlippage} title="Cycle slippage">
                Slip {slippageBps / 100}%
              </button>
              {trade.minOut && <strong>Min {trade.minOut} {outToken.symbol}</strong>}
              <span>{trade.rentLabel} ~{trade.rentSol} SOL</span>
                {trade.sharedSetupRentSol != null && <span>Protocol setup {trade.sharedSetupRentSol} · not charged to you</span>}
              <span>{trade.feeSol == null ? "Fee at simulation" : `Fee ${trade.feeSol} SOL`}</span>
              {!allZero && (
                <>
                  <strong title={trade.pool}>Permanent LP{trade.pool ? ` ${shortAddr(trade.pool)}` : ""}</strong>
                  <a href={solscanAccount(trade.rakeVault)} target="_blank" rel="noreferrer">10% to {shortAddr(trade.rakeVault)} ↗</a>
                  <span>+{trade.rpcSol} SOL Holosol RPC</span>
                </>
              )}
            </div>

            {alert && (
              <div className="arena-receipt error" role="alert">{alert}</div>
            )}

            {/* Primary CTA */}
            <button
              type="button"
              className={`arena-cta${allZero ? " zero" : ""}`}
              disabled={trade.disabled}
              onClick={trade.onCta}
            >
              <span>{trade.cta}</span>
            </button>

            {/* Execution Receipt */}
            {!busy && lastTxResult && (
              <div
                role="status"
                className={`arena-receipt tnum${sim?.ok === false ? " error" : lastTxResult.signature ? " confirmed" : ""}`}
              >
                <div className="arena-receipt-head">
                  <span>{lastTxResult.signature ? "Last swap confirmed" : sim?.ok === false ? "Preview failed" : "Unsigned preview"}</span>
                  <span className="mono">
                    {lastTxResult.txBytesLength} B · {lastTxResult.accountCount} accts
                  </span>
                </div>
                {lastTxResult.receiptRecorded === false && <div>Feed update failed · Check the signature below.</div>}
                {lastTxResult?.walletSupportNote && <div>{lastTxResult.walletSupportNote}</div>}
                {lastTxResult?.simulation?.attempted && (
                  <div style={{ color: lastTxResult.simulation.ok ? "var(--accent-hi)" : "var(--danger)" }}>
                    Simulation · {lastTxResult.simulation.ok ? "OK" : lastTxResult.simulation.err ?? "Failed"}
                    {lastTxResult.simulation.unitsConsumed !== null
                      ? ` · ${lastTxResult.simulation.unitsConsumed.toLocaleString("en-US")} CU`
                      : ""}
                    {lastTxResult.exceedsV1Limit ? " · exceeds 4,096 B" : ""}
                    {lastTxResult.exceedsAccountLimit ? " · exceeds 64 accts" : ""}
                  </div>
                )}
                {lastTxResult?.signature && (
                  <div>
                    <a
                      className="mono"
                      href={lastTxResult.explorerUrl || solscanTx(lastTxResult.signature)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {shortAddr(lastTxResult.signature, 8)} ↗
                    </a>
                    {lastTxResult.slot ? ` · Slot ${lastTxResult.slot.toLocaleString("en-US")}` : ""}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Right — Compact Auto-Sized Activity & Proof */}
        <aside className="arena-right" aria-label="Activity and proofs">
          <section className="arena-card">
            <div className="arena-card-head">
              <div className="arena-tabs" role="tablist" aria-label="Arena views">
                {(["Leaderboard", "Live Tape", "Tiers"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    role="tab"
                    aria-selected={tab === t}
                    className={`arena-tab${tab === t ? " active" : ""}`}
                    onClick={() => setTab(t)}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>

            <div className="arena-feed-body">
              {tab === "Leaderboard" &&
                (leaderboard.length === 0 ? (
                  <div className="arena-empty">
                    <span className="arena-empty-title">{available ? "No other wallets ranked" : "Leaderboard unavailable"}</span>
                    <span className="arena-empty-sub">House addresses excluded</span>
                  </div>
                ) : (
                  <div className="arena-table-wrap">
                    <table className="arena-table tnum">
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>Wallet</th>
                          <th className="num">Locks</th>
                          <th className="num">Streak</th>
                          <th className="num">Locked</th>
                        </tr>
                      </thead>
                      <tbody>
                        {leaderboard.slice(0, 12).map((row, idx) => (
                          <tr key={row.wallet}>
                            <td>
                              <span className={`arena-rank-num${idx === 0 ? " top" : ""}`}>{idx + 1}</span>
                            </td>
                            <td>
                              <a
                                className="arena-row-link mono"
                                href={solscanAccount(row.wallet)}
                                target="_blank"
                                rel="noreferrer"
                              >
                                {shortAddr(row.wallet)}
                              </a>
                            </td>
                            <td className="num arena-dim">{row.lockCount}</td>
                            <td className="num arena-dim">{row.streakDays}d</td>
                            <td className="num arena-usd-val">~{fmtUsd(row.usdLocked)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}

              {tab === "Live Tape" &&
                (recentLocks.length === 0 ? (
                  <div className="arena-empty">
                    <span className="arena-empty-title">{available ? "No recorded locks" : "Lock feed unavailable"}</span>
                  </div>
                ) : (
                  <div className="arena-table-wrap">
                    <table className="arena-table tnum">
                      <thead>
                        <tr>
                          <th>Age</th>
                          <th>Pair</th>
                          <th className="num">Lock</th>
                          <th className="num">Value</th>
                          <th className="num">Tx</th>
                        </tr>
                      </thead>
                      <tbody>
                        {recentLocks.slice(0, 16).map((r) => (
                          <tr key={r.sig}>
                            <td className="arena-dim">{fmtAge(r.ts)}</td>
                            <td style={{ fontWeight: 500 }}>
                              {r.inSymbol || "—"} → {r.outSymbol || "—"}{(r.house || isHouse(r.wallet)) && " · House"}
                            </td>
                            <td className="num arena-dim">
                              {fmtBpsPct(r.inBps)}/{fmtBpsPct(r.outBps)}
                            </td>
                            <td className="num arena-usd-val">{!r.verifiedDeposits && "~"}{fmtUsd(r.usdLocked)}</td>
                            <td className="num">
                              <a
                                className="arena-row-link mono"
                                href={solscanTx(r.sig)}
                                target="_blank"
                                rel="noreferrer"
                              >
                                {r.sig.slice(0, 4)}↗
                              </a>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}

              {tab === "Tiers" && (
                <div className="arena-table-wrap">
                  <table className="arena-table tnum">
                    <thead>
                      <tr>
                        <th>Config</th>
                        <th className="num">Fee</th>
                        <th className="num">Spacing</th>
                        <th className="num">Pools ~</th>
                        <th className="num" />
                      </tr>
                    </thead>
                    <tbody>
                      {VERIFIED_12NQ_TIERS.map((tier) => {
                        const isSel = tier.id === activeTier.id;
                        return (
                          <tr key={tier.id}>
                            <td>
                              <a
                                className="arena-row-link mono"
                                href={solscanAccount(tier.config)}
                                target="_blank"
                                rel="noreferrer"
                              >
                                {tier.config.slice(0, 6)}…
                              </a>
                            </td>
                            <td className="num">{(tier.baseFeeBps / 100).toFixed(2)}%</td>
                            <td className="num arena-dim">ts{tier.tickSpacing}</td>
                            <td className="num arena-dim">{tier.poolCountHint}</td>
                            <td className="num">
                              <button
                                type="button"
                                className={`arena-tier-select-btn${isSel ? " active" : ""}`}
                                onClick={() => setTierId(tier.id)}
                              >
                                {isSel ? "Active" : "Use"}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>

          {/* Program Proof Card */}
          <section className="arena-card" aria-label="Program proofs">
            <div className="arena-card-head">
              <span className="arena-card-title">Verify program accounts</span>
              <span className="arena-route-pill">Solana Mainnet</span>
            </div>
            <div className="arena-proof-body">
              <div className="arena-proof-row">
                <span className="arena-proof-role">lp-zap Program</span>
                <a className="arena-proof-addr mono" href={solscanAccount(LP_ZAP_PROGRAM_ID)} target="_blank" rel="noreferrer">
                  ETZVHjJs… ↗
                </a>
              </div>
              <div className="arena-proof-row">
                <span className="arena-proof-role">Orca Authority</span>
                <a className="arena-proof-addr mono" href={solscanAccount(ORCA_FEE_AUTHORITY_12NQ)} target="_blank" rel="noreferrer">
                  12Nqk2jy… ↗
                </a>
              </div>
              <div className="arena-proof-row">
                <span className="arena-proof-role">Rake fee recipient</span>
                <a className="arena-proof-addr mono" href={solscanAccount(RAKE_RECIPIENT_331N)} target="_blank" rel="noreferrer">
                  331nEBz4… ↗
                </a>
              </div>
              <div className="arena-proof-row">
                <span className="arena-proof-role">Orca Whirlpools</span>
                <a className="arena-proof-addr mono" href={solscanAccount(WHIRLPOOL_PROG)} target="_blank" rel="noreferrer">
                  whirLbMi… ↗
                </a>
              </div>
              <a className="arena-share-btn" href={shareOnXUrl()} target="_blank" rel="noreferrer">
                Share on X ↗
              </a>
            </div>
          </section>
        </aside>
      </main>

      {/* Subtle Footer */}
      <footer className="arena-footer" aria-label="Ecosystem links">
        <nav className="arena-footer-links" aria-label="Ecosystem apps">
          <a href="https://wallet.lping.fun" target="_blank" rel="noreferrer">
            wallet.lping.fun
          </a>
          <a href="https://lping.fun" target="_blank" rel="noreferrer">
            lping.fun
          </a>
          <a href="https://holosol.xyz" target="_blank" rel="noreferrer">
            holosol.xyz
          </a>
          <a href="https://torosol.fun" target="_blank" rel="noreferrer">
            torosol.fun
          </a>
        </nav>
        <nav className="arena-footer-links mono" aria-label="On-chain proofs">
          <a href={solscanAccount(LP_ZAP_PROGRAM_ID)} target="_blank" rel="noreferrer">
            ETZVHjJs
          </a>
          <a href={solscanAccount(ORCA_FEE_AUTHORITY_12NQ)} target="_blank" rel="noreferrer">
            12Nq
          </a>
          <a href={solscanAccount(RAKE_RECIPIENT_331N)} target="_blank" rel="noreferrer">
            331n
          </a>
          <a href={solscanAccount(WHIRLPOOL_PROG)} target="_blank" rel="noreferrer">
            whirLbMi
          </a>
        </nav>
      </footer>

      {/* Token Picker Modal */}
      {pickerSide && (
        <div className="arena-modal-backdrop" onClick={() => setPickerSide(null)}>
          <div className="arena-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Select token">
            <div className="arena-modal-head">
              <span>Select token</span>
              <button type="button" className="arena-modal-close" onClick={() => setPickerSide(null)}>
                Esc
              </button>
            </div>
            <input
              type="text"
              className="arena-modal-search"
              placeholder="Search symbol or mint address"
              value={tokQuery}
              onChange={(e) => setTokQuery(e.target.value)}
              autoFocus
            />
            <div className="arena-modal-list">
              {filteredTokens.map((tok) => {
                const selected = pickerSide === "in" ? tok.mint === inMint : tok.mint === outMint;
                return (
                  <button
                    key={tok.mint}
                    type="button"
                    className={`arena-modal-item${selected ? " selected" : ""}`}
                    onClick={() => {
                      if (pickerSide === "in") setInMint(tok.mint);
                      else setOutMint(tok.mint);
                      setPickerSide(null);
                    }}
                  >
                    <div className="arena-modal-left">
                      <span className="arena-tok-badge" style={{ background: tok.color }}>
                        {tok.symbol.slice(0, 1)}
                      </span>
                      <div>
                        <div className="arena-modal-sym">
                          <span>{tok.symbol}</span>
                          {tok.badge && <span className="arena-tok-t22">{tok.badge}</span>}
                        </div>
                        <div className="arena-modal-name">{tok.name}</div>
                      </div>
                    </div>
                    <span className="arena-modal-name mono">{shortAddr(tok.mint)}</span>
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
