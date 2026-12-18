import {
  getHoldingAcquisitionFxRate,
  getHoldingKey,
} from "./format";
import type {
  AccountType,
  Holding,
  Market,
  Trade,
} from "./types";

export interface TradePositionInput {
  market: Market;
  accountType: AccountType;
  symbol: string;
  name: string;
}

export function findMatchingHolding(
  holdings: Holding[],
  target: TradePositionInput,
): Holding | null {
  const key = getHoldingKey({
    market: target.market,
    symbol: target.symbol.trim().toUpperCase(),
    name: target.name.trim(),
    accountType: target.accountType,
  });
  return holdings.find((h) => getHoldingKey(h) === key) ?? null;
}

/**
 * Estimates pre-tax realized PnL (JPY) when selling an existing holding.
 * Uses moving-average acquisition cost and acquisition FX rate (for US stocks).
 */
export function estimateSellRealizedPnlJpy(params: {
  holding: Holding;
  sellQuantity: number;
  sellPrice: number;
  feeNative: number;
  sellFxRate: number;
  derivedFxMap?: Map<string, number>;
}): number | null {
  const {
    holding,
    sellQuantity,
    sellPrice,
    feeNative,
    sellFxRate,
    derivedFxMap,
  } = params;
  if (
    !Number.isFinite(sellQuantity) ||
    sellQuantity <= 0 ||
    !Number.isFinite(sellPrice) ||
    sellPrice < 0
  ) {
    return null;
  }

  const unitDivisor =
    holding.priceUnit ?? (holding.market === "FUND" ? 10000 : 1);
  const grossProceedsNative = (sellPrice * sellQuantity) / unitDivisor;
  const netPreTaxProceedsNative = grossProceedsNative - Math.max(0, feeNative);
  const costNative = (holding.avgCost * sellQuantity) / unitDivisor;

  if (holding.currency === "USD") {
    const fxSell = sellFxRate > 0 ? sellFxRate : 150;
    const acqFx =
      getHoldingAcquisitionFxRate(holding, derivedFxMap)?.rate ?? fxSell;
    const proceedsJpy = netPreTaxProceedsNative * fxSell;
    const costJpy = costNative * acqFx;
    return Math.round(proceedsJpy - costJpy);
  }

  return Math.round(netPreTaxProceedsNative - costNative);
}

export interface HoldingSyncOutcome {
  nextHoldings: Holding[];
  action: "created" | "updated" | "closed" | "unchanged";
  beforeQuantity?: number;
  afterQuantity?: number;
  beforeAvgCost?: number;
  afterAvgCost?: number;
}

/**
 * Applies a newly recorded BUY or SELL trade to the holdings list using
 * the Japanese brokerage moving-average cost method (総平均法に準拠した移動平均法).
 */
export function applyTradeToHoldings(
  holdings: Holding[],
  trade: Trade,
  usdJpyRate: number,
  derivedFxMap?: Map<string, number>,
): HoldingSyncOutcome {
  const existing = findMatchingHolding(holdings, trade);
  const todayIso = new Date().toISOString().slice(0, 10);
  const unitDivisor = trade.market === "FUND" ? 10000 : 1;
  const costDecimals =
    trade.currency === "USD" ? 2 : trade.market === "FUND" ? 0 : 1;

  if (trade.side === "BUY") {
    const buyFeePerUnitScaled =
      trade.quantity > 0 ? (Math.max(0, trade.fee) * unitDivisor) / trade.quantity : 0;
    const effectiveBuyUnitCost = trade.price + buyFeePerUnitScaled;

    if (!existing) {
      const created: Holding = {
        id: `manual-h-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        symbol: trade.symbol.trim().toUpperCase(),
        name: trade.name.trim(),
        market: trade.market,
        currency: trade.currency,
        accountType: trade.accountType,
        quantity: trade.quantity,
        avgCost: Number(effectiveBuyUnitCost.toFixed(costDecimals)),
        currentPrice: trade.price,
        avgFxRate:
          trade.currency === "USD" && trade.fxRate && trade.fxRate > 0
            ? Number(trade.fxRate.toFixed(2))
            : undefined,
        priceUnit: unitDivisor,
        updatedAt: todayIso,
      };
      return {
        nextHoldings: [created, ...holdings],
        action: "created",
        beforeQuantity: 0,
        afterQuantity: created.quantity,
        afterAvgCost: created.avgCost,
      };
    }

    const nextQty = Number((existing.quantity + trade.quantity).toFixed(6));
    const weightedUnitCost =
      nextQty > 0
        ? (existing.avgCost * existing.quantity +
            effectiveBuyUnitCost * trade.quantity) /
          nextQty
        : existing.avgCost;
    const nextAvgCost = Number(weightedUnitCost.toFixed(costDecimals));

    let nextAvgFx = existing.avgFxRate;
    if (trade.currency === "USD") {
      const tradeFx =
        trade.fxRate && trade.fxRate > 0 ? trade.fxRate : usdJpyRate;
      const prevAcqFx =
        getHoldingAcquisitionFxRate(existing, derivedFxMap)?.rate ?? tradeFx;
      const prevCostUsd = (existing.avgCost * existing.quantity) / unitDivisor;
      const addCostUsd =
        (effectiveBuyUnitCost * trade.quantity) / unitDivisor;
      const totalUsd = prevCostUsd + addCostUsd;
      if (totalUsd > 0) {
        nextAvgFx = Number(
          ((prevCostUsd * prevAcqFx + addCostUsd * tradeFx) / totalUsd).toFixed(
            2,
          ),
        );
      }
    }

    const updated: Holding = {
      ...existing,
      quantity: nextQty,
      avgCost: nextAvgCost,
      currentPrice:
        existing.currentPrice > 0 ? existing.currentPrice : trade.price,
      avgFxRate: nextAvgFx,
      updatedAt: todayIso,
    };

    return {
      nextHoldings: holdings.map((h) => (h.id === existing.id ? updated : h)),
      action: "updated",
      beforeQuantity: existing.quantity,
      afterQuantity: nextQty,
      beforeAvgCost: existing.avgCost,
      afterAvgCost: nextAvgCost,
    };
  }

  // SELL side
  if (!existing) {
    return {
      nextHoldings: holdings,
      action: "unchanged",
    };
  }

  const remainingQty = Number((existing.quantity - trade.quantity).toFixed(6));
  if (remainingQty <= 0) {
    return {
      nextHoldings: holdings.filter((h) => h.id !== existing.id),
      action: "closed",
      beforeQuantity: existing.quantity,
      afterQuantity: 0,
      beforeAvgCost: existing.avgCost,
      afterAvgCost: existing.avgCost,
    };
  }

  const updated: Holding = {
    ...existing,
    quantity: remainingQty,
    updatedAt: todayIso,
  };

  return {
    nextHoldings: holdings.map((h) => (h.id === existing.id ? updated : h)),
    action: "updated",
    beforeQuantity: existing.quantity,
    afterQuantity: remainingQty,
    beforeAvgCost: existing.avgCost,
    afterAvgCost: existing.avgCost,
  };
}
