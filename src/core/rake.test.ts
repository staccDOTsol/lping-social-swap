import assert from "node:assert/strict";
import { test } from "node:test";
import { pickPosition, rakeRange } from "./rake.ts";
import { MAX_TICK_INDEX, MIN_TICK_INDEX, tickArrayStartIndex } from "./codec.ts";
import { FLAGSHIP_WSOL_USDC as F } from "./swap-lock-v2.ts";
import { computeSwapLockBreakdown } from "./swap-lock.ts";

test("old B is invalid at -28459 and at equality, then eligible strictly above", () => {
  const all = [F.rakeA, F.rakeB];
  assert.equal(pickPosition(all, -28459, 128, false), null);
  assert.equal(pickPosition(all, -28416, 128, false), null);
  assert.equal(pickPosition(all, -28415, 128, false), F.rakeB);
  assert.equal(pickPosition(all, -28459, 128, true), F.rakeA);
  assert.equal(pickPosition(all, -28160, 128, true), null);
  assert.deepEqual(rakeRange(-28459, 128, false), {
    tickLower: -443520, tickUpper: -28672, startLo: -450560, startHi: -33792,
  });
});

test("rotates by live tick, prefers headroom and stable tie-break, ignores invalid ranges", () => {
  const a = { pos: "a", tickLower: -1024, tickUpper: -256 };
  const b = { ...a, pos: "b" };
  const near = { ...a, tickUpper: -128 };
  const far = { ...a, tickUpper: -512 };
  const all = [near, far, b, a, { ...a, tickLower: -255 }, { ...a, tickUpper: -200 },
    { ...a, tickLower: -10000000 }, { ...a, tickLower: -128 }, { ...a, tickUpper: NaN }];
  assert.equal(pickPosition(all, -1, 128, false), a);
  assert.equal(pickPosition(all.reverse(), -1, 128, false), a);
  assert.equal(pickPosition(all, 0, 128, false), near);
  assert.equal(pickPosition(all, -256, 128, false), far);
  assert.equal(pickPosition(all, -512, 128, false), null);
  assert.equal(pickPosition([a, near], -128, 128, false), a);
});

test("buffered ranges respect both extrema, array alignment and signed tick flooring", () => {
  for (const spacing of [1, 8, 64, 128, 256, 1024]) {
    for (const tick of [-430000, -28459, -128, -1, 0, 1, 128, 430000]) {
      for (const side of [true, false]) {
        const r = rakeRange(tick, spacing, side);
        assert.ok(r.tickLower >= MIN_TICK_INDEX && r.tickUpper <= MAX_TICK_INDEX && r.tickLower < r.tickUpper);
        assert.ok((side ? r.tickLower - tick : tick - r.tickUpper) >= spacing);
        assert.ok(r.tickLower % spacing === 0 && r.tickUpper % spacing === 0);
        assert.equal(r.startLo, tickArrayStartIndex(r.tickLower, spacing));
        assert.equal(r.startHi, tickArrayStartIndex(r.tickUpper, spacing));
      }
    }
  }
  assert.throws(() => rakeRange(MIN_TICK_INDEX, 128, false));
  assert.throws(() => rakeRange(MAX_TICK_INDEX, 128, true));
  for (const [tick, spacing] of [[NaN, 1], [0, 0], [0, 65536], [0.5, 128], [-1000000, 1]]) {
    assert.throws(() => rakeRange(tick, spacing, true));
    assert.throws(() => pickPosition([], tick, spacing, false));
  }
});

test("quote counts rent only for pending positions, preserving lock splits", () => {
  const base = {
    grossIn: 10_000_000n, expectedSwapOut: 100_000n, inLockBps: 45, outLockBps: 45, poolExists: true, tickArraysToInit: 0,
  };
  const both = computeSwapLockBreakdown({ ...base, rakeReady: { in: true, out: true } });
  const one = computeSwapLockBreakdown({ ...base, rakeReady: { in: true, out: false } });
  assert.equal(one.positionCount, 3);
  assert.equal(both.positionCount, 2);
  assert.equal(one.estimatedRentLamports * 2n, both.estimatedRentLamports * 3n);
  assert.deepEqual(one.inLock, both.inLock);
  assert.deepEqual(one.outLock, both.outLock);
});
