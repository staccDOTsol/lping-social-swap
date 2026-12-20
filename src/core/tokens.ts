// Verified live Solana tokens & 12Nqk2jy...WNm2 Orca Whirlpool dynamic fee tiers.
// All addresses verified directly on Solana mainnet (2026-12-20).

export interface TokenInfo {
  symbol: string;
  name: string;
  mint: string;
  decimals: number;
  tokenProgram: "spl" | "token22";
  color: string;
  badge?: string;
}

export interface OrcaTierConfig {
  id: string;
  label: string;
  config: string;
  feeTier: string;
  feeTierIndex: number;
  tickSpacing: number;
  isAdaptive: boolean;
  baseFeeBps: number; // e.g. 100 = 1.00%, 30 = 0.30%
  protocolFeeBpsOfLp: number; // 1 = 0.01% of LP fee (12Nq default!)
  permissionless: boolean;
  poolCountHint: number;
}

export const POPULAR_TOKENS: readonly TokenInfo[] = [
  {
    symbol: "SOL",
    name: "Wrapped SOL",
    mint: "So11111111111111111111111111111111111111112",
    decimals: 9,
    tokenProgram: "spl",
    color: "#9945ff",
  },
  {
    symbol: "USDC",
    name: "USD Coin",
    mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    decimals: 6,
    tokenProgram: "spl",
    color: "#2775ca",
  },
  {
    symbol: "USDT",
    name: "Tether USD",
    mint: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
    decimals: 6,
    tokenProgram: "spl",
    color: "#26a17b",
  },
  {
    symbol: "JUP",
    name: "Jupiter",
    mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
    decimals: 6,
    tokenProgram: "spl",
    color: "#c7f284",
  },
  {
    symbol: "BONK",
    name: "Bonk",
    mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    decimals: 5,
    tokenProgram: "spl",
    color: "#f9a602",
  },
  {
    symbol: "toroSOL",
    name: "toroSOL (T22)",
    mint: "Gmd2K22WVRjhMH7eFfAWNa2y782zKSgHcgd8Gd457Mzt",
    decimals: 9,
    tokenProgram: "token22",
    color: "#ff6b35",
    badge: "T22",
  },
  {
    symbol: "WIF",
    name: "dogwifhat",
    mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
    decimals: 6,
    tokenProgram: "spl",
    color: "#d4a373",
  },
  {
    symbol: "RAY",
    name: "Raydium",
    mint: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R",
    decimals: 6,
    tokenProgram: "spl",
    color: "#52d1dc",
  },
  {
    symbol: "ORCA",
    name: "Orca",
    mint: "orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE",
    decimals: 6,
    tokenProgram: "spl",
    color: "#ffd15c",
  },
];

// Real live permissionless AdaptiveFeeTiers verified on Solana mainnet (2026-12-20):
// every WhirlpoolsConfig confirmed disc [157,20,49,224,217,87,193,254] &
// fee_authority == 12Nqk2jyA3XNe3rPxAaLFixytmohnMrBfCsdwrCfWNm2 (382/384 configs).
export const VERIFIED_12NQ_TIERS: readonly OrcaTierConfig[] = [
  {
    id: "adaptive-12y-1032",
    label: "Adaptive 1.00% · ts128",
    config: "12yTE48QR6bGK4EMcyY8XsARbX1TRTEbwHYSuuxR1Hp8",
    feeTier: "6assHYd5438D91RXfMUrETNqGHmcbfzFCJsBjHmbkeu9",
    feeTierIndex: 1032,
    tickSpacing: 128,
    isAdaptive: true,
    baseFeeBps: 100,
    protocolFeeBpsOfLp: 1,
    permissionless: true,
    poolCountHint: 32,
  },
  {
    id: "adaptive-12y-1008",
    label: "Adaptive 0.05% · ts8",
    config: "12yTE48QR6bGK4EMcyY8XsARbX1TRTEbwHYSuuxR1Hp8",
    feeTier: "B9jGHi5zdTf32QBjwtuD7NcwiJcDbFuLssthUWrPo4TV",
    feeTierIndex: 1008,
    tickSpacing: 8,
    isAdaptive: true,
    baseFeeBps: 5,
    protocolFeeBpsOfLp: 1,
    permissionless: true,
    poolCountHint: 0,
  },
  {
    id: "adaptive-12y-1064",
    label: "Adaptive 0.30% · ts64",
    config: "12yTE48QR6bGK4EMcyY8XsARbX1TRTEbwHYSuuxR1Hp8",
    feeTier: "AtPZM3iLpqBTfzCgPmk4cXyykqPyPkqEG91ZxrSJLJTG",
    feeTierIndex: 1064,
    tickSpacing: 64,
    isAdaptive: true,
    baseFeeBps: 30,
    protocolFeeBpsOfLp: 1,
    permissionless: true,
    poolCountHint: 0,
  },
  {
    id: "adaptive-19z-1280",
    label: "Adaptive 1.00% · ts256",
    config: "19zArjWikZJL3eLS6ouvFrY4bwrX9KmrmQWCLHtSLU8",
    feeTier: "Bq4ubErHc1FxCr1AFW2FEBxTTH6eVd1WztEeAPxJzpXL",
    feeTierIndex: 1280,
    tickSpacing: 256,
    isAdaptive: true,
    baseFeeBps: 100,
    protocolFeeBpsOfLp: 1,
    permissionless: true,
    poolCountHint: 33,
  },
  {
    id: "adaptive-rth-1280",
    label: "Adaptive 1.00% · ts256",
    config: "RTHQ6Q3ri1p9Ymis9wWw3uUfLJe1Pb8LFg5Ktqkcgav",
    feeTier: "BfToayBxbPEbbmCEpENYgLE58LvwkPzcdbTZbbUeSQFP",
    feeTierIndex: 1280,
    tickSpacing: 256,
    isAdaptive: true,
    baseFeeBps: 100,
    protocolFeeBpsOfLp: 1,
    permissionless: true,
    poolCountHint: 10,
  },
  {
    id: "adaptive-2fj-1280",
    label: "Adaptive 1.00% · ts256",
    config: "2fJmWJM58A6SyjGJGBr8xwBNeJ6UCqEtVPfdKSSVqngR",
    feeTier: "Cvy98Yrzv9p54ia4m9CssQ3fWcCkwYkKYPdDbE4xgSC9",
    feeTierIndex: 1280,
    tickSpacing: 256,
    isAdaptive: true,
    baseFeeBps: 100,
    protocolFeeBpsOfLp: 1,
    permissionless: true,
    poolCountHint: 8,
  },
];

export const DEFAULT_TIER = VERIFIED_12NQ_TIERS[0];

export function findToken(mintOrSymbol: string): TokenInfo | undefined {
  const q = mintOrSymbol.trim();
  return (
    POPULAR_TOKENS.find((t) => t.mint === q) ??
    POPULAR_TOKENS.find((t) => t.symbol.toLowerCase() === q.toLowerCase())
  );
}
