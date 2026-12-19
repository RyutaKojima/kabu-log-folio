import type {
  AccountType,
  Currency,
  Holding,
  Market,
  Trade,
  TradeSide,
} from "./types";

export const ACCOUNT_LABELS: Record<AccountType, string> = {
  SPECIFIC: "特定",
  NISA_GROWTH: "NISA成長",
  NISA_TSUMITATE: "NISAつみたて",
  NISA_LEGACY: "旧NISA",
  GENERAL: "一般",
};

export const MARKET_LABELS: Record<Market, string> = {
  JP: "日本株",
  US: "米国株",
  FUND: "投資信託",
};

export const SIDE_LABELS: Record<TradeSide, string> = {
  BUY: "買付",
  SELL: "売却",
};

const jpyFormatter = new Intl.NumberFormat("ja-JP", {
  style: "currency",
  currency: "JPY",
  maximumFractionDigits: 0,
});

const usdFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const numberFormatter = new Intl.NumberFormat("ja-JP", {
  maximumFractionDigits: 4,
});

export function formatJpy(amount: number, showSign = false): string {
  const rounded = Math.round(amount);
  const absFormatted = jpyFormatter.format(Math.abs(rounded));
  if (rounded < 0) return `−${absFormatted}`;
  if (showSign && rounded > 0) return `+${absFormatted}`;
  return absFormatted;
}

export function formatUsd(amount: number, showSign = false): string {
  const absFormatted = usdFormatter.format(Math.abs(amount));
  if (amount < 0) return `−${absFormatted}`;
  if (showSign && amount > 0) return `+${absFormatted}`;
  return absFormatted;
}

export function formatCurrency(
  amount: number,
  currency: Currency,
  showSign = false,
): string {
  return currency === "USD"
    ? formatUsd(amount, showSign)
    : formatJpy(amount, showSign);
}

export function formatPercent(ratio: number, showSign = true): string {
  const pct = ratio * 100;
  const formatted = `${Math.abs(pct).toFixed(2)}%`;
  if (pct < 0) return `−${formatted}`;
  if (showSign && pct > 0) return `+${formatted}`;
  return formatted;
}

export function formatQuantity(qty: number, market?: Market): string {
  const unit = market === "FUND" ? "口" : "株";
  return `${numberFormatter.format(qty)}${unit}`;
}

export function formatDateJP(isoDate: string): string {
  if (!isoDate) return "—";
  const parts = isoDate.split("T")[0].split("-");
  if (parts.length !== 3) return isoDate;
  return `${parts[0]}/${parts[1]}/${parts[2]}`;
}

export function formatDateTimeJP(isoDateTime: string): string {
  const date = new Date(isoDateTime);
  if (Number.isNaN(date.getTime())) return isoDateTime;
  return new Intl.DateTimeFormat("ja-JP", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function getHoldingKey(
  holding: Pick<Holding, "market" | "symbol" | "name" | "accountType">,
): string {
  if (holding.market === "FUND") {
    const normalizedName = holding.name.trim().replace(/\s+/g, " ");
    return `FUND|${normalizedName}|${holding.accountType}`;
  }
  return `${holding.symbol.toUpperCase()}|${holding.accountType}`;
}

export interface HoldingValuation {
  costNative: number;
  marketValueNative: number;
  costJpy: number;
  marketValueJpy: number;
  pnlJpy: number;
  pnlRatio: number;
  pricePnlJpy: number;
  fxPnlJpy: number;
  effectiveAvgFxRate?: number;
  hasFxBreakdown: boolean;
}

/**
 * Derives weighted-average acquisition FX rates (USD -> JPY) from BUY trades.
 * Keys include both exact holding key (`SYMBOL|ACCOUNT`) and symbol-level fallback (`SYMBOL`).
 */
export function deriveAcquisitionFxRates(trades: Trade[]): Map<string, number> {
  const accum = new Map<string, { weightedFx: number; totalUsd: number }>();

  const add = (key: string, usdAmount: number, fxRate: number) => {
    const prev = accum.get(key);
    if (prev) {
      prev.weightedFx += usdAmount * fxRate;
      prev.totalUsd += usdAmount;
    } else {
      accum.set(key, { weightedFx: usdAmount * fxRate, totalUsd: usdAmount });
    }
  };

  for (const t of trades) {
    if (
      t.currency !== "USD" ||
      t.side !== "BUY" ||
      !t.fxRate ||
      !Number.isFinite(t.fxRate) ||
      t.fxRate <= 0
    ) {
      continue;
    }
    const usdAmount = Math.max(0, t.price * t.quantity);
    if (usdAmount <= 0) continue;
    const sym = t.symbol.trim().toUpperCase();
    add(`${sym}|${t.accountType}`, usdAmount, t.fxRate);
    add(sym, usdAmount, t.fxRate);
  }

  const result = new Map<string, number>();
  for (const [key, v] of accum.entries()) {
    if (v.totalUsd > 0) {
      result.set(key, Number((v.weightedFx / v.totalUsd).toFixed(2)));
    }
  }
  return result;
}

export function getHoldingAcquisitionFxRate(
  holding: Pick<Holding, "currency" | "symbol" | "accountType" | "avgFxRate">,
  derivedFxMap?: Map<string, number>,
): { rate: number; source: "manual" | "trades" } | null {
  if (holding.currency !== "USD") return null;
  if (
    typeof holding.avgFxRate === "number" &&
    Number.isFinite(holding.avgFxRate) &&
    holding.avgFxRate > 0
  ) {
    return { rate: holding.avgFxRate, source: "manual" };
  }
  if (!derivedFxMap) return null;
  const sym = holding.symbol.trim().toUpperCase();
  const exact = derivedFxMap.get(`${sym}|${holding.accountType}`);
  if (exact && exact > 0) return { rate: exact, source: "trades" };
  const fallback = derivedFxMap.get(sym);
  if (fallback && fallback > 0) return { rate: fallback, source: "trades" };
  return null;
}

export function evaluateHolding(
  holding: Holding,
  usdJpyRate: number,
  derivedAvgFxRate?: number,
): HoldingValuation {
  const unitDivisor =
    holding.priceUnit ?? (holding.market === "FUND" ? 10000 : 1);
  const costNative = (holding.avgCost * holding.quantity) / unitDivisor;
  const marketValueNative =
    (holding.currentPrice * holding.quantity) / unitDivisor;

  if (holding.currency === "USD") {
    const acqFx =
      typeof holding.avgFxRate === "number" &&
      Number.isFinite(holding.avgFxRate) &&
      holding.avgFxRate > 0
        ? holding.avgFxRate
        : typeof derivedAvgFxRate === "number" &&
            Number.isFinite(derivedAvgFxRate) &&
            derivedAvgFxRate > 0
          ? derivedAvgFxRate
          : undefined;

    const effectiveCostFx = acqFx ?? usdJpyRate;
    const costJpy = costNative * effectiveCostFx;
    const marketValueJpy = marketValueNative * usdJpyRate;
    const pnlJpy = marketValueJpy - costJpy;
    const pnlRatio = costJpy > 0 ? pnlJpy / costJpy : 0;
    const pricePnlJpy = (marketValueNative - costNative) * usdJpyRate;
    const fxPnlJpy = acqFx ? costNative * (usdJpyRate - acqFx) : 0;

    return {
      costNative,
      marketValueNative,
      costJpy,
      marketValueJpy,
      pnlJpy,
      pnlRatio,
      pricePnlJpy,
      fxPnlJpy,
      effectiveAvgFxRate: acqFx,
      hasFxBreakdown: Boolean(acqFx),
    };
  }

  const costJpy = costNative;
  const marketValueJpy = marketValueNative;
  const pnlJpy = marketValueJpy - costJpy;
  const pnlRatio = costJpy > 0 ? pnlJpy / costJpy : 0;

  return {
    costNative,
    marketValueNative,
    costJpy,
    marketValueJpy,
    pnlJpy,
    pnlRatio,
    pricePnlJpy: pnlJpy,
    fxPnlJpy: 0,
    hasFxBreakdown: false,
  };
}

export function getDividendSymbolKey(
  item: Pick<Holding, "market" | "symbol" | "name">,
): string {
  if (item.market === "FUND") {
    return item.name.trim().replace(/\s+/g, " ");
  }
  const symbol = item.symbol.trim().normalize("NFKC").toUpperCase();
  if (item.market !== "JP") {
    return symbol;
  }

  const codePattern = /(?:^|[^0-9A-Z])([0-9][0-9A-Z]{3})(?=$|[^0-9A-Z])/;
  const symbolCode = symbol.match(codePattern)?.[1];
  if (symbolCode) return symbolCode;

  const nameCode = item.name
    .normalize("NFKC")
    .toUpperCase()
    .match(codePattern)?.[1];
  return nameCode ?? symbol;
}

export function isNisaAccount(accountType: AccountType): boolean {
  return (
    accountType === "NISA_GROWTH" ||
    accountType === "NISA_TSUMITATE" ||
    accountType === "NISA_LEGACY"
  );
}

/**
 * Estimated effective dividend withholding tax rate for JP individual investors:
 * - JP / FUND in NISA: 0%
 * - JP / FUND in taxable (SPECIFIC / GENERAL): 20.315%
 * - US in NISA: 10% (US withholding only)
 * - US in taxable: 1 - (1 - 0.10) * (1 - 0.20315) ≈ 28.2835% (before foreign tax credit)
 */
export function getEstimatedDividendTaxRate(
  market: Market,
  accountType: AccountType,
): number {
  const nisa = isNisaAccount(accountType);
  if (market === "US") {
    return nisa ? 0.1 : 1 - 0.9 * (1 - 0.20315);
  }
  return nisa ? 0 : 0.20315;
}

export interface HoldingDividendEstimate {
  annualGrossNative: number;
  annualNetNative: number;
  annualGrossJpy: number;
  annualNetJpy: number;
  yieldOnCostGross: number;
  yieldOnCostNet: number;
  yieldOnMarketGross: number;
  yieldOnMarketNet: number;
  taxRate: number;
}

export function estimateHoldingDividend(
  holding: Holding,
  annualDividendPerShare: number,
  usdJpyRate: number,
  derivedAvgFxRate?: number,
): HoldingDividendEstimate {
  const fx = holding.currency === "USD" ? usdJpyRate : 1;
  const unitDivisor =
    holding.priceUnit ?? (holding.market === "FUND" ? 10000 : 1);
  const annualGrossNative =
    (Math.max(0, annualDividendPerShare) * holding.quantity) / unitDivisor;
  const taxRate = getEstimatedDividendTaxRate(
    holding.market,
    holding.accountType,
  );
  const annualNetNative = annualGrossNative * (1 - taxRate);
  const annualGrossJpy = annualGrossNative * fx;
  const annualNetJpy = annualNetNative * fx;

  const { costJpy, marketValueJpy } = evaluateHolding(
    holding,
    usdJpyRate,
    derivedAvgFxRate,
  );
  const yieldOnCostGross = costJpy > 0 ? annualGrossJpy / costJpy : 0;
  const yieldOnCostNet = costJpy > 0 ? annualNetJpy / costJpy : 0;
  const yieldOnMarketGross =
    marketValueJpy > 0 ? annualGrossJpy / marketValueJpy : 0;
  const yieldOnMarketNet =
    marketValueJpy > 0 ? annualNetJpy / marketValueJpy : 0;

  return {
    annualGrossNative,
    annualNetNative,
    annualGrossJpy,
    annualNetJpy,
    yieldOnCostGross,
    yieldOnCostNet,
    yieldOnMarketGross,
    yieldOnMarketNet,
    taxRate,
  };
}

export function formatPaymentMonths(months: number[]): string {
  const sorted = Array.from(
    new Set(months.filter((m) => Number.isInteger(m) && m >= 1 && m <= 12)),
  ).sort((a, b) => a - b);
  if (sorted.length === 0) return "未設定";
  return sorted.map((m) => `${m}月`).join("・");
}

export const MASKED_JPY = "¥•••,•••";
export const MASKED_USD = "$•••.••";

export function formatJpyMasked(
  amount: number,
  privacyMode: boolean,
  showSign = false,
): string {
  if (privacyMode) return MASKED_JPY;
  return formatJpy(amount, showSign);
}

export function formatCurrencyMasked(
  amount: number,
  currency: Currency,
  privacyMode: boolean,
  showSign = false,
): string {
  if (privacyMode) return currency === "USD" ? MASKED_USD : MASKED_JPY;
  return formatCurrency(amount, currency, showSign);
}

export interface HoldingDayChange {
  changeNativePerUnit: number;
  changeRatio: number;
  dayChangeRatioJpy: number;
  dayPnlJpy: number;
  priceDayPnlJpy: number;
  fxDayPnlJpy: number;
  hasFxDayChange: boolean;
}

export function evaluateHoldingDayChange(
  holding: Holding,
  usdJpyRate: number,
  usdJpyPrevClose?: number | null,
): HoldingDayChange | null {
  if (
    typeof holding.prevClose !== "number" ||
    !Number.isFinite(holding.prevClose) ||
    holding.prevClose <= 0
  ) {
    return null;
  }
  const changeNativePerUnit = holding.currentPrice - holding.prevClose;
  const changeRatio = changeNativePerUnit / holding.prevClose;
  const unitDivisor =
    holding.priceUnit ?? (holding.market === "FUND" ? 10000 : 1);

  if (
    holding.currency === "USD" &&
    typeof usdJpyPrevClose === "number" &&
    Number.isFinite(usdJpyPrevClose) &&
    usdJpyPrevClose > 0
  ) {
    const prevValueNative = (holding.prevClose * holding.quantity) / unitDivisor;
    const currValueNative =
      (holding.currentPrice * holding.quantity) / unitDivisor;
    const prevValJpy = prevValueNative * usdJpyPrevClose;
    const currValJpy = currValueNative * usdJpyRate;
    const dayPnlJpy = currValJpy - prevValJpy;
    const priceDayPnlJpy =
      ((changeNativePerUnit * holding.quantity) / unitDivisor) * usdJpyRate;
    const fxDayPnlJpy = dayPnlJpy - priceDayPnlJpy;
    const dayChangeRatioJpy = prevValJpy > 0 ? dayPnlJpy / prevValJpy : changeRatio;
    return {
      changeNativePerUnit,
      changeRatio,
      dayChangeRatioJpy,
      dayPnlJpy,
      priceDayPnlJpy,
      fxDayPnlJpy,
      hasFxDayChange: true,
    };
  }

  const fx = holding.currency === "USD" ? usdJpyRate : 1;
  const priceDayPnlJpy =
    ((changeNativePerUnit * holding.quantity) / unitDivisor) * fx;
  return {
    changeNativePerUnit,
    changeRatio,
    dayChangeRatioJpy: changeRatio,
    dayPnlJpy: priceDayPnlJpy,
    priceDayPnlJpy,
    fxDayPnlJpy: 0,
    hasFxDayChange: false,
  };
}

export const TRADE_TAG_PRESETS: string[] = [
  "高配当",
  "成長投資",
  "積立",
  "押し目買い",
  "利益確定",
  "損切り",
  "リバランス",
  "長期保有",
  "優待",
];

export interface TotalYieldStats {
  dividendYieldOnMarket: number;
  dividendYieldOnCost: number;
  benefitYieldOnMarket: number;
  benefitYieldOnCost: number;
  totalAnnualIncomeJpy: number;
  totalYieldOnMarket: number;
  totalYieldOnCost: number;
}

export function calculateTotalYieldStats(params: {
  marketValueJpy: number;
  costJpy: number;
  annualDividendNetJpy: number;
  annualBenefitJpy: number;
}): TotalYieldStats {
  const mv = Math.max(0, params.marketValueJpy);
  const cost = Math.max(0, params.costJpy);
  const div = Math.max(0, params.annualDividendNetJpy);
  const benefit = Math.max(0, params.annualBenefitJpy);
  const totalAnnualIncomeJpy = div + benefit;

  return {
    dividendYieldOnMarket: mv > 0 ? div / mv : 0,
    dividendYieldOnCost: cost > 0 ? div / cost : 0,
    benefitYieldOnMarket: mv > 0 ? benefit / mv : 0,
    benefitYieldOnCost: cost > 0 ? benefit / cost : 0,
    totalAnnualIncomeJpy,
    totalYieldOnMarket: mv > 0 ? totalAnnualIncomeJpy / mv : 0,
    totalYieldOnCost: cost > 0 ? totalAnnualIncomeJpy / cost : 0,
  };
}
