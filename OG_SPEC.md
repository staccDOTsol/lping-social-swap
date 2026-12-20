# `lping.fun` Swap-Lock — `OG_SPEC.md`

> Canonical specification and live mainnet record as of **2026-12-20** (Solana epoch `1120`).  
> Companion byte-level integration doc: [`COMPOSING.md`](./COMPOSING.md)  
> Audit & research reports: [`ADVERSARIAL_UAT.md`](./ADVERSARIAL_UAT.md), [`t22-metadata-lab/REPORT.md`](../t22-metadata-lab/REPORT.md), [`t22-metadata-lab/DRAIN_SURFACES.md`](../t22-metadata-lab/DRAIN_SURFACES.md), [`t22-metadata-lab/LST_SUPPLY_AUDIT.md`](../t22-metadata-lab/LST_SUPPLY_AUDIT.md)

---

## 1. Thesis & Non-Negotiable Rules

Every swap routed through `lping.fun` locks a configurable slice of **both** input and output mints forever on **Orca Whirlpools** configs controlled by `12Nqk2jyA3XNe3rPxAaLFixytmohnMrBfCsdwrCfWNm2`, inside **one atomic on-chain instruction** enforced by upgraded `lp-zap` (`ETZVHjJsKTN6xdByfuEmaNmxmYDzpp8LmiTzpNqX4AnQ`).

- **Default lock rates:** **`0.45%` (`45` bps) IN mint** + **`0.45%` (`45` bps) OUT mint** (`u8` sliders `0..=255` bps — `0` explicitly allowed per leg).
- **10% savings rake:** `floor(leg_total / 10)` of **each** locked leg is permanently locked forever for `331nEBz4i3XjyaUHVyHnpw9xBoW7D6P1qMPnUPd76Mth` inside the program-owned `["rake_vault"]` PDA (zero withdraw / decrease / reposition / close / transfer instruction ever exposed; permissionless `collect_rake_fees` pays strictly to `331n`'s canonical ATAs).
- **Real user-wallet Orca NFTs (`90%`):** Users hold **real permanently-locked (`LockType::Permanent`) Orca Whirlpool Token-2022 Position NFTs directly in their own wallet** — visible natively in Orca UI, Phantom, Jupiter Portfolio, Step, Birdeye, and Solscan (even on custom `12Nq` configs). `with_token_metadata=true` (`MetadataPointer` + embedded `TokenMetadata`) is enabled by default on every normal/warm/repeat swap; `FLAG_SKIP_POS_METADATA (0x80)` is used *only* when opening two brand-new positions on a cold wallet lacking existing ATAs (`setupCount >= 3 && !reuseIn && !reuseOut`) to fit Agave 4.5's 64-CPI trace cap.
- **No-PRNG deterministic design:** `SlotHashes` PRNG was deliberately dropped in favor of deterministic multi-leg locking (`IN`, `OUT`, optional `toroSOL` `0x08` axis).
- **Wire format priority:** **Solana Transaction v1 (`0x81`, SIMD-0385, `<= 4,096 B`, `<= 64` accts)** is the strict primary format. Standard browser wallets lacking `0x81` signing automatically fall back to **`v0 (0x80)` + static ALT `cKNjtdLX…`** (`<= 1,232 B`, `signAllTransactions`), while always preserving raw `v1WireBase64`.
- **Self-funding Holosol x402 v2 RPC pool:** Every non-`0/0` swap-lock appends a 1-CPI ridealong `SystemProgram::transfer(user -> EimgziyP…, 100_000)` (`0.0001 SOL` ≈ `~$0.006` ≈ `~60` Holosol credits, transparently disclosed beside the CTA; `0` on `0/0` swaps). Post-confirm `POST /api/holosol-claim` claims `https://holosol.xyz/x402/claim` and pools the resulting `/s/<token>` URL server-side inside the shared `SavingsHub` SQLite DO across all 3 subdomains.
- **UI/UX ironclad rules:** Instant live numbers, smart preselected defaults, **one unmistakable primary CTA**, zero dead loaders, zero fake rows, compact truthful disclosures beside the action.

---

## 2. Live Mainnet Registry

### Core Programs & Authorities
| Component | Address / Value | Notes |
|---|---|---|
| `lp-zap` (in-place upgraded) | `ETZVHjJsKTN6xdByfuEmaNmxmYDzpp8LmiTzpNqX4AnQ` | SBPFv3 `141,360 B`, slot `483971099`, SHA-256 `eb03fa1b623a7590640caa68ca819e02d52d447ead1ab6ffdd308dc70e19767c` |
| `lp-zap` ProgramData | `GSigEWQGZw4CUj1tUEARZLQ6AWD2uFjBhWsi5n5L8ULC` | Upgrade auth: `331nEBz4…76Mth` |
| Latest upgrade tx sig | `5WdsKM7ieK1m6jgPn4dTTW4YysydNtx9zc2swS3nzdbvu8uZoqAz2PXZ2S74KcKtrZy7T3j8WiermxjjvE9mYFfX` | `cargo test` **40/40 PASS** |
| Orca Whirlpool Program | `whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc` | `WP_NFT_UPDATE_AUTH`: `3axbTs2z5GBy6usVbNVoqEgZMng3vZvMnAoX29BFfwhr` |
| `12Nq` Config Authority | `12Nqk2jyA3XNe3rPxAaLFixytmohnMrBfCsdwrCfWNm2` | Controls **382 / 384** indexed configs (`2` belong to `DU9q5Jed…`) |
| `331n` Rake Recipient | `331nEBz4i3XjyaUHVyHnpw9xBoW7D6P1qMPnUPd76Mth` | Final post-UAT balance: `2.972573318 SOL` |
| `["rake_vault"]` PDA | `C3t8zErsavJ2ZRQtyRwxSMoQpdmFRRkLUdMhJxYua6UZ` | Persistent 10% rake custody; zero withdraw/close/transfer ix |
| `["saver_vault"]` PDA | `6RR2NXVEpn8v6PjiY5qEGR6jRhEaZaLjQjb1wzipoQn6` | Opt-in `FLAG_USE_SHARED_VAULT=0x40` (kept `0` by default) |
| Shared Static ALT (58 addrs) | `cKNjtdLXw8fTxxcoxom9h2rbAT5UkTMdwg6QbamJnvE` | Core programs, Holosol treasury, vault PDAs/ATAs, 6 `12Nq` tiers, flagship pool |
| Holosol x402 Treasury | `EimgziyPcdpPeQArPdAf1FBLh8G4Mtw8payWdEaXn7cv` | `1,681` lamports/credit @ `~$59.49`/SOL |
| `toroSOL` Mint (Token-2022) | `Gmd2K22WVRjhMH7eFfAWNa2y782zKSgHcgd8Gd457Mzt` | `508 B`, `SP12tWFx…` pool `3X1zrKG6…`, live `300 bps` transfer fee |

### Live-Verified `12Nq` `AdaptiveFeeTier` Registry (6 Tiers)
| Tier ID | `WhirlpoolsConfig` | `AdaptiveFeeTier` PDA | Index | Tick Spacing | Base Fee | Origin |
|---|---|---|---:|---:|---:|---|
| `adaptive-12y-1032` | `12yTE48QR6bGK4EMcyY8XsARbX1TRTEbwHYSuuxR1Hp8` | `6assHYd5438D91RXfMUrETNqGHmcbfzFCJsBjHmbkeu9` | `1032` | `128` | `1.00%` | Existing (flagship) |
| `adaptive-12y-1008` | `12yTE48QR6bGK4EMcyY8XsARbX1TRTEbwHYSuuxR1Hp8` | `B9jGHi5zdTf32QBjwtuD7NcwiJcDbFuLssthUWrPo4TV` | `1008` | `8` | `0.05%` | Spawned (`55ttKWQ4…`) |
| `adaptive-12y-1064` | `12yTE48QR6bGK4EMcyY8XsARbX1TRTEbwHYSuuxR1Hp8` | `AtPZM3iLpqBTfzCgPmk4cXyykqPyPkqEG91ZxrSJLJTG` | `1064` | `64` | `0.30%` | Spawned (`4BmCrWmi…`) |
| `adaptive-19z-1280` | `19zArjWikZJL3eLS6ouvFrY4bwrX9KmrmQWCLHtSLU8` | `Bq4ubErHc1FxCr1AFW2FEBxTTH6eVd1WztEeAPxJzpXL` | `1280` | `256` | `1.00%` | Existing |
| `adaptive-rth-1280` | `RTHQ6Q3ri1p9Ymis9wWw3uUfLJe1Pb8LFg5Ktqkcgav` | `BfToayBxbPEbbmCEpENYgLE58LvwkPzcdbTZbbUeSQFP` | `1280` | `256` | `1.00%` | Existing |
| `adaptive-2fj-1280` | `2fJmWJM58A6SyjGJGBr8xwBNeJ6UCqEtVPfdKSSVqngR` | `Cvy98Yrzv9p54ia4m9CssQ3fWcCkwYkKYPdDbE4xgSC9` | `1280` | `256` | `1.00%` | Existing |

*(Reusable spawner: `scripts/spawn-12nq-tier.mjs`, `~0.001 SOL` rent per tier out of `12Nq` balance `0.2197 SOL`.)*

### Flagship `WSOL/USDC` Pool (`12yTE48…` / `6assHYd…`, `idx=1032`, `ts=128`)
- Pool: `DNxvuj9ceC5TpA5tr3KPnuS7byHCgif8uoZod1bMTeWz` | Oracle: `8WbD4M6emGYhERrG6kzRCS6Hp7kdqBvqpwzCyVrxi2PU`
- Vaults: `WSOL = 6QYHvWL9GemfmBVh1MYxifhFUMXCbUuxXcpLTdxaDjh5`, `USDC = 38KFGDMuLWuLiqURKr9MobMqdctPqgwgkW8h4qG2YBer`
- Shared TickArrays: `-450560 = 6jG3oxJ9hoLdfs2Q3rZZebWYYqTvKyHkxpLKEua5nU1K`, `-33792 = EL2sGKqeXAuB2pxLuxxU3EYHqNRwBMSA9Xkd3jJ8u88P`, `439296 = E9jpcSet6rPy7Q2bPVLpg2bVytnp2MXz79kk6xv7vFZE`
- `rake_vault` ATAs: `WSOL = HkXojCYG2tHdvfFBDcbKLRt3NTjwXRSoKURr57UTC5EQ`, `USDC = FhpP4cY3UjsPUv4QfgkcjvwNgQNjYgoA1PTUamkZZZzg`
- Frozen `rakeA` (WSOL `[-28160, 443520]`): `pos = GsAC2zxDkgF7vdC3A3QhomS62Wq4CzzLVmN8TDdqMRMc`, `posAta = GwU9hrAs9Tbu2HUDbyFactcf8yVYNKJ9sn9WRHZY3yxw`
- Frozen `rakeB` (USDC `[-443520, -28416]`): `pos = E8SQ11n6yWEbnaMQQ1tZ8GUq56iovWra5pmYTnnPiBbj`, `posAta = 5sq5PT3kZvwUMvAyGhSSHEj5xPHk73zY1oV3q8PqLxw4`

---

## 3. Three Deployed UIs & Shared Backend

All three subdomains run on Cloudflare Workers (`account_id: 219c461ac92a7787231e227e02b4578e`, `compatibility_date = "2026-12-20"`, observability + traces enabled), sharing **one** canonical SQLite Durable Object (`SAVINGS_HUB` hosted on `lping-jup` via `script_name = "lping-jup"`). Root `lping.fun` (`lp-gobbler`) stays untouched.

| Subdomain | Worker | Persona | Favicon |
|---|---|---|---|
| `https://jup.lping.fun` | `lping-jup` | Jupiter `jup.ag` lander clone (dark slate + mint-lime) | Slate + mint-lime swap ring |
| `https://vault.lping.fun` | `lping-vault` | Sunlit porcelain SocialFi savings game + Rank Ladder | Emerald vault coin |
| `https://arena.lping.fun` | `lping-arena` | Dark institutional trading terminal (redesigned post-screenshot) | Obsidian/lime hexagon |

Cross-links: `JUP ↔ VAULT ↔ ARENA ↔ LPING` in every top switcher; `lping.fun · holosol.xyz · torosol.fun` + Solscan proofs in every footer.

### Worker HTTP Contract
| Endpoint | Purpose & Key Guards |
|---|---|
| `GET /health` | Service status, `ETZVHjJs…`, `txVersion: 1`. |
| `GET /api/state` | Live prices, `382/384` `12Nq` stats, 6 verified tiers, shared `SavingsHub` leaderboard/recent locks, aggregate `rpcPool` (`poolSessionsActive`, `poolCreditsAdded`, `lastFundedAt` — **zero token leaks**). |
| `GET /api/quote` | Jupiter quote + dual lock split + rent/byte estimate + selected `12Nq` pool/tier. |
| `POST /api/build-tx` | Builds Tag `3` (`swap_and_lock_v2`) + optional Tag `2` `setup` txs. Supports `txFormat: "auto" \| "v1" \| "v0"`. Always populates `v1WireBase64` (`0x81`) and `v0WireBase64`/`v0Txs[]` (`0x80` + ALT `cKNjtdLX…`). Auto-reuses existing frozen user-wallet Orca NFTs (`FLAG_REUSE_*`). Appends `100,000`-lamport Holosol ridealong when locking (`0` on `0/0`). Strict `400` on invalid `tierId`/`txFormat`/`ephemeral`. |
| `POST /api/record-lock` | Verifies real on-chain `ETZVHjJs` Tag `1` or Tag `3` execution via pooled Holosol RPC (`maxSupportedTransactionVersion: 1`), rejects `0/0` (`400`), resolves closed temp wSOL ATA from `OrcaCommonV2` accounts, parses `lp_zap:v2:legs=<bitmask>`, deduplicates by `sig`. |
| `POST /api/holosol-claim` | Proxies `https://holosol.xyz/x402/claim`, validates `origin === "https://holosol.xyz"` & `/s/...` path, deduplicates by `txSig`, stores server-side in `SavingsHub` `holosol_sessions`. Never returns raw session tokens/URLs. |
| `POST /api/rpc` | Allowlisted methods (incl. `sendTransaction` with base64 shape guard). Routes: funded `SavingsHub` Holosol pool (auto-depletes on `402`) → `X-Holosol-Trial: 1` (read-only allowlist) → `env.RPC_URL` → `publicnode` → `api.mainnet.solana.com` → `api.mainnet-beta.solana.com`. Enforces `*.lping.fun` Origin allowlist (`403` foreign, never `ACAO: *`) + per-IP rate limit (`60/m` allowed, `12/m` missing Origin). |
| `GET /og/{jup,vault,arena}.svg` | Dynamic anti-spoof SVG share card (`nosniff`, XML-escaped, `IN/OUT`, `toroSOL`, `10% 331n` badges). |
| `GET /favicon.svg` | Variant-specific SVG (`image/svg+xml`, `nosniff`, `max-age=86400`). |

### Automated Rake Fee Claimer (`launchd`)
- Script: `scripts/claim-rake-fees.mjs` (auto-discovers all frozen `["rake_vault"]` positions, simulates Tag `4`, only sends when `deltaA > 0 || deltaB > 0`).
- LaunchAgent: `~/Library/LaunchAgents/com.stacc.lping.rake-claimer.plist` (every `6h` / `21600s`, logs `~/Library/Logs/lping-rake-claimer.{out,err}.log`).

---

## 4. Verified Mainnet Transactions

| Role | Format | Slot | Key Evidence |
|---|---|---|---|
| `0/0` baseline swap | `v1 (0x81)` `896 B` | `483962482` | `3ZxkaUTYf4qALACczs6TcEkXJDkR8eGyUxToY9G8ekqw9QnWLmRsa71qjA4DEpSq8rTrb44JrWP97eDuVfVjvpC7` (`64,568 CU`, rejected by `/api/record-lock`) |
| Lock #1 (`45/0`) | `v1 (0x81)` `1,676 B` | `483968979` | `2K6s5S91mSu45Gd6sJ77Lm3ZYdieLVNRyvBPuB1dvS2E38Pa4y3ZPrQNQvpWwwCAdryJPb2XKwWn3Aig9UT4yHXF` (`255,889 CU`, NFT `ZsdiFEVm…`, Holosol claimed) |
| Lock #2 (`45/45`) | `v1 (0x81)` `1,900 B` | `483969010` | `5K56q8Xq8gfweJSvJ9FiwYJaBDTpQ35NFG6PLAr7KoG6zAfH86dC7gmFEU2Fkgttr334ZbP2jPVDZFDgV8cVnp5N` (`274,139 CU`, reused IN + NFT `AYQoXwdg…`, Holosol claimed) |
| Lock #3 (`45/45`) | `v0 (0x80)`+ALT `1,227 B` | `483969127` | `48YNpBGAK3BaGn8P3U6nvDwXPrmQuMSUjFw9UMWZkRpT5nXmdxA7ZqCzifRKDCTEXBUCLrZsdbyvve2udmThqE5B` (`186,178 CU`, 0 new NFT rent, Holosol claimed) |
| Holosol Prefund #1 | `0.005 SOL` | `483967992` | `3Mny7HUyKNn8QDCgPcTWi45mYALpwAU5HkWYV6M3hCHsbNPJakNFEvcyUFPQPRjt9EXjrN6Ag6DGyWUz6J8qYGge` |
| Holosol Prefund #2 | `0.002 SOL` | `483968559` | `31QszR8DbUUN8YXcGT8DHPpwCbZXGmYENcsgBj8wzzQLYsoAeR4nApYinXjAyEspodHzdkEqam38JJhzrV6kexn7` |
| Holosol Prefund #3 | `0.100 SOL` | `483969296` | `d7YT51RBwyCE5vFmE1JLXijLnmusts9UU17wHAy4HHBnypVMerog97r3RcSDKGcCeKQyD3A8hg8svN2G2J8mFFq` |

Live fix applied in place to `holosol-xyz` (`etag: fc8014e7db713b9b895d6f239821faa1970c8fa65d0e82a680eadff3eb65744a`): upgraded all 3 `getTransaction` calls to `maxSupportedTransactionVersion: 1` and added `solana-rpc.publicnode.com` + `api.mainnet.solana.com` before `api.mainnet-beta.solana.com`.

---

## 5. Honest Runtime & Ecosystem Limitations

1. **Agave 4.5 `MAX_INSTRUCTION_TRACE_LENGTH = 64`:** Still hard-capped at `64` total top-level + CPI instructions per tx (`SIMD-0268` only raised nesting *depth* 4 → 8). Brand-new pool creation stays in one-time idempotent `Tx 1` (`Tag 2`, zero swap); cold-wallet dual-new `SOL -> USDC 45/45` uses `FLAG_SKIP_POS_METADATA (0x80)` (`324,984 CU` `err: null`).
2. **Browser `0x81` wallet support:** Phantom, Solflare, and Backpack do not yet accept raw SIMD-0385 `0x81` wires via Wallet Standard; they transparently route via `v0 (0x80)` + ALT `signAllTransactions` (`<= 1,232 B`). Native `0x81` is used automatically whenever a wallet advertises `solana:signAndSendTransactionV1` (or via raw wire export).
3. **Upstream `holosol-iaas` git sync:** Mirror the `maxSupportedTransactionVersion: 1` + fallback RPC patch from `scratch/holosol-xyz-live/worker.js.patched` into upstream `site/src/x402.ts` before deploying from git again.
4. **Token-2022 `MetadataPointer` ecosystem gap:** Jupiter v2 & RugCheck ignore external `MetadataPointer` PDAs and read embedded `TokenMetadata` TLV only (`t22-metadata-lab/REPORT.md`).
