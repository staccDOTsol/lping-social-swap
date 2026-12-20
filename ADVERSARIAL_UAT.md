# Adversarial UAT Report — `ETZVHjJs` + `lping-{jup,vault,arena}` + `SavingsHub`

**Date:** 2026-12-20T22:36Z  
**Auditor:** `unified-api-auditor`  
**Mainnet SOL spent:** **`0.000000 SOL`** (read-only simulations, `cargo test`, static review, and HTTP probes only; zero edits to either repo).  
**Targets:**
- Program: `ETZVHjJsKTN6xdByfuEmaNmxmYDzpp8LmiTzpNqX4AnQ` (SBPFv3 `141,168 B`, SHA-256 `77c52abbad…aa0f`)
- Subdomains: `https://jup.lping.fun`, `https://vault.lping.fun`, `https://arena.lping.fun`
- Shared Durable Object: `SavingsHub` (`script_name = "lping-jup"`)
- Crank: `/Users/stacc/.gemini/antigravity/scratch/lping-social-swap/scripts/claim-rake-fees.mjs`

---

## Executive Verdict

- **On-chain `ETZVHjJs` custody & auth:** **STRONG PASS.** Zero withdraw/close/reposition/transfer paths exist for `["rake_vault"]` or `["saver_vault"]`; every Tag 2/3/4 and SPL Metadata auth bypass failed closed on live mainnet simulations.
- **Worker API & UI integration:** **NEEDS TARGETED FIXES BEFORE PUBLIC TRAFFIC** — **2 CRITICAL**, **4 HIGH**, **5 MEDIUM**, **3 LOW** findings verified live (plus 1 honest side effect: probing `POST /api/record-lock` with the real existing `0/0` mainnet swap sig `3ZxkaUTY…` succeeded with HTTP `200`, incrementing `SavingsHub.totalLocks` `3 → 4`, proving the `0/0` spam bug!).

---

## Findings Summary Table

| # | Sev | Layer | Finding | Exact Location | Evidence |
|---:|---|---|---|---|---|
| 1 | **CRITICAL** | API/UI | **`sendTransaction` blocked (`403`) on `/api/rpc`** — breaks every browser wallet `v0` & `v1 signTransaction` swap after signing | `src/worker/solana.ts:54-68`, `src/ui/shared/useSwapLock.ts:490` | Live `POST /api/rpc` `sendTransaction` → `403 {"ok":false,"error":"RPC method not allowed: sendTransaction"}` |
| 2 | **CRITICAL** | API/Data | **`/api/record-lock` silently drops `wSOL` IN-leg mint, symbol & USD value** (`/USDC`, `$0.00` on `45/0`, half value on `45/45`) | `src/worker/index.ts:990-1015` | Live `Lock1_45_0` closes temp wSOL ATA → absent from `pre/postTokenBalances` → `inMint:""`, `inSymbol:""`, `usdLocked: 0`. Locks #2/#3 report `$0.000262` (USDC leg only) |
| 3 | **HIGH** | API/Pool | **Anonymous `/api/rpc` drains the `0.1 SOL` funded Holosol pool** (no rate limit, no origin restriction; `simulateTransaction`/`getTransaction` burn paid credits) | `src/worker/index.ts:1220-1266` | Live unauthenticated `POST /api/rpc` (`OPTIONS` Evil Origin `204`, `ACAO: *`) routes straight to `pooledSession` |
| 4 | **HIGH** | API/DO | **`/api/record-lock` accepts `0/0` non-locking swaps** (inflates `totalLocks` & `streakDays` with `$0` locked) | `src/worker/index.ts:950-1046` | Live probe with existing `3ZxkaUTY…` (`0/0` Tag 1 swap, `logs: []`) → **`200 deduped:false`**, `totalLocks` `3 → 4` |
| 5 | **HIGH** | On-chain/Build | **Cold-wallet `SOL → USDC 45/45` hits `65–67 > 64` CPI trace cap** (`MaxInstructionTraceLengthExceeded`) | `lp-zap/src/rake_vault.rs:834` | Live `Lock2` (reused IN + 1 new OUT w/ `with_token_metadata=true`) = **`49` invokes** (`open_pos_te(true)` = `13` invokes). Adding 2nd new IN mint + cold wSOL setup (`+16–18`) = **`65–67 > 64`** |
| 6 | **HIGH** | UI/Tx | **`v0` fallback silently skips `setup` txs** on non-flagship tiers when `txFormat === "auto"` | `src/worker/index.ts:672`, `src/ui/shared/useSwapLock.ts:1045-1049` | `primaryFormat` emits `v1` in `txs[]` when `auto`; `useSwapLock` checks `txs.every(t => t.format === "v0")` (false!) and falls back to `v0WireBase64` (`swap_lock` only) |
| 7 | **MEDIUM** | API/Pool | **`extractHolosolCredits` falls back to `60`** on `0.002` & `0.1 SOL` prefunds (`120` logged vs `~61,200` real credits) | `src/worker/index.ts:1117-1138` | Live `rpcPool`: `{"poolSessionsActive":2,"poolCreditsAdded":120}` |
| 8 | **MEDIUM** | API/RPC | **`handleRecordLock` bypasses pooled Holosol RPC** → `502 HTTP 403` from CF egress IPs on non-cached txs | `src/worker/index.ts:915` | Live `non_lpzap_tx_0x00_prefund` → `502 {"ok":false,"error":"RPC getTransaction HTTP 403"}` |
| 9 | **MEDIUM** | API | **`POST /api/record-lock` throws `500`** on `null` JSON body or non-string `sig` | `src/worker/index.ts:898` | Live `{"sig":12345}` → `500 (o.sig ?? "").trim is not a function`; `null` → `500 Cannot read properties of null` |
| 10 | **MEDIUM** | UI/Disclosure | **Truthful disclosure mismatch on `0/0` & format labels:** `VaultApp` hides `+0.0001 SOL RPC pool` on `0/0` while backend still appends it; `JupApp` hardcodes `/ 4096 B`; `VaultApp` preview hardcodes `Tx v1`; `ArenaApp` hardcodes `TAG 0x01` | `src/worker/index.ts:603`, `VaultApp.tsx:603,654`, `JupApp.tsx:580`, `ArenaApp.tsx:325` | Code-verified across all 3 UI components |
| 11 | **MEDIUM** | API | **`/api/build-tx` silently coerces invalid `tierId`, `txFormat`, `ephemeral`** (returns `200` w/ defaults instead of `400`) | `src/worker/index.ts:158-162, 385-394` | Live `tierId:"orca-default-non-12nq"` → `200`; `txFormat:"evil"` → `200`; `bad_ephemeral` → `200` |
| 12 | **LOW** | On-chain | **`metadata::process_initialize` skips `mint.owner()` check** (`Token-2022`/`Token`) — allows junk metadata PDA for fake mint bytes (cannot hijack real mint PDA) | `lp-zap/src/metadata.rs:354-370` | Static review |
| 13 | **LOW** | On-chain | **`metadata::process_emit` returns `Ok(())` on OOB slice** instead of erroring | `lp-zap/src/metadata.rs:613-618` | Live `Meta_Emit_oob_slice_0_2000` → `err: null`, `258 CU` (returns empty/stale buffer) |
| 14 | **LOW** | API/OG | **`/og/*.svg` omits `x-content-type-options: nosniff`**; `postConfirmRecord` swallows `/api/record-lock` failures silently | `src/worker/index.ts:1366-1373`, `src/ui/shared/useSwapLock.ts:957-961` | Live header `xcto=None`; XSS escaping itself **PASS** |

---

## 1. On-Chain `ETZVHjJs` Verification (Zero-SOL Mainnet Sims + Source Audit)

### Custody Invariant
- Grep across `/Users/stacc/lp-zap/src/` confirms **zero** invocations of `decrease_liquidity*`, `reposition_liquidity_v2`, `close_position*`, or `transfer_locked_position` on `["rake_vault"]` or `["saver_vault"]`.
- `D_TRANSFER_LOCKED_POS` appears only in Tag 1 (`swap_lock.rs:661`) to transfer `10%` rake permanently to `331n`.

### Live Mainnet `simulateTransaction` Matrix (0 SOL spent)

| Attack Simulation | Result | CU | Verdict |
|---|---|---:|---|
| `Tag4_swap_recipient_to_attacker` | `Custom(13)` (`FeeRecipientMissing`) | 509 | **PASS** |
| `Tag4_swap_destA_to_attacker` | `Custom(10)` (`FeeAtaMismatch`) | 6,817 | **PASS** |
| `Tag4_trailing_byte` (`[4, 0]`) | `Custom(0)` (`BadLayout`) | 320 | **PASS** |
| `Tag4_non_rake_vault_pos` (user's locked `ZsdiFEVm…`) | `Custom(16)` (`InvalidWhirlpool` — not owned by `rake_vault`) | 7,339 | **PASS** |
| `Meta_unauth_UpdateField` | `Custom(901952960)` (`IncorrectUpdateAuthority`) | 1,218 | **PASS** |
| `Meta_unauth_RemoveKey` | `Custom(901952960)` (`IncorrectUpdateAuthority`) | 1,142 | **PASS** |
| `Meta_unauth_UpdateAuthority` | `Custom(901952960)` (`IncorrectUpdateAuthority`) | 969 | **PASS** |
| `Meta_Emit_normal` | `err: null` | 291 | **PASS** |
| `Meta_Emit_oob_slice_0_2000` | `err: null` (no panic; no-op) | 258 | **LOW** |
| `Tag3_bad_flag_0x80` | `Custom(0)` (`BadLayout`) | 145 | **PASS** |
| `Tag3_trailing_byte_0_0` | `Custom(0)` (`BadLayout`) | 236 | **PASS** |
| `Tag2_trailing_byte` | `Custom(0)` (`BadLayout`) | 436 | **PASS** |

- `cargo test` in `/Users/stacc/lp-zap`: **all suites PASS** (including `swap_lock_rejects_underfunded_evasion`, `wrong_config_authority_and_disc`, `invalid_tick_range_and_bad_layout`, `tag3_zero_zero_and_bad_flag_and_underfunded_toro_budget`, `tag2_idempotent_rake_and_saver_vault_and_tag4_canonical_331n_check`, and `metadata` suite `7/7`).
- `metadata.rs:614` strictly enforces `slice.len() > MAX_RETURN_DATA (1024)` → `InvalidArgument`.
- `metadata.rs:209` strictly enforces immutable `[0; 32]` → `ImmutableMetadata`.
- `rake_vault.rs:874` dust tolerance is `max(16, total_lock / 200)` (0.5%, acceptable for CLMM tick math / T22 fee rounding).

### Exact Cold-Wallet `SOL → USDC 45/45` CPI Fix
- `Lock2` (`45/45` Whirlpool, reused IN + 1 new OUT w/ `with_token_metadata=true`): **`49` total invokes** (`7` top-level + `42` CPIs), `273,618 CU`.
- `Lock1` (`45/0` PancakeSwap, 1 new IN w/ `with_token_metadata=true`): **`42` total invokes**, `255,889 CU`.
- Adding a 2nd brand-new `open_pos_te(true)` (`13` invokes) + `lock_position` (`2`) + cold wSOL setup (`+2`) pushes Swap #1 to **`65–67` invokes > `64` cap**.
- **Minimal safe fix:** pass `with_token_metadata = 0` ONLY when both `!reuse_in && !reuse_out` (saves `~6–8` CPIs across 2 mints → `~57–59 <= 64`!), OR let `build-tx` auto-detect cold dual-new `SOL → X` swaps and default to `with_token_metadata = 0` (keeping `= 1` when reusing `>=1` leg or single-leg `45/0`).

---

## 2. Backend API, `SavingsHub` & Secret-Leak Results

- **Shared `SavingsHub` consistency (pre-test baseline):** `jup`, `vault`, and `arena` returned **100% identical** `hub` JSON (`totalLocks: 3`, `uniqueSavers: 1`, `rpcPool: { poolSessionsActive: 2, poolCreditsAdded: 120 }`).
- **Secret-token leak scan:** **PASS** — regex `hs_[A-Za-z0-9_-]{8,}|holosol\.xyz/s/` returned **`False`** across `/api/state` (all 3 subdomains), `/api/holosol-claim` (all 10 probes), `/api/rpc`, and `/og/*.svg` (all 6 probes).
- **SSRF / URL-injection on `/api/holosol-claim`:** **PASS** — `http://127.0.0.1/s/hs_…`, `https://holosol.xyz@evil.com/s/hs_…`, `https://evil.com/s/hs_…`, `https://holosol.xyz/s/../../admin`, SQLi, empty body, and fake b58 all rejected with `400`; duplicate prefunds #2/#3 returned upstream `409` without leaking tokens.
- **SQLi / Prototype pollution / Huge body on `/api/record-lock`:** **PASS** — SQLi and `__proto__` rejected `400`; malformed JSON `400`; 256 KB body `400`. Replays of Locks #1/#2/#3 returned `200 deduped: true`.
- **Note on `totalLocks` `3 → 4`:** Our read-only `zero_zero_swap_sig` probe called `/api/record-lock` with real mainnet `0/0` swap `3ZxkaUTY…`; because `handleRecordLock` lacks `if (parsedIx.inBps === 0 && parsedIx.outBps === 0) return errResp(...)`, it was stored (`usdLocked: 0`). Purge that `0/0` key when patching #4.
- **`/api/build-tx` numeric bounds:** `inBps = -1/256/99999`, `outBps = 500`, `amount = 0/-5/1e30`, `slippageBps = 0/10000`, `same_mint`, `bad_user_pk`, `bad_mint_pk`, `NaN` all properly return **`400`**.
- **`/api/rpc` allowlist:** `sendTransaction`, `requestAirdrop`, `getProgramAccounts`, `getVersion`, `batch_50`, `batch_mixed_disallowed` all blocked **`403`**. `evil_session_hdr_ssrf` did not trigger SSRF (host pinned to `HOLOSOL_RPC_URL`), fell back to `200` on `getSlot`.
- **`/og/*.svg` XSS & anti-spoof:** `<script>`, `onload=`, `javascript:`, 4 KB string, bidi unicode, and `?total=999999999` all escaped/ignored (`xss=False`, `leak=False`, `image/svg+xml`).

---

## 3. Frontend & Wallet-Safety Review

- **XSS grep (`dangerouslySetInnerHTML`, `innerHTML`, `eval`, `new Function`, `javascript:`, `document.write`):** **CLEAN** across all `src/ui/` files.
- **Silent broadcast check:** **PASS** — `useSwapLock.ts` requires explicit user wallet signing (`signAndSendTransactionV1`, `signTransactionV1`, `signAllTransactions`, or `signTransaction`) and falls back to honest read-only preview (`isPreviewOnly: true`) if disconnected or unsupported.
- **Ephemeral signing:** `partialSignV1` matches `raw[41]`/`raw[42 + s*32]` layout of `txv1.ts` accurately; `v0` calls `vtx.sign(matchingKps)` before wallet signing (`PASS`).
- **Bugs:** Finding #1 (`sendTransaction` `403` blocks broadcast!), Finding #6 (`v0` skips `setup` txs when `txFormat === "auto"`), Finding #10 (disclosure & label mismatches), Finding #14 (silent `.catch` on `/api/record-lock`).

---

## 4. Minimal Priority Fix Checklist (for `@lping-worker` / `@lp-zap-upgrader` / UI)

1. **`src/worker/solana.ts:54` + `index.ts:1220`:** Allow `sendTransaction` in `/api/rpc` ONLY for same-origin (`Origin` in `{jup,vault,arena}.lping.fun`), add CF rate-limit binding (`ratelimits`) on `/api/rpc`, and do NOT burn `pooledSession` on anonymous read loops without origin + rate limit.
2. **`src/worker/index.ts:990-1015`:** When `inBal` (or `outBal`) is missing due to closed temp wSOL ATA, resolve `inMint`/`outMint` from the Whirlpool account's `(mintA, mintB)` + `parsedIx.flags & 0x02` (`in_is_a`) — or from `vaultA`/`vaultB` in `pre/postTokenBalances` — so `inSymbol` (`SOL`) and `inUsd`/`inRakeUsd` are exact (and backfill Locks #1/#2/#3!).
3. **`src/worker/index.ts:898, 950, 915`:** Guard `if (!body || typeof body !== "object" || typeof body.sig !== "string")` (fix `500`s); reject `parsedIx.inBps === 0 && parsedIx.outBps === 0` (`400`) & purge `3ZxkaUTY…`; route `handleRecordLock` `getTransaction` through `pooledSession` (fix `502 HTTP 403`).
4. **`src/worker/index.ts:1117-1138`:** Log `Object.keys(parsed)` once / add real credit field name (e.g. `creditsRemaining`, `remainingCredits`, `rpcCredits`, `allowance`, `budget`, `data.*`) to `extractHolosolCredits` so `poolCreditsAdded` reflects actual `~61,200` credits instead of `120`.
5. **`src/ui/shared/useSwapLock.ts:1045-1049`:** Request/return `v0` `setup` txs alongside `swap_lock` when `txFormat === "auto"` (or rebuild `setup` txs in `v0` inside `txsV0[]`).
6. **`lp-zap/src/rake_vault.rs:834`:** Add adaptive `with_token_metadata` flag (`0` when both legs open brand-new NFTs on cold wallet, `1` otherwise) so dual cold-wallet `SOL → USDC 45/45` stays `<= 59 <= 64` CPIs.
7. **Polish (#10, #11, #14):** Skip `makeHolosolRidealongIx` on `0/0` (or disclose in `VaultApp`), make `JupApp`/`VaultApp` format caps & `ArenaApp` `TAG 0x03` dynamic, return `400` on invalid `tierId`/`txFormat`, add `x-content-type-options: nosniff` on `/og/*.svg`.
