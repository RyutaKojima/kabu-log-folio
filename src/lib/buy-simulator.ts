import { getEstimatedDividendTaxRate } from "./format";
import type {
  AccountType,
  Currency,
  Market,
  NisaQuotaConfig,
  ShareholderBenefit,
  Trade,
} from "./types";

export const NISA_ANNUAL_GROWTH_LIMIT = 2_400_000;
export const NISA_ANNUAL_TSUMITATE_LIMIT = 1_200_000;
export const NISA_ANNUAL_TOTAL_LIMIT = 3_600_000;

export interface NisaAnnualRemaining {
  growthRemainingJpy: number;
  tsumitateRemainingJpy: number;
  totalRemainingJpy: number;
}

/**
 * Mirrors AnalyticsView's annual NISA quota calculation so purchase simulation
 * uses identical remaining capacity figures.
 */
export function computeCurrentYearNisaRemaining(
  trades: Trade[],
  nisaConfig: NisaQuotaConfig,
  targetYear: number,
): NisaAnnualRemaining {
  const yearPrefix = String(targetYear);
  let tradesAnnualGrowthJpy = 0;
  let tradesAnnualTsumitateJpy = 0;

  for (const t of trades) {
    if (t.side !== "BUY" || !t.tradeDate.startsWith(yearPrefix)) continue;
    if (t.accountType === "NISA_GROWTH") {
      tradesAnnualGrowthJpy += t.settlementAmountJpy;
    } else if (t.accountType === "NISA_TSUMITATE") {
      tradesAnnualTsumitateJpy += t.settlementAmountJpy;
    }
  }

  const annualGrowthUsed =
    typeof nisaConfig.manualAnnualGrowthJpy === "number"
      ? nisaConfig.manualAnnualGrowthJpy
      : Math.round(tradesAnnualGrowthJpy);
  const annualTsumitateUsed =
    typeof nisaConfig.manualAnnualTsumitateJpy === "number"
      ? nisaConfig.manualAnnualTsumitateJpy
      : Math.round(tradesAnnualTsumitateJpy);
  const annualTotalUsed = annualGrowthUsed + annualTsumitateUsed;

  return {
    growthRemainingJpy: Math.max(0, NISA_ANNUAL_GROWTH_LIMIT - annualGrowthUsed),
    tsumitateRemainingJpy: Math.max(
      0,
      NISA_ANNUAL_TSUMITATE_LIMIT - annualTsumitateUsed,
    ),
    totalRemainingJpy: Math.max(0, NISA_ANNUAL_TOTAL_LIMIT - annualTotalUsed),
  };
}

export interface BuySimulationInput {
  mode: "add" | "new";
  inputMode: "quantity" | "budget";
  market: Market;
  currency: Currency;
  priceUnit?: number;
  accountType: AccountType;
  currentQuantity: number;
  currentAvgCost: number;
  currentAvgFxRate?: number;
  currentPrice: number;
  addQuantity: number;
  budgetJpy: number;
  simPrice: number;
  simFxRate: number;
  annualDividendPerShare: number;
  benefit?: ShareholderBenefit;
  portfolioTotalValueJpy: number;
  sectorCurrentValueJpy: number;
  portfolioAnnualDividendNetJpy: number;
  nisaAnnualGrowthRemainingJpy: number;
  nisaAnnualTsumitateRemainingJpy: number;
  nisaAnnualTotalRemainingJpy: number;
}

export interface BuySimulationResult {
  effectiveAddQuantity: number;
  purchaseCostNative: number;
  purchaseCostJpy: number;
  afterQuantity: number;
  afterAvgCostNative: number;
  avgCostChangeRatio: number | null;
  afterCostJpy: number;
  afterMarketValueJpy: number;
  beforePnlRatio: number | null;
  afterPnlRatio: number | null;
  breakevenGainNeededRatio: number | null;
  addedAnnualDividendNetJpy: number;
  afterAnnualDividendNetJpy: number;
  beforeYocNet: number | null;
  afterYocNet: number | null;
  beforeWeight: number;
  afterWeight: number;
  beforeSectorWeight: number;
  afterSectorWeight: number;
  afterPortfolioAnnualDividendNetJpy: number;
  nisaRemainingAfterJpy: number | null;
  nisaOverflowJpy: number;
  yutaiNewlyUnlocked: boolean;
}

/**
 * Simulates adding to an existing holding ("add") or initiating a new position ("new")
 * with quantity or JPY budget input, including dividend, weight, NISA quota, and
 * shareholder benefit unlock impacts.
 */
export function simulatePurchase(
  input: BuySimulationInput,
): BuySimulationResult {
  const unitDivisor =
    input.priceUnit && input.priceUnit > 0
      ? input.priceUnit
      : input.market === "FUND"
        ? 10000
        : 1;
  const fx =
    input.currency === "USD" &&
    Number.isFinite(input.simFxRate) &&
    input.simFxRate > 0
      ? input.simFxRate
      : 1;
  const existingFx =
    input.currency === "USD"
      ? input.currentAvgFxRate &&
        Number.isFinite(input.currentAvgFxRate) &&
        input.currentAvgFxRate > 0
        ? input.currentAvgFxRate
        : fx
      : 1;

  const curQty =
    input.mode === "add" &&
    Number.isFinite(input.currentQuantity) &&
    input.currentQuantity > 0
      ? input.currentQuantity
      : 0;
  const curAvgCost =
    curQty > 0 && Number.isFinite(input.currentAvgCost) && input.currentAvgCost > 0
      ? input.currentAvgCost
      : 0;
  const curPrice =
    Number.isFinite(input.currentPrice) && input.currentPrice > 0
      ? input.currentPrice
      : 0;
  const simPrice =
    Number.isFinite(input.simPrice) && input.simPrice > 0
      ? input.simPrice
      : curPrice;

  let effectiveAddQuantity = 0;
  if (input.inputMode === "budget") {
    const budgetJpy =
      Number.isFinite(input.budgetJpy) && input.budgetJpy > 0
        ? input.budgetJpy
        : 0;
    const budgetNative = input.currency === "USD" ? budgetJpy / fx : budgetJpy;
    effectiveAddQuantity =
      simPrice > 0 ? Math.floor((budgetNative * unitDivisor) / simPrice) : 0;
  } else {
    const rawQty =
      Number.isFinite(input.addQuantity) && input.addQuantity > 0
        ? input.addQuantity
        : 0;
    effectiveAddQuantity = Math.floor(rawQty);
  }

  const purchaseCostNative =
    simPrice > 0 ? (simPrice * effectiveAddQuantity) / unitDivisor : 0;
  const purchaseCostJpy = purchaseCostNative * fx;

  const existingCostNative = (curAvgCost * curQty) / unitDivisor;
  const existingCostJpy = existingCostNative * existingFx;
  const existingMarketValueJpy = ((curPrice * curQty) / unitDivisor) * fx;

  const afterQuantity = curQty + effectiveAddQuantity;
  const afterCostNative = existingCostNative + purchaseCostNative;
  const afterAvgCostNative =
    afterQuantity > 0 ? (afterCostNative * unitDivisor) / afterQuantity : 0;
  const avgCostChangeRatio =
    curQty > 0 && curAvgCost > 0 && effectiveAddQuantity > 0
      ? (afterAvgCostNative - curAvgCost) / curAvgCost
      : null;

  const afterCostJpy = existingCostJpy + purchaseCostJpy;
  const afterMarketValueJpy =
    existingMarketValueJpy + ((curPrice * effectiveAddQuantity) / unitDivisor) * fx;

  const beforePnlRatio =
    curQty > 0 && existingCostJpy > 0
      ? (existingMarketValueJpy - existingCostJpy) / existingCostJpy
      : null;
  const afterPnlRatio =
    afterQuantity > 0 && afterCostJpy > 0
      ? (afterMarketValueJpy - afterCostJpy) / afterCostJpy
      : null;

  // Gain needed from current price to reach average cost (in JPY terms when FX differs)
  const breakevenGainNeededRatio =
    afterQuantity > 0 && curPrice > 0 && afterAvgCostNative > curPrice
      ? (afterAvgCostNative - curPrice) / curPrice
      : afterQuantity > 0 && curPrice > 0
        ? 0
        : null;

  const annualDivPerShare =
    Number.isFinite(input.annualDividendPerShare) &&
    input.annualDividendPerShare > 0
      ? input.annualDividendPerShare
      : 0;
  const taxRate = getEstimatedDividendTaxRate(input.market, input.accountType);

  const existingAnnualDivNetJpy =
    ((annualDivPerShare * curQty) / unitDivisor) * (1 - taxRate) * fx;
  const addedAnnualDividendNetJpy =
    ((annualDivPerShare * effectiveAddQuantity) / unitDivisor) *
    (1 - taxRate) *
    fx;
  const afterAnnualDividendNetJpy =
    existingAnnualDivNetJpy + addedAnnualDividendNetJpy;

  const beforeYocNet =
    curQty > 0 && existingCostJpy > 0 && annualDivPerShare > 0
      ? existingAnnualDivNetJpy / existingCostJpy
      : null;
  const afterYocNet =
    afterQuantity > 0 && afterCostJpy > 0 && annualDivPerShare > 0
      ? afterAnnualDividendNetJpy / afterCostJpy
      : null;

  const basePortfolioTotal = Math.max(0, input.portfolioTotalValueJpy);
  const afterPortfolioTotal = basePortfolioTotal + purchaseCostJpy;
  const beforeWeight =
    basePortfolioTotal > 0 ? existingMarketValueJpy / basePortfolioTotal : 0;
  const afterWeight =
    afterPortfolioTotal > 0
      ? (existingMarketValueJpy + purchaseCostJpy) / afterPortfolioTotal
      : 0;

  const baseSectorValue = Math.max(0, input.sectorCurrentValueJpy);
  const beforeSectorWeight =
    basePortfolioTotal > 0 ? baseSectorValue / basePortfolioTotal : 0;
  const afterSectorWeight =
    afterPortfolioTotal > 0
      ? (baseSectorValue + purchaseCostJpy) / afterPortfolioTotal
      : 0;

  const afterPortfolioAnnualDividendNetJpy =
    Math.max(0, input.portfolioAnnualDividendNetJpy) + addedAnnualDividendNetJpy;

  let nisaRemainingAfterJpy: number | null = null;
  let nisaOverflowJpy = 0;
  if (input.accountType === "NISA_GROWTH") {
    const cap = Math.min(
      Math.max(0, input.nisaAnnualGrowthRemainingJpy),
      Math.max(0, input.nisaAnnualTotalRemainingJpy),
    );
    const diff = cap - purchaseCostJpy;
    nisaRemainingAfterJpy = Math.max(0, Math.round(diff));
    nisaOverflowJpy = diff < 0 ? Math.round(-diff) : 0;
  } else if (input.accountType === "NISA_TSUMITATE") {
    const cap = Math.min(
      Math.max(0, input.nisaAnnualTsumitateRemainingJpy),
      Math.max(0, input.nisaAnnualTotalRemainingJpy),
    );
    const diff = cap - purchaseCostJpy;
    nisaRemainingAfterJpy = Math.max(0, Math.round(diff));
    nisaOverflowJpy = diff < 0 ? Math.round(-diff) : 0;
  }

  const minShares = input.benefit?.minShares ?? 0;
  const yutaiNewlyUnlocked =
    input.market === "JP" &&
    minShares > 0 &&
    curQty < minShares &&
    afterQuantity >= minShares;

  return {
    effectiveAddQuantity,
    purchaseCostNative,
    purchaseCostJpy,
    afterQuantity,
    afterAvgCostNative,
    avgCostChangeRatio,
    afterCostJpy,
    afterMarketValueJpy,
    beforePnlRatio,
    afterPnlRatio,
    breakevenGainNeededRatio,
    addedAnnualDividendNetJpy,
    afterAnnualDividendNetJpy,
    beforeYocNet,
    afterYocNet,
    beforeWeight,
    afterWeight,
    beforeSectorWeight,
    afterSectorWeight,
    afterPortfolioAnnualDividendNetJpy,
    nisaRemainingAfterJpy,
    nisaOverflowJpy,
    yutaiNewlyUnlocked,
  };
}
