import { classifyReceipts, isHouse } from "../core/uptake.ts";
import { DurableObject } from "cloudflare:workers";
import type { Env, HubSummary, LockReceipt, LeaderRow, RpcPoolStats } from "./types.ts";

const RECEIPT_PREFIX = "lock:";
const HOLOSOL_PREFIX = "hpool:";
const MAX_STORED_RECEIPTS = 2_000;
const DAY_MS = 86_400_000;

interface HolosolSessionRecord {
  txSig: string;
  sessionUrl: string;
  creditsEst: number;
  fundedAt: number;
  active: boolean;
  depletedAt?: number;
}

interface WalletStats {
  house?: boolean;
  wallet: string;
  usdLocked: number;
  rakeUsd: number;
  lockCount: number;
  lastLockTs: number;
  daySet: Set<string>;
}

function utcDayKey(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}

function computeStreakDays(daySet: Set<string>, nowMs: number): number {
  if (daySet.size === 0) return 0;
  const sorted = [...daySet].sort();
  const latestDay = sorted[sorted.length - 1]!;
  const today = utcDayKey(nowMs);
  const yesterday = utcDayKey(nowMs - DAY_MS);

  // Streak is only active if latest lock is today or yesterday UTC.
  if (latestDay !== today && latestDay !== yesterday) {
    return 0;
  }

  let streak = 0;
  let cursorMs = Date.parse(`${latestDay}T00:00:00Z`);
  while (daySet.has(utcDayKey(cursorMs))) {
    streak += 1;
    cursorMs -= DAY_MS;
  }
  return streak;
}

function roundUsd(n: number): number {
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * 1_000_000) / 1_000_000;
}

export class SavingsHub extends DurableObject<Env> {
  private receiptsCache: LockReceipt[] | null = null;
  private holosolCache: HolosolSessionRecord[] | null = null;
  private holosolCursor = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  private async loadHolosolSessions(): Promise<HolosolSessionRecord[]> {
    if (this.holosolCache !== null) return this.holosolCache;
    const entries = await this.ctx.storage.list<HolosolSessionRecord>({ prefix: HOLOSOL_PREFIX });
    const list: HolosolSessionRecord[] = [];
    for (const val of entries.values()) {
      if (val && typeof val.txSig === "string" && typeof val.sessionUrl === "string") {
        list.push(val);
      }
    }
    list.sort((a, b) => b.fundedAt - a.fundedAt);
    this.holosolCache = list;
    return list;
  }

  private summarizeRpcPool(sessions: HolosolSessionRecord[]): RpcPoolStats {
    let active = 0;
    let credits = 0;
    let lastFundedAt: number | null = null;
    for (const s of sessions) {
      if (s.active) active += 1;
      credits += Number.isFinite(s.creditsEst) && s.creditsEst > 0 ? s.creditsEst : 0;
      if (lastFundedAt === null || s.fundedAt > lastFundedAt) lastFundedAt = s.fundedAt;
    }
    return {
      poolSessionsActive: active,
      poolCreditsAdded: credits,
      lastFundedAt,
    };
  }

  private async loadReceipts(): Promise<LockReceipt[]> {
    if (this.receiptsCache !== null) {
      return this.receiptsCache;
    }
    const entries = await this.ctx.storage.list<LockReceipt>({ prefix: RECEIPT_PREFIX });
    const list: LockReceipt[] = [];
    const purgeKeys: string[] = [];
    for (const [k, val] of entries.entries()) {
      if (!val || typeof val.sig !== "string" || val.sig.length === 0) continue;
      // Purge any legacy 0/0 swap accidentally stored before the non-zero lock guard.
      if (val.inBps === 0 && val.outBps === 0 && !(typeof val.legsMask === "number" && val.legsMask > 0)) {
        purgeKeys.push(k);
        continue;
      }
      list.push(val);
    }
    if (purgeKeys.length > 0) {
      await this.ctx.storage.delete(purgeKeys);
    }
    list.sort((a, b) => (b.ts - a.ts) || (b.slot - a.slot));
    this.receiptsCache = list;
    return list;
  }

  private summarize(receipts: LockReceipt[]): HubSummary {
    let totalLockedUsd = 0;
    let totalRakeUsd = 0;
    const byWallet = new Map<string, WalletStats>();
    const nowMs = Date.now();

    for (const r of receipts) {
      const locked = Number.isFinite(r.usdLocked) && r.usdLocked > 0 ? r.usdLocked : 0;
      const rake =
        typeof r.usdRake === "number" && Number.isFinite(r.usdRake) && r.usdRake >= 0
          ? r.usdRake
          : locked * 0.1;

      totalLockedUsd += locked;
      totalRakeUsd += rake;

      let w = byWallet.get(r.wallet);
      if (!w) {
        w = {
          wallet: r.wallet,
          usdLocked: 0,
          rakeUsd: 0,
          lockCount: 0,
          lastLockTs: 0,
          daySet: new Set<string>(),
        };
        byWallet.set(r.wallet, w);
      }
      w.house ||= r.house || isHouse(r.wallet);
      w.usdLocked += locked;
      w.rakeUsd += rake;
      w.lockCount += 1;
      if (r.ts > w.lastLockTs) w.lastLockTs = r.ts;
      w.daySet.add(utcDayKey(r.ts));
    }

    const leaderboard: LeaderRow[] = [...byWallet.values()]
      .map((w) => ({
        wallet: w.wallet,
        house: w.house,
        usdLocked: roundUsd(w.usdLocked),
        rakeUsd: roundUsd(w.rakeUsd),
        lockCount: w.lockCount,
        streakDays: computeStreakDays(w.daySet, nowMs),
        lastLockTs: w.lastLockTs,
      }))
      .sort((a, b) => {
        if (b.usdLocked !== a.usdLocked) return b.usdLocked - a.usdLocked;
        if (b.lockCount !== a.lockCount) return b.lockCount - a.lockCount;
        return b.lastLockTs - a.lastLockTs;
      })
      .slice(0, 50);

    return {
      available: true,
      uptake: classifyReceipts(receipts),
      totalLockedUsd: roundUsd(totalLockedUsd),
      totalRakeUsd: roundUsd(totalRakeUsd),
      totalLocks: receipts.length,
      uniqueSavers: byWallet.size,
      leaderboard,
      recentLocks: receipts.slice(0, 30),
    };
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json; charset=utf-8" },
      });

    if (request.method === "GET" && url.pathname === "/summary") {
      const [receipts, sessions] = await Promise.all([
        this.loadReceipts(),
        this.loadHolosolSessions(),
      ]);
      return json({
        ...this.summarize(receipts),
        rpcPool: this.summarizeRpcPool(sessions),
      });
    }

    if (request.method === "GET" && url.pathname === "/holosol/active") {
      const sessions = await this.loadHolosolSessions();
      const active = sessions.filter((s) => s.active);
      if (active.length === 0) {
        return json({ ok: true, sessionUrl: null, pool: this.summarizeRpcPool(sessions) });
      }
      const picked = active[this.holosolCursor % active.length]!;
      this.holosolCursor = (this.holosolCursor + 1) % Math.max(1, active.length);
      return json({ ok: true, sessionUrl: picked.sessionUrl, pool: this.summarizeRpcPool(sessions) });
    }

    if (request.method === "POST" && url.pathname === "/holosol/record") {
      let body: { txSig?: string; sessionUrl?: string; creditsEst?: number };
      try {
        body = (await request.json()) as typeof body;
      } catch {
        return json({ ok: false, error: "invalid json" }, 400);
      }
      const txSig = String(body.txSig ?? "").trim();
      const sessionUrl = String(body.sessionUrl ?? "").trim();
      if (!txSig || !sessionUrl) {
        return json({ ok: false, error: "missing txSig or sessionUrl" }, 400);
      }
      try {
        const parsed = new URL(sessionUrl);
        if (parsed.origin !== "https://holosol.xyz" || !parsed.pathname.startsWith("/s/") || parsed.pathname.length <= 5) {
          return json({ ok: false, error: "invalid Holosol session URL origin/path" }, 400);
        }
      } catch {
        return json({ ok: false, error: "invalid Holosol session URL" }, 400);
      }

      const key = `${HOLOSOL_PREFIX}${txSig}`;
      const existing = await this.ctx.storage.get<HolosolSessionRecord>(key);
      if (existing) {
        const sessions = await this.loadHolosolSessions();
        return json({ ok: true, deduped: true, pool: this.summarizeRpcPool(sessions) });
      }

      const creditsEst =
        typeof body.creditsEst === "number" && Number.isFinite(body.creditsEst) && body.creditsEst > 0
          ? Math.floor(body.creditsEst)
          : 60;
      const rec: HolosolSessionRecord = {
        txSig,
        sessionUrl,
        creditsEst,
        fundedAt: Date.now(),
        active: true,
      };
      await this.ctx.storage.put(key, rec);
      const sessions = await this.loadHolosolSessions();
      if (!sessions.some((s) => s.txSig === rec.txSig)) {
        sessions.unshift(rec);
      }
      return json({ ok: true, deduped: false, pool: this.summarizeRpcPool(sessions) });
    }

    if (request.method === "POST" && url.pathname === "/holosol/deplete") {
      let body: { sessionUrl?: string };
      try {
        body = (await request.json()) as typeof body;
      } catch {
        return json({ ok: false, error: "invalid json" }, 400);
      }
      const target = String(body.sessionUrl ?? "").trim();
      const sessions = await this.loadHolosolSessions();
      let updated = 0;
      for (const s of sessions) {
        if (s.active && s.sessionUrl === target) {
          s.active = false;
          s.depletedAt = Date.now();
          await this.ctx.storage.put(`${HOLOSOL_PREFIX}${s.txSig}`, s);
          updated += 1;
        }
      }
      return json({ ok: true, updated, pool: this.summarizeRpcPool(sessions) });
    }

    if (request.method === "GET" && url.pathname === "/has") {
      const sig = url.searchParams.get("sig") || "";
      if (!sig) return json({ exists: false }, 400);
      const existing = await this.ctx.storage.get<LockReceipt>(`${RECEIPT_PREFIX}${sig}`);
      return json({ exists: Boolean(existing), receipt: existing ?? null });
    }

    if (request.method === "POST" && url.pathname === "/record") {
      let receipt: LockReceipt;
      try {
        receipt = (await request.json()) as LockReceipt;
      } catch {
        return json({ ok: false, error: "invalid json" }, 400);
      }

      if (!receipt || typeof receipt.sig !== "string" || !receipt.wallet) {
        return json({ ok: false, error: "missing sig or wallet" }, 400);
      }

      const key = `${RECEIPT_PREFIX}${receipt.sig}`;
      const existing = await this.ctx.storage.get<LockReceipt>(key);
      const needsRepair = Boolean(existing && ((receipt.verifiedDeposits && !existing.verifiedDeposits) || !existing.inMint || !existing.outMint || !existing.inSymbol || !existing.outSymbol));
      if (existing && !needsRepair) {
        const receipts = await this.loadReceipts();
        return json({
          ok: true,
          deduped: true,
          receipt: existing,
          summary: this.summarize(receipts),
        });
      }

      const normalized: LockReceipt = {
        sig: receipt.sig,
        wallet: receipt.wallet,
        inMint: receipt.inMint,
        outMint: receipt.outMint,
        inSymbol: receipt.inSymbol,
        outSymbol: receipt.outSymbol,
        inLockAtomic: receipt.inLockAtomic,
        outLockAtomic: receipt.outLockAtomic,
        inRakeAtomic: receipt.inRakeAtomic,
        outRakeAtomic: receipt.outRakeAtomic,
        usdLocked: roundUsd(receipt.usdLocked),
        usdRake:
          typeof receipt.usdRake === "number"
            ? roundUsd(receipt.usdRake)
            : roundUsd(receipt.usdLocked * 0.1),
        inBps: receipt.inBps,
        outBps: receipt.outBps,
        whirlpool: receipt.whirlpool,
        tierId: receipt.tierId,
        ...(typeof receipt.legsMask === "number" ? { legsMask: receipt.legsMask } : {}),
        slot: receipt.slot,
        ts: receipt.ts,
        variant: receipt.variant,
        verifiedDeposits: receipt.verifiedDeposits === true,
        house: receipt.house === true,
      };

      await this.ctx.storage.put(key, normalized);
      const receipts = await this.loadReceipts();
      const idx = receipts.findIndex((r) => r.sig === normalized.sig);
      if (idx >= 0) {
        receipts[idx] = normalized;
      } else {
        receipts.unshift(normalized);
      }
      receipts.sort((a, b) => (b.ts - a.ts) || (b.slot - a.slot));

      if (receipts.length > MAX_STORED_RECEIPTS) {
        const dropped = receipts.splice(MAX_STORED_RECEIPTS);
        await this.ctx.storage.delete(dropped.map((d) => `${RECEIPT_PREFIX}${d.sig}`));
      }

      return json({
        ok: true,
        deduped: false,
        repaired: needsRepair,
        receipt: normalized,
        summary: this.summarize(receipts),
      });
    }

    return json({ ok: false, error: "not found" }, 404);
  }
}
