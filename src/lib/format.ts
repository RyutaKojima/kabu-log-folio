import type { AccountType, Currency, Holding, Market, TradeSide } from "./types";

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
}

export function evaluateHolding(
  holding: Holding,
  usdJpyRate: number,
): HoldingValuation {
  const fx = holding.currency === "USD" ? usdJpyRate : 1;
  const unitDivisor =
    holding.priceUnit ?? (holding.market === "FUND" ? 10000 : 1);
  const costNative = (holding.avgCost * holding.quantity) / unitDivisor;
  const marketValueNative =
    (holding.currentPrice * holding.quantity) / unitDivisor;
  const costJpy = costNative * fx;
  const marketValueJpy = marketValueNative * fx;
  const pnlJpy = marketValueJpy - costJpy;
  const pnlRatio = costJpy > 0 ? pnlJpy / costJpy : 0;

  return {
    costNative,
    marketValueNative,
    costJpy,
    marketValueJpy,
    pnlJpy,
    pnlRatio,
  };
}
