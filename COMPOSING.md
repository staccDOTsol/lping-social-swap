# Composing on `ETZVHjJs` (`lp-zap`) — `COMPOSING.md`

> Byte-level, account-level, CPI-budget, and wallet integration reference for **`ETZVHjJsKTN6xdByfuEmaNmxmYDzpp8LmiTzpNqX4AnQ`** (SBPFv3, `141,360 B`, slot `483971099`, SHA-256 `eb03fa1b623a7590640caa68ca819e02d52d447ead1ab6ffdd308dc70e19767c`).  
> Source: `/Users/stacc/lp-zap/src/{lib,processor,swap_lock,rake_vault,metadata,error}.rs`  
> TS encoders: `src/core/{txv1,txv0,swap-lock,swap-lock-v2}.ts`

---

## 1. Instruction Dispatch Table

| First Byte (`data[0]`) | Handler | Purpose |
|---|---|---|
| `0x00` | `compose` | Legacy multi-step CPI composer with balance-watch patching & fee enforcement (backward compatible). |
| `0x01` | `swap_and_lock` | v1 dual-sided Orca `12Nq` forever-lock (4 fresh locked NFTs per swap; exceeds 64 CPIs on live `45/45`). |
| `0x02` | `init_vault_pos` | Idempotently ensures Orca `12Nq` pool + tick arrays + vault ATA + seeds & permanently locks a `["rake_vault"]` (or `["saver_vault"]`) position. |
| `0x03` | `swap_and_lock_v2` | **Production path.** Non-negotiable dual lock (`0..=255` bps), persistent `["rake_vault"]` 10% rake, real wallet-owned Orca T22 NFTs (`90%`), optional reuse (`0x04`/`0x10`/`0x20`), optional deterministic `toroSOL` 3rd leg (`0x08`), cold-wallet `FLAG_SKIP_POS_METADATA (0x80)`. |
| `0x04` | `collect_rake_fees` | Permissionless fee crank strictly from `["rake_vault"]` position → `331n`'s canonical ATAs (`1 B` data, `20` accounts). |
| `0xd2`, `0xdd`, `0xea`, `0xd7`, `0xfa` | `spl_token_metadata_interface` | Full 8-byte discriminator dispatch for `Initialize`, `UpdateField`, `RemoveKey`, `UpdateAuthority`, `Emit` (`["metadata", mint]` PDA). |

---

## 2. Tag `2` / `3` / `4` Binary Layouts & Accounts

### Tag `2` — `init_vault_pos` (`44 B`, `30` accounts)
```text
[0]      u8    = 2
[1]      u8    flags (0x01 = adaptive, 0x02 = leg_is_a, 0x04 = saver_vault)
[2..10]  u64   seed_amount (LE; must produce Orca liquidity > 0)
[10..14] i32   tick_lower (LE, strictly single-sided vs tick_current)
[14..18] i32   tick_upper (LE)
[18..22] i32   start_lo (LE, TickArray start index)
[22..26] i32   start_hi (LE)
[26..28] u16   fee_tier_index (LE)
[28..44] u128  initial_sqrt_price (LE)
```
Accounts (`30`):
`[0] user(ws)`, `[1] wpProg`, `[2] cfg(12Nq)`, `[3] tier`, `[4] wp(w)`, `[5] oracle(w)`, `[6] mintA`, `[7] mintB`, `[8] badgeA`, `[9] badgeB`, `[10] vaultA(w)`, `[11] vaultB(w)`, `[12] tpA`, `[13] tpB`, `[14] t22`, `[15] memo`, `[16] ata`, `[17] sys`, `[18] rent`, `[19] wpAuth`, `[20] vaultPda`, `[21] vaultAtaA(w)`, `[22] vaultAtaB(w)`, `[23] userAtaLeg(w)`, `[24] taLo(w)`, `[25] taHi(w)`, `[26] posMint(ws if new)`, `[27] pos(w)`, `[28] posAta(w)`, `[29] lockCfg(w)`.

### Tag `3` — `swap_and_lock_v2`
```text
[u8 tag=3]
[u8 in_lock_bps]          // 0..=255 (default 45 = 0.45%)
[u8 out_lock_bps]         // 0..=255 (default 45 = 0.45%)
[u8 flags]
  0x01  FLAG_ADAPTIVE
  0x02  FLAG_IN_IS_A
  0x04  FLAG_REUSE_IN_USER_POS
  0x08  FLAG_TORO_AXIS            // deterministic 3rd leg (NO PRNG)
  0x10  FLAG_REUSE_OUT_USER_POS
  0x20  FLAG_REUSE_TORO_USER_POS
  0x40  FLAG_USE_SHARED_VAULT     // leave 0 for real wallet-owned Orca NFTs
  0x80  FLAG_SKIP_POS_METADATA    // set ONLY when setupCount >= 3 && !reuseIn && !reuseOut
[u64 gross_in]            // LE
[u64 min_out]             // LE (net of out_lock!)
[u8 user_ata_in]          // account index
[u8 user_ata_out]         // account index
[u8 step_count]
[Step * step_count]       // swap CPI steps
[OrcaCommonV2 (17 B)]?    // omitted when in_lock_bps == 0 && out_lock_bps == 0 && !0x08
  [wpProg, cfg, wp, mintA, mintB, vaultA, vaultB, tpA, tpB, t22, memo, ata, sys, wpAuth, rakeVault, rakeAtaA, rakeAtaB]
[LockLegV2 (26 B)]?       // in_leg (when in_lock_bps > 0)
  [i32 tick_lower, i32 tick_upper, i32 start_lo, i32 start_hi,
   ta_lo, ta_hi, user_pos_mint, user_pos, user_pos_ata, user_lock_cfg,
   rake_ta_lo, rake_ta_hi, rake_pos, rake_pos_ata]
[LockLegV2 (26 B)]?       // out_leg (when out_lock_bps > 0)
[shared_tail (3 B)]?      // only if flags & 0x40
[toro_spec]?              // only if flags & 0x08:
  [user_ata_toro, toro_flags(0x01=toro_is_a), toro_config, toro_wp, toro_pair_mint,
   toro_pair_tp, toro_mint, toro_vault_a, toro_vault_b, toro_rake_ata_a, toro_rake_ata_b,
   toro_saver_ata_a, toro_saver_ata_b, u64 toro_src_amount, LockLegV2(26 B), Step]
```

**On-chain invariants enforced unconditionally:**
1. `swapped_in <= gross_in - floor(gross_in * in_lock_bps / 10_000)` (`LockUnderfunded = 18`).
2. `WhirlpoolsConfig` owner, discriminator `[157,20,49,224,217,87,193,254]`, len `108`, and `fee_authority == 12Nqk2jy…WNm2` (`InvalidOrcaConfig = 15`).
3. Strictly single-sided tick ranges (`InvalidTickRange = 19`).
4. Every `rake_pos` ATA is owned by `["rake_vault"]` PDA (`C3t8zErs…`), `state == Frozen`, `position.whirlpool == wp`.
5. Actual post-leg token delta matches `total_lock` within `max(16, total_lock / 200)` (`LockDeltaMismatch = 20`).
6. `final_out - pre_out >= min_out` (`CheckFailed = 6`).
7. Emits log: `lp_zap:v2:legs=<bitmask>` (`0x01=IN`, `0x02=OUT`, `0x04=toroSOL`, `0x08=10%_rake_331n`; e.g., `9 = IN+rake`, `11 = IN+OUT+rake`, `15 = IN+OUT+toroSOL+rake`).

### Tag `4` — `collect_rake_fees` (`1 B`, `20` accounts)
- Data: `[0x04]` (strictly 1 byte; trailing bytes fail with `BadLayout = 0`).
- Accounts (`20`): `[0] caller(ws)`, `[1] wpProg`, `[2] wp(w)`, `[3] rakeVault`, `[4] rakePos(w)`, `[5] rakePosAta`, `[6] taLo`, `[7] taHi`, `[8] mintA`, `[9] mintB`, `[10] vaultA(w)`, `[11] vaultB(w)`, `[12] 331n`, `[13] destA(w)`, `[14] destB(w)`, `[15] tpA`, `[16] tpB`, `[17] memo`, `[18] ata`, `[19] sys`.
- Always creates `331n` canonical ATAs if missing, runs `update_fees_and_rewards` + PDA-signed `collect_fees_v2` directly to `331n`.

---

## 3. Exact CPI Trace Budget (`MAX_INSTRUCTION_TRACE_LENGTH = 64`)

Measured from `/Users/stacc/wp2/programs/whirlpool/src` and verified live on Agave 4.5.1:

| Operation | CPIs |
|---|---:|
| `initialize_pool_with_adaptive_fee` | `7–9` |
| `initialize_dynamic_tick_array` (skipped if owned by Orca) | `2` (`0` if exists) |
| `open_position_with_token_extensions(meta=false)` | `13` |
| `open_position_with_token_extensions(meta=true)` | `~15` |
| `increase_liquidity_by_token_amounts_v2` (NO frozen check!) | `2` (`3` w/ T22 fee memo) |
| `lock_position` | `2` |
| `transfer_locked_position` | `5` (eliminated by `["rake_vault"]`!) |
| `ATA_CREATE_IDEMPOTENT` | `5` |
| Holosol x402 ridealong `SystemProgram::transfer` | `1` (top-level ix) |

**Total end-to-end verified live budgets (incl. `+1` Holosol `100,000`-lamport ridealong):**
- **`0/0` swap (`v1`):** `896 B`, `19 accts`, `64,568 CU` (no ridealong).
- **Warm `45/0` (`v1`, 1 new user NFT w/ meta):** `1,676 B`, `39 accts`, `255,889 CU` — **confirmed** (`2K6s5S91…`).
- **Warm `45/45` (`v1`, reuse IN + 1 new OUT NFT w/ meta):** `1,900 B`, `45 accts`, `274,139 CU` — **confirmed** (`5K56q8Xq…`).
- **Brand-new `45/45` (`v1`, 2 new NFTs w/ meta, wSOL exists):** `1,964 / 4,096 B`, `45 / 64 accts`, `385,942 CU` (`err: null`).
- **Cold-wallet `45/45` (`v1`, no wSOL ATA, 2 new NFTs, `0x80`):** `1,977–2,012 B`, `46–47 accts`, `324,984–354,714 CU` (`err: null`; without `0x80` hits `MaxInstructionTraceLengthExceeded`).
- **Repeat `45/45` (`v0` + ALT `cKNjtdLX…`, reuse both IN & OUT):** **`1,227 / 1,232 B`**, `46 accts`, `186,178 CU`, **0 new NFT rent** — **confirmed** (`48YNpBGA…`).

---

## 4. Wire Format & Multimodal Wallet Composition

- **`TransactionV1 (0x81)`:**
  - Always set `loadedAccountsDataSizeLimit: 67_108_864` (`0x08` config bit) when simulating `0x81` wires on mainnet.
  - Ephemeral keypairs (`vaultA`, `vaultB`, `inUserPosMint`, `outUserPosMint`, etc.) sign raw `messageBytes` (`wire[0 .. wire.length - numSigs * 64]`) via Web Crypto Ed25519; their 64-byte signatures sit at `wire[msgEnd + s * 64]`.
  - When Wallet Standard exposes `solana:signAndSendTransactionV1`, broadcast raw `0x81` directly.
- **`v0 (0x80)` + Static ALT `cKNjtdLXw8fTxxcoxom9h2rbAT5UkTMdwg6QbamJnvE`:**
  - Compiled via zero-dep `src/core/txv0.ts` (verified byte-for-byte vs `@solana/web3.js` `TransactionMessage.compileToV0Message`).
  - If a Jupiter route pushes `v0 > 1,232 B`, automatically re-quote with `maxAccounts=14` / `onlyDirectRoutes=true`.
- **Check each requested lock leg** in `GET /api/quote` and again in `POST /api/build-tx`. The builder discovers frozen Token-2022 positions at confirmed slots. A requires `lower > tick` and B requires `upper < tick`. Equality on B is intentionally excluded to allow for price movement.
  - A ready build returns one Tag 3 swap per encoding. Verify the leg mask and simulate the selected wire against the current pool before any approval.
  - HTTP 409 `RAKE_SETUP_REQUIRED` returns a separate unsigned Tag 2 `setupPlan[]`, with no swap wire. The plan describes the payer, seed, permanent destination, signer roles and exact instruction accounts. A template uses simulation-only placeholder addresses. Fresh public keys for the position mint and any new vaults are required before rebuilding. Account rent and network fees are additional to the seed. Verify the source ATA and simulate again before any separate approval. Refresh the quote and rebuild after confirmation.
  - HTTP 409 `TICK_MOVED` means the selected range expired during routing. Refresh the quote. An unavailable snapshot cannot justify new setup.
  - Error 16 can mean an absent or invalid position account. A stale range on an otherwise valid position gives error 19. Preserve the requested lock in either case.
  - `npm run verify:rake` runs the bundled Worker against public mainnet data and checks unsigned simulations only. For a missing B it compares the Tag 2 seed to a combined Tag 2 and Tag 3 simulation, verifies frozen NFTs and increased liquidity, then checks that the new accounts remain absent.
- **Holosol ridealong ix (when locking):** append top-level `SystemProgram::transfer(user -> EimgziyPcdpPeQArPdAf1FBLh8G4Mtw8payWdEaXn7cv, 100_000)` → post-confirm `POST https://holosol.xyz/x402/claim` `{"chain":"solana","txSig":"<sig>"}`.

---

## 5. `spl_token_metadata_interface` on `ETZVHjJs`

- **PDA seeds:** `["metadata", mint_pubkey]` under `ETZVHjJsKTN6xdByfuEmaNmxmYDzpp8LmiTzpNqX4AnQ`.
- **`Initialize` modes:**
  - **4-account** (pre-created, owned by `ETZVHjJs`, zeroed, `>= 12 + L` B): `[metadata(w), update_authority, mint, mint_authority(s)]`.
  - **6-account** (auto-create PDA with live rent): `[metadata(w), update_authority, mint, mint_authority(s), payer(ws), system_program]`.
  - Enforces `*mint.owner() == TOKEN_2022_PROGRAM || TOKEN_PROGRAM` (`IllegalOwner`).
- **Account layout:** `[8B disc 70845a5a0b589d57][4B u32 LE payload_len][Borsh TokenMetadata { update_authority (32B zeros=None), mint, name, symbol, uri, additional_metadata }]`.
- **`Emit`:** strips the 12-byte header and writes `payload[start..end]` (max `1,024 B`) via `sol_set_return_data`. OOB or inverted slices return `InvalidArgument`.
- **Rendering rule (`t22-metadata-lab/REPORT.md`):** External `MetadataPointer → ETZVHjJs` works on-chain & with `spl-token-wrap`, **but Jupiter v2 & RugCheck ignore it** — stack embedded `TokenMetadata` (`Combo D`) with **matching** `name`/`symbol`/`uri` when both are required.

---

## 6. Operational Recipes & Error Codes

- **Spawn a new `12Nq` `AdaptiveFeeTier` (`~0.001 SOL` rent):**
  ```bash
  node scripts/spawn-12nq-tier.mjs --config <12Nq_CFG> --index <u16> --tick-spacing <u16> --base-fee <bps*100>
  ```
- **Run / test the permissionless rake fee claimer:**
  ```bash
  node scripts/claim-rake-fees.mjs --dry-run
  launchctl list com.stacc.lping.rake-claimer
  ```
- **Stable `ZapError` codes (`Custom(code)`, `/Users/stacc/lp-zap/src/error.rs`):**
  `0 BadLayout` · `1 IndexOutOfRange` · `2 UnsupportedBalanceOwner` · `3 NegativeDelta` · `4 PatchOverflow` · `5 DivideByZero` · `6 CheckFailed` · `7 Reentrancy` · `8 LimitExceeded` · `9 ProgramNotExecutable` · `10 FeeAtaMismatch` · `11 FeeMintMismatch` · `12 FeeProgramMismatch` · `13 FeeRecipientMissing` · `14 UserNotSigner` · `15 InvalidOrcaConfig` · `16 InvalidWhirlpool` · `17 MintMismatch` · `18 LockUnderfunded` · `19 InvalidTickRange` · `20 LockDeltaMismatch` · `21 InvalidProgram`.
- **`TokenMetadataError` codes:** `901_952_957..962`.
