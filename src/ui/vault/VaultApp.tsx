import { useEffect, useMemo, useState } from "react";
import {
  useSwapLock,
  POPULAR_TOKENS,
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
import "./vault.css";

const QUICK_SYMBOLS = ["SOL", "USDC", "JUP", "BONK", "toroSOL"] as const;

const RANK_LADDER = [
  { id: "sprout", name: "Sprout", label: "$1", minUsd: 1 },
  { id: "saver", name: "Saver", label: "$25", minUsd: 25 },
  { id: "stacker", name: "Stacker", label: "$100", minUsd: 100 },
  { id: "vault", name: "Vault", label: "$500", minUsd: 500 },
  { id: "legend", name: "Legend", label: "$2.5k", minUsd: 2500 },
] as const;

const SOLSCAN_TX = "https://solscan.io/tx/";
const SOLSCAN_ADDR = "https://solscan.io/account/";

function presetsForSymbol(symbol: string): { label: string; value: string }[] {
  if (symbol === "BONK") {
    return [
      { label: "100k BONK", value: "100000" },
      { label: "500k BONK", value: "500000" },
      { label: "1M BONK", value: "1000000" },
      { label: "5M BONK", value: "5000000" },
    ];
  }
  if (symbol === "USDC" || symbol === "USDT") {
    return [
      { label: `10 ${symbol}`, value: "10" },
      { label: `25 ${symbol}`, value: "25" },
      { label: `100 ${symbol}`, value: "100" },
      { label: `500 ${symbol}`, value: "500" },
    ];
  }
  if (symbol === "JUP" || symbol === "WIF" || symbol === "RAY" || symbol === "ORCA") {
    return [
      { label: `1 ${symbol}`, value: "1" },
      { label: `5 ${symbol}`, value: "5" },
      { label: `25 ${symbol}`, value: "25" },
      { label: `100 ${symbol}`, value: "100" },
    ];
  }
  return [
    { label: `0.05 ${symbol}`, value: "0.05" },
    { label: `0.1 ${symbol}`, value: "0.1" },
    { label: `0.5 ${symbol}`, value: "0.5" },
    { label: `1 ${symbol}`, value: "1" },
  ];
}

function relativeTime(ts: number): string {
  const ms = ts < 1e12 ? ts * 1000 : ts;
  const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h`;
  return `${Math.floor(sec / 86400)}d`;
}

function toNum(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

export default function VaultApp() {
  const swap = useSwapLock("vault");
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
    setInMint,
    setOutMint,
    setAmountUi,
    setInBps,
    setOutBps,
    flipPair,
    quote,
    quoteLoading,
    quoteError,
    wallet,
    connecting,
    walletAvailable,
    slippageBps,
    connect,
    disconnect,
    walletError,
    txStatus,
    lastTxResult,
    lastError,
    shareOnXUrl,
  } = swap;

  const [ratesOpen, setRatesOpen] = useState(false);
  const [outPickerOpen, setOutPickerOpen] = useState(false);
  const [boardTab, setBoardTab] = useState<"savers" | "locks">("savers");
  const [ogFailed, setOgFailed] = useState(false);
  const [celebrateTick, setCelebrateTick] = useState(0);

  useEffect(() => {
    if (txStatus === "confirmed") {
      setCelebrateTick((t) => t + 1);
    }
  }, [txStatus]);

  // Verified live data from state.hub + state.orca12Nq
  const hub = state.hub;
  const totalLockedUsd = toNum(hub.totalLockedUsd);
  const { available, uptake } = hub;
  const leaderboard = available ? hub.leaderboard.filter(row => !row.house && !isHouse(row.wallet)) : [];
  const recentLocks = available ? hub.recentLocks : [];
  const totalLocksCount = hub.totalLocks;

  const viewedWallet = wallet ?? (swap.previewWallet && swap.previewWallet !== "Invalid" ? swap.previewWallet : null);
  const myRow = viewedWallet && available ? hub.leaderboard.find((r) => r.wallet === viewedWallet) : undefined;
  const myLockedUsd = toNum(myRow?.usdLocked);

  // Rank ladder computation from real verified USD locked
  const rankInfo = useMemo(() => {
    let currentIdx = -1;
    for (let i = 0; i < RANK_LADDER.length; i++) {
      if (myLockedUsd >= RANK_LADDER[i].minUsd) currentIdx = i;
    }
    const nextRank = RANK_LADDER[currentIdx + 1];
    const prevMin = currentIdx >= 0 ? RANK_LADDER[currentIdx].minUsd : 0;
    const progressPct = nextRank
      ? Math.max(0, Math.min(100, ((myLockedUsd - prevMin) / (nextRank.minUsd - prevMin)) * 100))
      : 100;
    return { currentIdx, nextRank, progressPct };
  }, [myLockedUsd]);

  const quickTokens = useMemo(
    () =>
      QUICK_SYMBOLS.map((sym) => POPULAR_TOKENS.find((t) => t.symbol === sym)).filter(
        (t): t is (typeof POPULAR_TOKENS)[number] => Boolean(t),
      ),
    [],
  );

  const presets = useMemo(() => {
    if (inToken.decimals === 0) return ["1", "2", "5", "10"].map(value => ({ label: value, value }));
    const sizes = presetsForSymbol(inToken.symbol);
    if (inToken.name !== inMint) return sizes;
    return sizes.map(({ value }) => ({ label: value, value }));
  }, [inToken, inMint]);

  const isZeroLock = inBps === 0 && outBps === 0;
  const rateLabel =
    inBps === outBps
      ? `${fmtBpsPct(inBps)}`
      : `${fmtBpsPct(inBps)} / ${fmtBpsPct(outBps)}`;

  const inputPriceUsd = state.stale ? undefined : state.prices[inMint];
  const parsedAmountNum = Number(amountUi);
  const inputUsdEst =
    inputPriceUsd !== undefined && Number.isFinite(parsedAmountNum) && parsedAmountNum > 0
      ? parsedAmountNum * inputPriceUsd
      : undefined;

  const inLockAmtLabel = quote
    ? `${fmtUnits(trade.pending?.breakdown?.inLock?.total ?? quote.inLock.total, inToken.decimals, 6)} ${inToken.symbol}`
    : fmtBpsPct(inBps);
  const outLockAmtLabel = quote
    ? `${fmtUnits(trade.pending?.breakdown?.outLock?.total ?? quote.outLock.total, outToken.decimals, 6)} ${outToken.symbol}`
    : fmtBpsPct(outBps);

  const handleSelectInToken = (mint: string) => {
    if (mint === outMint) {
      flipPair();
      return;
    }
    setInMint(mint);
    const nextTok = POPULAR_TOKENS.find((t) => t.mint === mint);
    if (nextTok) {
      setAmountUi(presetsForSymbol(nextTok.symbol)[1].value);
    }
  };

  const handleSelectOutToken = (mint: string) => {
    setOutPickerOpen(false);
    if (mint === inMint) {
      flipPair();
      return;
    }
    setOutMint(mint);
  };

  const alert = lastError || walletError || quoteError || trade.setupReason;
  const shareHref = shareOnXUrl();
  const txResultSig = lastTxResult?.signature;

  return (
    <div className="vault-shell">
      <div className="vault-inner">
        {/* ─────────── Minimal Top Bar ─────────── */}
        <header className="vault-topbar">
          <a href="/" className="vault-brand" aria-label="vault.lping.fun home">
            <span className="vault-brand-dot" />
            <span>lping <small>/ Vault</small></span>
          </a>

          <nav className="vault-nav-switch" aria-label="LPing products">
            <a className="vault-nav-pill" href="https://jup.lping.fun">
              Exchange
            </a>
            <span className="vault-nav-pill is-active" aria-current="page">
              Vault
            </span>
            <a className="vault-nav-pill" href="https://arena.lping.fun">
              Arena
            </a>
            <a className="vault-nav-pill" href="https://wallet.lping.fun">
              Wallet
            </a>
            <a className="vault-nav-pill" href="https://lping.fun">
              Home
            </a>
          </nav>

          {swap.previewWallet ? (
            <span className="vault-read-only" title={swap.previewWallet}>Read only · {shortAddr(swap.previewWallet)}</span>
          ) : !wallet && !walletAvailable ? (
            <a className="vault-wallet-btn" href="https://wallet.lping.fun">Get wallet</a>
          ) : (
            <button
              type="button"
              disabled={connecting || trade.busy}
              title={wallet ? `Disconnect ${wallet}` : "Connect wallet"}
              className={`vault-wallet-btn${wallet ? " is-connected" : ""}`}
              onClick={() => (wallet ? disconnect() : void connect())}
            >
              {wallet ? (
                <>
                  <span className="vault-wallet-dot" />
                  {shortAddr(wallet)}
                </>
              ) : (
                connecting ? "Connecting…" : "Connect"
              )}
            </button>
          )}
        </header>

        {/* ─────────── Hero Metric ─────────── */}
        <section className="vault-intro" aria-label="Savings ledger">
          <div><span className="vault-eyebrow">02 / VAULT</span><h1>Keep a little. Every trade.</h1><p>Your savings ledger, not a promise of returns. Choose a rate and inspect what your wallet has actually recorded.</p></div>
          <div className="vault-personal"><span className="vault-eyebrow">{viewedWallet ? "YOUR RECORDED LOCKS" : "YOUR WALLET"}</span><strong>{myRow ? fmtUsd(myLockedUsd) : "—"}</strong><span>{!viewedWallet ? "Connect a wallet to inspect its recorded activity" : !available ? "Recorded activity unavailable" : !myRow ? "No matching wallet in this recorded feed" : `${shortAddr(viewedWallet)} · recorded value`}</span></div>
        </section>
        <section className="vault-hero" aria-label="Total locked forever">
          <div className="vault-hero-metric-row">
            <span
              className="vault-hero-amount"
              key={`tot-${totalLockedUsd.toFixed(2)}`}
            >
              {available ? "~" + fmtUsd(totalLockedUsd) : "—"}
            </span>
            <span className="vault-hero-locked-tag">{available ? "ALL RECORDED LOCKS" : "FEED UNAVAILABLE"}</span>
            {available && uptake && (
              <span className="vault-hero-vaults-pill">
                {totalLocksCount} total · {uptake.houseLocks} house
              </span>
            )}
          </div>

          <div className="vault-stat-pills">
            {myRow && (
              <span className="vault-stat-pill is-streak">
                <span>Streak</span>
                <span className="mono">{myRow.streakDays}d</span>
              </span>
            )}
            <span className="vault-stat-pill">
              <span>Rake on locks</span>
              <span className="mono">10%</span>
            </span>
            <span className={`vault-stat-pill ${isZeroLock ? "is-rate-off" : "is-rate"}`}>
              <span aria-hidden="true">⚡</span>
              <span className="mono">{rateLabel}</span>
              <span>Auto-Save</span>
            </span>
          </div>
        </section>

        {/* ─────────── Main 2-Col Stage ─────────── */}
        <main className="vault-grid">
          {/* Center 1-Tap Savings Card */}
          <section
            className={`vault-card vault-swap-card${celebrateTick > 0 ? " is-celebrate" : ""}`}
            key={`card-${celebrateTick}`}
            aria-label="Choose an amount and savings rate"
          >
            <div className="vault-plan-header"><span className="vault-eyebrow">SET YOUR SAVINGS RATE</span><h2>Make a new lock</h2><p>Only the selected portion is locked. The remainder stays available in your wallet.</p></div>
            {/* 4 Chunky 1-Tap Preset Chips */}
            <div className="vault-presets" role="group" aria-label="Quick amount presets">
              {presets.map((p) => {
                const selected = amountUi.trim() === p.value;
                return (
                  <button
                    key={p.value}
                    type="button"
                    className={`vault-preset-chip${selected ? " is-selected" : ""}`}
                    onClick={() => setAmountUi(p.value)}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>

            {/* Inline Amount + Token Controls */}
            <div className="vault-amount-well">
              <div className="vault-input-row">
                <div className="vault-amount-input-wrap">
                  <input
                    className="vault-amount-input"
                    type="text"
                    inputMode="decimal"
                    value={amountUi}
                    onChange={(e) => {
                      const v = e.target.value.replace(/[^0-9.]/g, "");
                      if (/^\d*\.?\d*$/.test(v)) setAmountUi(v);
                    }}
                    placeholder="0.1"
                    aria-label={`Amount in ${inToken.symbol}`}
                  />
                  <span className="vault-amount-sub">
                    <a href={SOLSCAN_ADDR + inMint} title={inMint} target="_blank" rel="noreferrer">{inToken.symbol} ↗</a>
                    {inputUsdEst !== undefined ? ` ≈ ${fmtUsd(inputUsdEst)}` : ""}
                  </span>
                </div>

                <div className="vault-pair-controls">
                  <button
                    type="button"
                    className="vault-flip-btn"
                    onClick={flipPair}
                    title="Flip pair"
                    aria-label="Flip input and output tokens"
                  >
                    ⇅
                  </button>
                  <button
                    type="button"
                    className="vault-token-badge-btn"
                    onClick={() => setOutPickerOpen((v) => !v)}
                    aria-expanded={outPickerOpen}
                    title={outMint}
                    aria-label={`Output token ${outToken.symbol}`}
                  >
                    <span
                      className="vault-tok-dot"
                      style={{ background: outToken.color }}
                    >
                      {outToken.symbol[0]}
                    </span>
                    <span>{outToken.symbol}</span>
                  </button>
                </div>
              </div>

              {/* Compact Quick Token Selector Pills */}
              <div className="vault-token-strip" role="group" aria-label="Input token">
                {quickTokens.map((tok) => {
                  const isIn = tok.mint === inMint;
                  const isOut = tok.mint === outMint;
                  return (
                    <button
                      key={tok.mint}
                      type="button"
                      className={`vault-token-pill${isIn ? " is-in" : isOut ? " is-out" : ""}`}
                      onClick={() => handleSelectInToken(tok.mint)}
                    >
                      <span
                        className="vault-mini-dot"
                        style={{ background: tok.color }}
                      />
                      <span>{tok.symbol}</span>
                      {tok.badge && <span className="vault-t22-tag">{tok.badge}</span>}
                    </button>
                  );
                })}
              </div>

              {outPickerOpen && (
                <div className="vault-out-picker" role="group" aria-label="Choose output token">
                  <span className="vault-out-label">Receive token</span>
                  {POPULAR_TOKENS.map((tok) => (
                    <button
                      key={tok.mint}
                      type="button"
                      className={`vault-token-pill${tok.mint === outMint ? " is-out" : ""}`}
                      onClick={() => handleSelectOutToken(tok.mint)}
                    >
                      <span
                        className="vault-mini-dot"
                        style={{ background: tok.color }}
                      />
                      <span>{tok.symbol}</span>
                      {tok.badge && <span className="vault-t22-tag">{tok.badge}</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Live Instant Output Badge */}
            <div
              className={`vault-output-box${isZeroLock ? " is-off" : ""}${
                quoteLoading ? " is-refreshing" : ""
              }`}
            >
              <div className="vault-output-left">
                <span className="vault-output-eyebrow">
                  {quoteLoading && <span className="vault-live-mini-dot" />}
                  <span>Est. receive</span>
                </span>
                <span
                  className="vault-output-val"
                  key={`out-${trade.netOut}-${outToken.symbol}`}
                >
                  {trade.netOut} <a href={SOLSCAN_ADDR + outMint} title={outMint} target="_blank" rel="noreferrer">{outToken.symbol} ↗</a>
                </span>
              </div>

              <div className="vault-output-right">
                <span
                  className={`vault-save-pill${isZeroLock ? " is-off" : ""}`}
                  key={`save-${trade.lockUsd}-${inBps}-${outBps}`}
                >
                  {isZeroLock
                    ? "0% auto-save"
                    : trade.lockUsd !== null && !state.stale
                      ? `LP lock ~${fmtUsd(trade.lockUsd)}`
                      : "Permanent LP lock"}
                </span>
                <span className="vault-save-sub">
                  {isZeroLock
                    ? "Slide rate up to lock"
                    : `${inToken.symbol} ${fmtBpsPct(inBps)} · ${outToken.symbol} ${fmtBpsPct(outBps)}`}
                </span>
              </div>
            </div>

            {/* Compact Savings Rate Toggle + Expandable Sliders */}
            <div className="vault-rate-wrap">
              <button
                type="button"
                className="vault-rate-toggle"
                onClick={() => setRatesOpen((v) => !v)}
                aria-expanded={ratesOpen}
              >
                <span className="vault-rate-toggle-left">
                  <span>Savings rate</span>
                  <span className={`vault-rate-chip${isZeroLock ? " is-off" : ""}`}>
                    {fmtBpsPct(inBps)} / {fmtBpsPct(outBps)}
                  </span>
                </span>
                <span className={`vault-caret${ratesOpen ? " is-open" : ""}`} aria-hidden="true">
                  ▾
                </span>
              </button>

              {ratesOpen && (
                <div className="vault-sliders-panel">
                  <div className="vault-rate-quick-row">
                    {[
                      { label: "0% Off", bps: 0 },
                      { label: "0.45%", bps: 45 },
                      { label: "1.00%", bps: 100 },
                      { label: "2.55%", bps: 255 },
                    ].map((r) => (
                      <button
                        key={r.bps}
                        type="button"
                        className={`vault-rate-quick-btn${
                          inBps === r.bps && outBps === r.bps ? " is-active" : ""
                        }`}
                        onClick={() => {
                          setInBps(r.bps);
                          setOutBps(r.bps);
                        }}
                      >
                        {r.label}
                      </button>
                    ))}
                  </div>

                  {/* IN Slider */}
                  <div className="vault-slider-group">
                    <div className="vault-slider-head">
                      <span className="vault-slider-title">
                        <span>IN</span>
                        <span className="mono">{inToken.symbol}</span>
                      </span>
                      <span className={`vault-slider-val${inBps === 0 ? " is-off" : ""}`}>
                        {inBps === 0 ? "OFF · 0%" : fmtBpsPct(inBps)}
                      </span>
                    </div>
                    <input
                      className="vault-range"
                      type="range"
                      min={0}
                      max={255}
                      step={1}
                      value={inBps}
                      aria-label={`Input lock rate for ${inToken.symbol}`}
                      style={{ ["--pct" as string]: `${(inBps / 255) * 100}%` }}
                      onChange={(e) => setInBps(Number(e.target.value))}
                    />
                    <div className="vault-slider-meta">
                      <span>{inBps === 0 ? "Skipped" : inLockAmtLabel}</span>
                      <span>{inBps === 0 ? "0% locked" : "90% you · 10% rake"}</span>
                    </div>
                  </div>

                  {/* OUT Slider */}
                  <div className="vault-slider-group">
                    <div className="vault-slider-head">
                      <span className="vault-slider-title">
                        <span>OUT</span>
                        <span className="mono">{outToken.symbol}</span>
                      </span>
                      <span className={`vault-slider-val${outBps === 0 ? " is-off" : ""}`}>
                        {outBps === 0 ? "OFF · 0%" : fmtBpsPct(outBps)}
                      </span>
                    </div>
                    <input
                      className="vault-range"
                      type="range"
                      min={0}
                      max={255}
                      step={1}
                      value={outBps}
                      aria-label={`Output lock rate for ${outToken.symbol}`}
                      style={{ ["--pct" as string]: `${(outBps / 255) * 100}%` }}
                      onChange={(e) => setOutBps(Number(e.target.value))}
                    />
                    <div className="vault-slider-meta">
                      <span>{outBps === 0 ? "Skipped" : outLockAmtLabel}</span>
                      <span>{outBps === 0 ? "0% locked" : "90% you · 10% rake"}</span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="vault-disclosure" aria-label="Transaction disclosures">
              <div className="vault-disclosure-row">
                <span className="vault-disc-pill">{trade.wireLabel}</span>
                <span>{trade.signerLabel}</span>
                <span>Slip {slippageBps / 100}%</span>
                {trade.minOut && <strong>Min {trade.minOut} {outToken.symbol}</strong>}
              </div>
              {!isZeroLock && (
                <div className="vault-disclosure-row">
                  <strong title={trade.pool}>Permanent LP{trade.pool ? ` ${shortAddr(trade.pool)}` : ""}</strong>
                  <span>90% you · <a href={SOLSCAN_ADDR + trade.rakeVault} target="_blank" rel="noreferrer">10% to {shortAddr(trade.rakeVault)} ↗</a></span>
                  <span className="vault-disc-pill is-holosol">+{trade.rpcSol} SOL Holosol RPC</span>
                </div>
              )}
              <div className="vault-disclosure-row">
                <span>{trade.rentLabel} ~{trade.rentSol} SOL</span>
                {trade.sharedSetupRentSol != null && <span>Protocol setup {trade.sharedSetupRentSol} · not charged to you</span>}
                <span>{trade.feeSol == null ? "Fee at simulation" : `Fee ${trade.feeSol} SOL`}</span>
              </div>
            </div>

            {alert && (
              <div className="vault-status-box is-error" role="alert">{alert}</div>
            )}

            <button
              type="button"
              className={`vault-cta-btn${isZeroLock ? " is-zero" : ""}`}
              onClick={trade.onCta}
              disabled={trade.disabled}
            >
              {trade.cta}
            </button>

            {txStatus === "confirmed" && txResultSig && (
              <div className="vault-status-box is-ok" role="status">
                <div className="vault-status-row">
                  <span>Last swap confirmed{lastTxResult?.receiptRecorded === false ? " · Feed update failed" : ""}</span>
                  <a
                    className="vault-status-link"
                    href={lastTxResult?.explorerUrl || `${SOLSCAN_TX}${txResultSig}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {shortAddr(txResultSig)} ↗
                  </a>
                </div>
              </div>
            )}

            {txStatus === "previewed" && trade.pending && (
              <div className={`vault-status-box ${trade.pending.simulation?.ok ? "is-preview" : "is-error"}`} role="status">
                <div className="vault-status-row">
                  <span>{trade.pending.simulation?.ok ? "Simulation passed" : "Preview failed"}</span>
                  <span className="mono">{trade.wireBytes} / {trade.wireMaxBytes} B · {trade.pending.accountCount} accounts</span>
                </div>
                {trade.pending.simulation?.err && <span>{trade.pending.simulation.err}</span>}
                {trade.pending.simulation?.unitsConsumed != null && (
                  <span>{trade.pending.simulation.unitsConsumed.toLocaleString("en-US")} CU</span>
                )}
                {trade.pending.walletSupportNote && <span>{trade.pending.walletSupportNote}</span>}
              </div>
            )}
          </section>

          {/* Right / Below: SocialFi Game Board */}
          <div className="vault-board-col">
            {/* Rank Ladder Strip */}
            <section className="vault-card vault-rank-card" aria-label="Savings rank ladder">
              <div className="vault-card-head">
                <h2 className="vault-card-title">Recorded milestones</h2>
                <span className="vault-card-badge">
                  {swap.previewWallet ? "Read only" : !wallet ? "Connect for rank" : !available ? "Rank unavailable" : !myRow ? "Unranked" : rankInfo.currentIdx >= 0
                    ? `${RANK_LADDER[rankInfo.currentIdx].name} · ${fmtUsd(myLockedUsd)}`
                    : rankInfo.nextRank
                      ? `${fmtUsd(myLockedUsd)} → ${rankInfo.nextRank.name}`
                      : "Legend"}
                </span>
              </div>

              <div className="vault-ladder-strip">
                {RANK_LADDER.map((r, idx) => {
                  const isCurrent = idx === rankInfo.currentIdx;
                  const isUnlocked = idx < rankInfo.currentIdx;
                  return (
                    <span
                      key={r.id}
                      className={`vault-rank-pill${
                        isCurrent ? " is-current" : isUnlocked ? " is-unlocked" : ""
                      }`}
                    >
                      <span>{r.name}</span>
                      <span className="mono">{r.label}</span>
                    </span>
                  );
                })}
              </div>

              <div className="vault-progress-track" aria-hidden="true">
                <div
                  className="vault-progress-fill"
                  style={{ width: `${rankInfo.progressPct}%` }}
                />
              </div>
            </section>

            {/* Community Leaderboard & Live Feed */}
            <section className="vault-card vault-feed-card" aria-label="Community leaderboard and feed">
              <div className="vault-tab-bar" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={boardTab === "savers"}
                  className={`vault-tab-btn${boardTab === "savers" ? " is-active" : ""}`}
                  onClick={() => setBoardTab("savers")}
                >
                  <span>Top wallets</span>
                  <span className="vault-tab-count">{available && uptake ? uptake.otherWallets : "—"}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={boardTab === "locks"}
                  className={`vault-tab-btn${boardTab === "locks" ? " is-active" : ""}`}
                  onClick={() => setBoardTab("locks")}
                >
                  <span>All locks</span>
                  <span className="vault-tab-count">{available ? totalLocksCount : "—"}</span>
                </button>
              </div>

              {boardTab === "savers" ? (
                leaderboard.length === 0 ? (
                  <div className="vault-empty-state">
                    <span className="vault-empty-crown" aria-hidden="true">
                      👑
                    </span>
                    <span className="vault-empty-title">{available ? "No other wallets ranked" : "Leaderboard unavailable"}</span>
                    <span className="vault-empty-sub">House addresses excluded</span>
                  </div>
                ) : (
                  <div className="vault-list">
                    {leaderboard.slice(0, 10).map((row, idx) => {
                      const rank = idx + 1;
                      const isMe = Boolean(wallet && row.wallet === wallet);
                      return (
                        <div
                          key={row.wallet}
                          className={`vault-list-row${isMe ? " is-me" : ""}`}
                        >
                          <div className="vault-row-left">
                            <span
                              className={`vault-rank-num${
                                rank === 1
                                  ? " is-1"
                                  : rank === 2
                                    ? " is-2"
                                    : rank === 3
                                      ? " is-3"
                                      : ""
                              }`}
                            >
                              {rank === 1 ? "👑" : `#${rank}`}
                            </span>
                            <div className="vault-row-meta">
                              <span className="vault-row-addr">
                                {shortAddr(row.wallet)}
                                {isMe ? " (you)" : ""}
                              </span>
                              <span className="vault-row-sub">
                                {row.lockCount} locks · 🔥 {row.streakDays}d
                              </span>
                            </div>
                          </div>
                          <span className="vault-row-val">
                            ~{fmtUsd(toNum(row.usdLocked))}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )
              ) : recentLocks.length === 0 ? (
                <div className="vault-empty-state">
                  <span className="vault-empty-crown" aria-hidden="true">
                    👑
                  </span>
                  <span className="vault-empty-title">{available ? "No recorded locks" : "Lock feed unavailable"}</span>
                </div>
              ) : (
                <div className="vault-list">
                  {recentLocks.slice(0, 12).map((lock) => (
                    <div key={lock.sig} className="vault-list-row">
                      <div className="vault-row-left">
                        <span className="vault-rank-num">🔒</span>
                        <div className="vault-row-meta">
                          <span className="vault-row-addr">
                            {shortAddr(lock.wallet)}{(lock.house || isHouse(lock.wallet)) && " · House"} · {lock.inSymbol}→{lock.outSymbol}
                          </span>
                          <span className="vault-row-sub">
                            {fmtBpsPct(lock.inBps)}/{fmtBpsPct(lock.outBps)} ·{" "}
                            {relativeTime(lock.ts)}
                          </span>
                        </div>
                      </div>
                      <a
                        className="vault-row-val"
                        href={`${SOLSCAN_TX}${lock.sig}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {!lock.verifiedDeposits && "~"}{fmtUsd(toNum(lock.usdLocked))} ↗
                      </a>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* 1-Tap Share on X Card */}
            <section className="vault-card vault-share-card" aria-label="Share vault card on X">
              <a
                className="vault-og-thumb"
                href="https://vault.lping.fun/og/vault.svg"
                target="_blank"
                rel="noreferrer"
                aria-label="Open dynamic vault OG card SVG"
              >
                {!ogFailed ? (
                  <img
                    src="/og/vault.svg"
                    alt="vault.lping.fun card preview"
                    loading="lazy"
                    onError={() => setOgFailed(true)}
                  />
                ) : (
                  <span className="vault-og-fallback">vault · OG</span>
                )}
              </a>

              <div className="vault-share-body">
                <span className="vault-share-title">Flex your vault</span>
                <span className="vault-share-sub">vault.lping.fun/og/vault.svg</span>
              </div>

              <a
                className="vault-share-btn"
                href={shareHref}
                target="_blank"
                rel="noreferrer"
              >
                Share on X ↗
              </a>
            </section>

            {/* Compact Verified Contract & Ecosystem Pills */}
            <div className="vault-proof-strip" aria-label="Verified Solana accounts and ecosystem links">
              <a
                className="vault-proof-pill"
                href={`${SOLSCAN_ADDR}${state.constants.lpZapProgram || LP_ZAP_PROGRAM_ID}`}
                target="_blank"
                rel="noreferrer"
              >
                lp-zap {shortAddr(LP_ZAP_PROGRAM_ID, 4)} ↗
              </a>
              <a
                className="vault-proof-pill"
                href={`${SOLSCAN_ADDR}${state.constants.orcaAuthority || ORCA_FEE_AUTHORITY_12NQ}`}
                target="_blank"
                rel="noreferrer"
              >
                12Nq Auth ↗
              </a>
              <a
                className="vault-proof-pill"
                href={`${SOLSCAN_ADDR}${state.constants.rakeRecipient || RAKE_RECIPIENT_331N}`}
                target="_blank"
                rel="noreferrer"
              >
                331n fees ↗
              </a>
              <a
                className="vault-proof-pill"
                href={`${SOLSCAN_ADDR}${state.constants.whirlpoolProgram}`}
                target="_blank"
                rel="noreferrer"
              >
                Orca WP ↗
              </a>
              <a
                className="vault-proof-pill"
                href="https://wallet.lping.fun"
                target="_blank"
                rel="noreferrer"
              >
                wallet.lping.fun ↗
              </a>
              <a
                className="vault-proof-pill"
                href="https://lping.fun"
                target="_blank"
                rel="noreferrer"
              >
                lping.fun ↗
              </a>
              <a
                className="vault-proof-pill"
                href="https://holosol.xyz"
                target="_blank"
                rel="noreferrer"
              >
                holosol.xyz ↗
              </a>
              <a
                className="vault-proof-pill"
                href="https://torosol.fun"
                target="_blank"
                rel="noreferrer"
              >
                torosol.fun ↗
              </a>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
