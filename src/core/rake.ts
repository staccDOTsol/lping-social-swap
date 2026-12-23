import { MAX_TICK_INDEX, MIN_TICK_INDEX, tickArrayStartIndex } from "./codec.ts";

type Range = { tickLower: number; tickUpper: number };

function validTick(tick: number, spacing: number) {
  return Number.isInteger(tick) && tick >= MIN_TICK_INDEX && tick <= MAX_TICK_INDEX
    && Number.isInteger(spacing) && spacing > 0 && spacing <= 65535;
}

// Tag 3 checks the tick *after* the swap. Require a strictly positive gap on
// either side, even though lp-zap permits B at equality. Prefer one full
// spacing of headroom, then the nearest position, independent of RPC order.
export function pickPosition<T extends Range & { pos: string }>(
  positions: readonly T[], current: number, spacing: number, isA: boolean,
): T | null {
  if (!validTick(current, spacing)) throw new RangeError("Invalid Whirlpool tick or spacing");
  let best: T | null = null;
  let bestScore = Infinity;
  for (const p of positions) {
    const { tickLower: lo, tickUpper: hi } = p;
    if (!validTick(lo, spacing) || !validTick(hi, spacing) ||
        lo >= hi || lo % spacing || hi % spacing) continue;
    const gap = isA ? lo - current : current - hi;
    if (gap <= 0) continue;
    const score = gap >= spacing ? gap : MAX_TICK_INDEX - MIN_TICK_INDEX + spacing - gap;
    if (!best || score < bestScore || (score === bestScore && p.pos < best.pos)) {
      best = p;
      bestScore = score;
    }
  }
  return best;
}

// A new persistent bucket spans to the usable endpoint, with at least one
// full spacing before its near edge. Never clamp a range across the price.
export function rakeRange(current: number, spacing: number, isA: boolean) {
  if (!validTick(current, spacing)) throw new RangeError("Invalid Whirlpool tick or spacing");
  const tickLower = (isA ? Math.ceil(current / spacing) + 1 : Math.ceil(MIN_TICK_INDEX / spacing)) * spacing;
  const tickUpper = (isA ? Math.floor(MAX_TICK_INDEX / spacing) : Math.floor(current / spacing) - 1) * spacing;
  if (tickLower >= tickUpper) throw new RangeError("No buffered single-sided range at this price");
  return {
    tickLower, tickUpper,
    startLo: tickArrayStartIndex(tickLower, spacing),
    startHi: tickArrayStartIndex(tickUpper, spacing),
  };
}
