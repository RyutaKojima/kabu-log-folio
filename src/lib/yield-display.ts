import type { Market, ShareholderBenefit } from "./types";

export type YieldDisplayMode = "total" | "dividend";

export const YIELD_DISPLAY_STATE_KEY = "holdings.yieldDisplayMode";

export interface HoldingYieldDisplay {
  value: number;
  isTotalWithBenefit: boolean;
  tableLabel: "総合" | "配当";
  cardLabel: "優待込" | "配当";
}

export function resolveHoldingYieldDisplay({
  mode,
  dividendYieldNet,
  totalYieldNet,
  annualBenefitJpy,
}: {
  mode: YieldDisplayMode;
  dividendYieldNet: number;
  totalYieldNet: number;
  annualBenefitJpy: number;
}): HoldingYieldDisplay | null {
  if (mode === "total") {
    if (annualBenefitJpy > 0 && totalYieldNet > 0) {
      return {
        value: totalYieldNet,
        isTotalWithBenefit: true,
        tableLabel: "総合",
        cardLabel: "優待込",
      };
    }
    if (dividendYieldNet > 0) {
      return {
        value: dividendYieldNet,
        isTotalWithBenefit: false,
        tableLabel: "配当",
        cardLabel: "配当",
      };
    }
    return null;
  }

  if (dividendYieldNet > 0) {
    return {
      value: dividendYieldNet,
      isTotalWithBenefit: false,
      tableLabel: "配当",
      cardLabel: "配当",
    };
  }
  return null;
}

export interface WatchlistYieldStats {
  currentDividendYield: number | null;
  targetDividendYield: number | null;
  currentTotalYield: number | null;
  targetTotalYield: number | null;
  hasBenefitValue: boolean;
}

export function computeWatchlistYields({
  market,
  currentPrice,
  targetBuyPrice,
  annualDividendPerShare,
  benefit,
}: {
  market: Market;
  currentPrice: number | null;
  targetBuyPrice: number | null;
  annualDividendPerShare: number | null;
  benefit?: ShareholderBenefit;
}): WatchlistYieldStats {
  const cur =
    currentPrice !== null && currentPrice > 0 ? currentPrice : null;
  const target =
    targetBuyPrice !== null && targetBuyPrice > 0 ? targetBuyPrice : null;
  const div =
    annualDividendPerShare !== null && annualDividendPerShare > 0
      ? annualDividendPerShare
      : null;

  const currentDividendYield = cur !== null && div !== null ? div / cur : null;
  const targetDividendYield =
    target !== null && div !== null ? div / target : null;

  const hasBenefitValue =
    market === "JP" && Boolean(benefit && benefit.annualValueJpy > 0);
  if (!hasBenefitValue || !benefit) {
    return {
      currentDividendYield,
      targetDividendYield,
      currentTotalYield: currentDividendYield,
      targetTotalYield: targetDividendYield,
      hasBenefitValue: false,
    };
  }

  const refShares =
    benefit.minShares && benefit.minShares > 0 ? benefit.minShares : 100;
  const annualBenefit = benefit.annualValueJpy;
  const annualDivPerShare = div ?? 0;

  const currentTotalYield =
    cur !== null
      ? (annualDivPerShare * refShares + annualBenefit) / (cur * refShares)
      : null;
  const targetTotalYield =
    target !== null
      ? (annualDivPerShare * refShares + annualBenefit) / (target * refShares)
      : null;

  return {
    currentDividendYield,
    targetDividendYield,
    currentTotalYield,
    targetTotalYield,
    hasBenefitValue: true,
  };
}

export interface WatchlistYieldDisplay {
  label: "想定総合利回り" | "想定配当利回り";
  currentYield: number | null;
  targetYield: number | null;
  isTotalWithBenefit: boolean;
}

export function resolveWatchlistYieldDisplay({
  mode,
  currentDividendYield,
  targetDividendYield,
  currentTotalYield,
  targetTotalYield,
  hasBenefitValue,
}: {
  mode: YieldDisplayMode;
  currentDividendYield: number | null;
  targetDividendYield: number | null;
  currentTotalYield: number | null;
  targetTotalYield: number | null;
  hasBenefitValue: boolean;
}): WatchlistYieldDisplay {
  if (mode === "total" && hasBenefitValue) {
    return {
      label: "想定総合利回り",
      currentYield: currentTotalYield,
      targetYield: targetTotalYield,
      isTotalWithBenefit: true,
    };
  }

  return {
    label: "想定配当利回り",
    currentYield: currentDividendYield,
    targetYield: targetDividendYield,
    isTotalWithBenefit: false,
  };
}
