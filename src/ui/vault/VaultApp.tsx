import { useEffect, useMemo, useState } from "react";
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
    txModeLabel,
    connect,
    disconnect,
    walletError,
    txStatus,
    lastTxResult,
    lastError,
    executeSwapAndLock,
    shareOnXUrl,
  } = useSwapLock("vault");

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
  const configsLive = state.orca12Nq.configsLive;
  const leaderboard = hub.leaderboard;
  const recentLocks = hub.recentLocks;
  const totalLocksCount = hub.totalLocks;

  const myRow = useMemo(() => {
    if (!wallet) return undefined;
    return leaderboard.find((r) => r.wallet === wallet);
  }, [leaderboard, wallet]);

  const myStreak = myRow?.streakDays ?? 0;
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

  const presets = useMemo(() => presetsForSymbol(inToken.symbol), [inToken.symbol]);

  const isZeroLock = inBps === 0 && outBps === 0;
  const rateLabel =
    inBps === outBps
      ? `${fmtBpsPct(inBps)}`
      : `${fmtBpsPct(inBps)} / ${fmtBpsPct(outBps)}`;

  // Live quote derived figures
  const inLockUsd = toNum(quote?.inLock?.usdTotal);
  const outLockUsd = toNum(quote?.outLock?.usdTotal);
  const totalSavedUsd = inLockUsd + outLockUsd;

  const inputPriceUsd =
    state?.prices?.[inMint] ??
    (inToken.symbol === "USDC" || inToken.symbol === "USDT" ? 1 : undefined);
  const parsedAmountNum = Number(amountUi);
  const inputUsdEst =
    inputPriceUsd !== undefined && Number.isFinite(parsedAmountNum) && parsedAmountNum > 0
      ? parsedAmountNum * inputPriceUsd
      : undefined;

  // Instant pre-quote fallback estimate for USD saved so numbers are alive immediately
  const fallbackSavedUsd =
    !quote && inputUsdEst !== undefined && !isZeroLock
      ? inputUsdEst * ((inBps + outBps) / 10_000)
      : 0;
  const displaySavedUsd = quote ? totalSavedUsd : fallbackSavedUsd;

  const netOutDisplay = quote
    ? fmtUnits(quote.netUserOut, outToken.decimals, outToken.decimals <= 5 ? 0 : 4)
    : quoteLoading
      ? "—"
      : "0.00";

  const rentSolStr = useMemo(() => {
    if (!quote?.estimatedRentLamports) return isZeroLock ? "0" : "~0.029";
    const lamports = Number(quote.estimatedRentLamports);
    if (!Number.isFinite(lamports) || lamports <= 0) return "0";
    return (lamports / 1e9).toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
  }, [quote?.estimatedRentLamports, isZeroLock]);

  const inLockAmtLabel = quote
    ? `${fmtUnits(quote.inLock.total, inToken.decimals, inToken.decimals <= 5 ? 0 : 5)} ${inToken.symbol}`
    : fmtBpsPct(inBps);
  const outLockAmtLabel = quote
    ? `${fmtUnits(quote.outLock.total, outToken.decimals, outToken.decimals <= 5 ? 0 : 5)} ${outToken.symbol}`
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

  const busy = txStatus === "building" || txStatus === "signing" || txStatus === "confirming";

  const ctaLabel = (() => {
    if (txStatus === "building") return "Building Tx…";
    if (txStatus === "signing") return "Sign in Wallet…";
    if (txStatus === "confirming") return "Locking Forever…";
    if (isZeroLock) return "SWAP (0% SAVE)";
    return "SAVE & SWAP";
  })();

  const handlePrimaryClick = () => {
    if (busy) return;
    void executeSwapAndLock();
  };

  const shareHref = shareOnXUrl(
    totalLockedUsd > 0
      ? `Saving on every swap with vault.lping.fun — ${fmtUsd(totalLockedUsd)} locked forever on Orca 12Nq vaults (${fmtBpsPct(inBps)} IN / ${fmtBpsPct(outBps)} OUT, 10% 331n rake).`
      : `Just found vault.lping.fun — every swap locks 0.45% IN + 0.45% OUT forever across ${configsLive} live 12Nq Orca vaults via Solana Tx v1 / v0.`,
  );

  const txResultSig = lastTxResult?.signature;

  return (
    <div className="vault-shell">
      <div className="vault-inner">
        {/* ─────────── Minimal Top Bar ─────────── */}
        <header className="vault-topbar">
          <a href="/" className="vault-brand" aria-label="vault.lping.fun home">
            <span className="vault-brand-dot" />
            <span>vault</span>
          </a>

          <nav className="vault-nav-switch" aria-label="Switch variation">
            <a className="vault-nav-pill" href="https://jup.lping.fun">
              JUP
            </a>
            <span className="vault-nav-pill is-active" aria-current="page">
              VAULT
            </span>
            <a className="vault-nav-pill" href="https://arena.lping.fun">
              ARENA
            </a>
            <a className="vault-nav-pill" href="https://wallet.lping.fun">
              WALLET
            </a>
            <a className="vault-nav-pill" href="https://lping.fun">
              LPING
            </a>
          </nav>

          <button
            type="button"
            className={`vault-wallet-btn${wallet ? " is-connected" : ""}`}
            onClick={() => (wallet ? disconnect() : void connect())}
          >
            {wallet ? (
              <>
                <span className="vault-wallet-dot" />
                {shortAddr(wallet)}
              </>
            ) : (
              "Connect"
            )}
          </button>
        </header>

        {/* ─────────── Hero Metric ─────────── */}
        <section className="vault-hero" aria-label="Total locked forever">
          <div className="vault-hero-metric-row">
            <span
              className="vault-hero-amount"
              key={`tot-${totalLockedUsd.toFixed(2)}`}
            >
              {fmtUsd(totalLockedUsd)}
            </span>

            {totalLockedUsd > 0 ? (
              <span className="vault-hero-locked-tag">LOCKED FOREVER</span>
            ) : (
              <>
                <span className="vault-hero-locked-tag">LOCKED</span>
                <span className="vault-hero-vaults-pill" title={`${VERIFIED_12NQ_TIERS.length} verified permissionless tiers`}>
                  <span className="vault-hero-vaults-num">{configsLive}</span>
                  <span>12Nq ORCA VAULTS</span>
                </span>
              </>
            )}
          </div>

          <div className="vault-stat-pills">
            <span className="vault-stat-pill is-streak">
              <span aria-hidden="true">🔥</span>
              <span>Streak</span>
              <span className="mono">{myStreak}d</span>
            </span>
            <span className="vault-stat-pill">
              <span aria-hidden="true">🏦</span>
              <span>331n Vault</span>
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
            aria-label="1-Tap Swap and Save"
          >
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
                      setAmountUi(v);
                    }}
                    placeholder="0.1"
                    aria-label={`Amount in ${inToken.symbol}`}
                  />
                  <span className="vault-amount-sub">
                    {inputUsdEst !== undefined ? `≈ ${fmtUsd(inputUsdEst)}` : inToken.name}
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
                  <span>You get</span>
                </span>
                <span
                  className="vault-output-val"
                  key={`out-${netOutDisplay}-${outToken.symbol}`}
                >
                  {netOutDisplay} {outToken.symbol}
                </span>
              </div>

              <div className="vault-output-right">
                <span
                  className={`vault-save-pill${isZeroLock ? " is-off" : ""}`}
                  key={`save-${quote ? displaySavedUsd.toFixed(4) : "pct"}-${inBps}-${outBps}`}
                >
                  {isZeroLock
                    ? "0% auto-save"
                    : quote || inputUsdEst !== undefined
                      ? `+ ${fmtUsd(displaySavedUsd)} locked forever`
                      : `+ ${rateLabel} locked forever`}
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
                  <span>Savings rate:</span>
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
                      <span>{inBps === 0 ? "0% locked" : "90% you · 10% 331n"}</span>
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
                      <span>{outBps === 0 ? "0% locked" : "90% you · 10% 331n"}</span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* ONE Unmistakable Primary CTA */}
            <button
              type="button"
              className={`vault-cta-btn${isZeroLock ? " is-zero" : ""}`}
              onClick={handlePrimaryClick}
              disabled={busy}
            >
              {ctaLabel}
            </button>

            {/* Tight Truthful Disclosure */}
            <div className="vault-disclosure">
              {isZeroLock ? (
                <div className="vault-disclosure-row">
                  <span>0% lock · 0 lock rent · Standard swap</span>
                  <span className="vault-disc-pill">{txModeLabel}</span>
                </div>
              ) : (
                <>
                  <div className="vault-disclosure-row">
                    <span>90% you · 10% 331n forever · Rent {rentSolStr}{"\u00a0"}SOL</span>
                  </div>
                  <div className="vault-disclosure-row">
                    <span className="vault-disc-pill is-holosol" title="Holosol x402 ridealong (~60 RPC credits pooled)">
                      +0.0001{"\u00a0"}SOL RPC{"\u00a0"}pool
                    </span>
                    <span className="vault-disc-pill">{txModeLabel}</span>
                  </div>
                </>
              )}
            </div>

            {/* Live Errors / Status Feedback */}
            {(quoteError || walletError || lastError) && (
              <div className="vault-status-box is-error" role="alert">
                <span>{lastError || walletError || quoteError}</span>
              </div>
            )}

            {txStatus === "confirmed" && txResultSig && (
              <div className="vault-status-box is-ok" role="status">
                <div className="vault-status-row">
                  <span>
                    Locked forever!
                    {lastTxResult?.holosolClaim?.ok && lastTxResult.holosolClaim.pooled
                      ? " · RPC pool +60 cr"
                      : ""}
                  </span>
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

            {txStatus === "previewed" && lastTxResult && (() => {
              const isV0 =
                lastTxResult.format === "v0" ||
                lastTxResult.txVersion === 0;
              const previewLabel = isV0 ? "Tx v0 (ALT)" : "Tx v1 (0x81)";
              const previewBytes = isV0
                ? (lastTxResult.v0BytesLength ?? lastTxResult.txBytesLength)
                : (lastTxResult.v1BytesLength ?? lastTxResult.txBytesLength);
              const previewMax = isV0 ? 1232 : 4096;
              return (
                <div className="vault-status-box is-preview" role="status">
                  <div className="vault-status-row">
                    <span>
                      {previewLabel} ·{" "}
                      <span className="mono">{previewBytes} / {previewMax} B</span>
                    </span>
                    <span className="mono">
                      {lastTxResult.accountCount} accts
                      {lastTxResult.simulation?.attempted
                        ? lastTxResult.simulation.ok
                          ? ` · Sim OK${
                              lastTxResult.simulation.unitsConsumed
                                ? ` (${Math.round(lastTxResult.simulation.unitsConsumed / 1000)}k CU)`
                                : ""
                            }`
                          : " · Sim err"
                        : ""}
                    </span>
                  </div>
                  {lastTxResult.walletSupportNote && (
                    <span>{lastTxResult.walletSupportNote}</span>
                  )}
                </div>
              );
            })()}
          </section>

          {/* Right / Below: SocialFi Game Board */}
          <div className="vault-board-col">
            {/* Rank Ladder Strip */}
            <section className="vault-card vault-rank-card" aria-label="Savings rank ladder">
              <div className="vault-card-head">
                <h2 className="vault-card-title">Rank Ladder</h2>
                <span className="vault-card-badge">
                  {rankInfo.currentIdx >= 0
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
                  style={{ width: `${Math.max(4, rankInfo.progressPct)}%` }}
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
                  <span>Top Savers</span>
                  <span className="vault-tab-count">{leaderboard.length}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={boardTab === "locks"}
                  className={`vault-tab-btn${boardTab === "locks" ? " is-active" : ""}`}
                  onClick={() => setBoardTab("locks")}
                >
                  <span>Live Locks</span>
                  <span className="vault-tab-count">{totalLocksCount}</span>
                </button>
              </div>

              {boardTab === "savers" ? (
                leaderboard.length === 0 ? (
                  <div className="vault-empty-state">
                    <span className="vault-empty-crown" aria-hidden="true">
                      👑
                    </span>
                    <span className="vault-empty-title">Lock first to claim #1 crown</span>
                    <span className="vault-empty-sub">0 verified savers · real on-chain only</span>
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
                            {fmtUsd(toNum(row.usdLocked))}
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
                  <span className="vault-empty-title">Lock first to claim #1 crown</span>
                  <span className="vault-empty-sub">0 confirmed locks yet · live feed ready</span>
                </div>
              ) : (
                <div className="vault-list">
                  {recentLocks.slice(0, 12).map((lock) => (
                    <div key={lock.sig} className="vault-list-row">
                      <div className="vault-row-left">
                        <span className="vault-rank-num">🔒</span>
                        <div className="vault-row-meta">
                          <span className="vault-row-addr">
                            {shortAddr(lock.wallet)} · {lock.inSymbol}→{lock.outSymbol}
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
                        +{fmtUsd(toNum(lock.usdLocked))} ↗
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
                331n Rake ↗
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
