import {
  ACCOUNT_LABELS,
  getDividendSymbolKey,
  getEstimatedDividendTaxRate,
} from "./format";
import type {
  AccountType,
  DividendForecast,
  Holding,
  Market,
  ShareholderBenefit,
  WatchlistItem,
} from "./types";

export interface DividendHoldingRowInput {
  holding: Holding;
  symbolKey: string;
  forecast?: DividendForecast;
  annualPerShare: number;
  paymentMonths: number[];
  annualGrossJpy: number;
  annualNetJpy: number;
}

export interface DividendSlice {
  key: string;
  label: string;
  annualNetJpy: number;
  annualGrossJpy: number;
  shareNet: number;
  shareGross: number;
  count: number;
  sector?: string;
}

export interface DividendConcentrationWarning {
  code: "top1_high" | "top3_high" | "sector_high" | "currency_high";
  label: string;
  detail: string;
}

export interface DividendPortfolioAnalysis {
  totalAnnualNetJpy: number;
  totalAnnualGrossJpy: number;
  bySymbol: DividendSlice[];
  bySector: DividendSlice[];
  byCurrency: DividendSlice[];
  byAccount: DividendSlice[];
  top1Share: number;
  top3Share: number;
  top5Share: number;
  topSectorName: string | null;
  topSectorShare: number;
  hhi: number; // 0..10000 based on net dividend share by symbol
  concentrationLevel: "diversified" | "moderate" | "concentrated";
  warnings: DividendConcentrationWarning[];
}

function finalizeSlices(
  map: Map<
    string,
    { label: string; net: number; gross: number; count: number; sector?: string }
  >,
  totalNet: number,
  totalGross: number,
): DividendSlice[] {
  return Array.from(map.entries())
    .map(([key, v]) => ({
      key,
      label: v.label,
      annualNetJpy: v.net,
      annualGrossJpy: v.gross,
      shareNet: totalNet > 0 ? v.net / totalNet : 0,
      shareGross: totalGross > 0 ? v.gross / totalGross : 0,
      count: v.count,
      sector: v.sector,
    }))
    .sort((a, b) => b.annualNetJpy - a.annualNetJpy);
}

/**
 * Analyzes annual dividend composition across 4 axes (symbol, sector, currency, account)
 * and diagnoses dividend concentration risk using top-N shares and HHI.
 */
export function analyzeDividendPortfolio(
  rows: DividendHoldingRowInput[],
): DividendPortfolioAnalysis {
  const symbolMap = new Map<
    string,
    { label: string; net: number; gross: number; count: number; sector?: string }
  >();
  const sectorMap = new Map<
    string,
    { label: string; net: number; gross: number; count: number }
  >();
  const currencyMap = new Map<
    string,
    { label: string; net: number; gross: number; count: number }
  >();
  const accountMap = new Map<
    string,
    { label: string; net: number; gross: number; count: number }
  >();

  let totalNet = 0;
  let totalGross = 0;

  for (const row of rows) {
    if (row.annualNetJpy <= 0 && row.annualGrossJpy <= 0) continue;
    totalNet += row.annualNetJpy;
    totalGross += row.annualGrossJpy;

    const symKey = row.symbolKey;
    const symLabel =
      row.holding.market !== "FUND" && row.holding.symbol.trim()
        ? `${row.holding.symbol} ${row.holding.name}`
        : row.holding.name;
    const sectorName = row.holding.sector?.trim() || "未分類";

    const prevSym = symbolMap.get(symKey);
    if (prevSym) {
      prevSym.net += row.annualNetJpy;
      prevSym.gross += row.annualGrossJpy;
      prevSym.count += 1;
      if (!prevSym.sector && row.holding.sector?.trim()) {
        prevSym.sector = row.holding.sector.trim();
      }
    } else {
      symbolMap.set(symKey, {
        label: symLabel,
        net: row.annualNetJpy,
        gross: row.annualGrossJpy,
        count: 1,
        sector: sectorName,
      });
    }

    const prevSec = sectorMap.get(sectorName);
    if (prevSec) {
      prevSec.net += row.annualNetJpy;
      prevSec.gross += row.annualGrossJpy;
      prevSec.count += 1;
    } else {
      sectorMap.set(sectorName, {
        label: sectorName,
        net: row.annualNetJpy,
        gross: row.annualGrossJpy,
        count: 1,
      });
    }

    const curKey = row.holding.currency;
    const curLabel = curKey === "USD" ? "米ドル (USD)" : "日本円 (JPY)";
    const prevCur = currencyMap.get(curKey);
    if (prevCur) {
      prevCur.net += row.annualNetJpy;
      prevCur.gross += row.annualGrossJpy;
      prevCur.count += 1;
    } else {
      currencyMap.set(curKey, {
        label: curLabel,
        net: row.annualNetJpy,
        gross: row.annualGrossJpy,
        count: 1,
      });
    }

    const accKey = row.holding.accountType;
    const prevAcc = accountMap.get(accKey);
    if (prevAcc) {
      prevAcc.net += row.annualNetJpy;
      prevAcc.gross += row.annualGrossJpy;
      prevAcc.count += 1;
    } else {
      accountMap.set(accKey, {
        label: ACCOUNT_LABELS[accKey],
        net: row.annualNetJpy,
        gross: row.annualGrossJpy,
        count: 1,
      });
    }
  }

  const bySymbol = finalizeSlices(symbolMap, totalNet, totalGross);
  const bySector = finalizeSlices(sectorMap, totalNet, totalGross);
  const byCurrency = finalizeSlices(currencyMap, totalNet, totalGross);
  const byAccount = finalizeSlices(accountMap, totalNet, totalGross);

  const top1Share = bySymbol[0]?.shareNet ?? 0;
  const top3Share = bySymbol
    .slice(0, 3)
    .reduce((sum, s) => sum + s.shareNet, 0);
  const top5Share = bySymbol
    .slice(0, 5)
    .reduce((sum, s) => sum + s.shareNet, 0);

  const topSectorSlice = bySector.find((s) => s.key !== "未分類") ?? bySector[0];
  const topSectorName = topSectorSlice?.label ?? null;
  const topSectorShare = topSectorSlice?.shareNet ?? 0;

  const hhi = Math.round(
    bySymbol.reduce((sum, s) => sum + (s.shareNet * 100) ** 2, 0),
  );

  const concentrationLevel: DividendPortfolioAnalysis["concentrationLevel"] =
    hhi >= 2500 || top1Share >= 0.3
      ? "concentrated"
      : hhi >= 1500 || top1Share >= 0.2
        ? "moderate"
        : "diversified";

  const warnings: DividendConcentrationWarning[] = [];
  if (totalNet > 0) {
    if (top1Share >= 0.25 && bySymbol[0]) {
      warnings.push({
        code: "top1_high",
        label: "単一銘柄集中",
        detail: `${bySymbol[0].label} が配当全体の ${(top1Share * 100).toFixed(1)}% を占めています`,
      });
    }
    if (bySymbol.length >= 4 && top3Share >= 0.6) {
      warnings.push({
        code: "top3_high",
        label: "上位3銘柄集中",
        detail: `上位3銘柄で配当全体の ${(top3Share * 100).toFixed(1)}% を占めています`,
      });
    }
    if (topSectorSlice && topSectorShare >= 0.35 && topSectorSlice.key !== "未分類") {
      warnings.push({
        code: "sector_high",
        label: "セクター偏り",
        detail: `${topSectorSlice.label} セクターが配当全体の ${(topSectorShare * 100).toFixed(1)}% を占めています`,
      });
    }
    if (byCurrency[0] && byCurrency[0].shareNet >= 0.8 && byCurrency.length > 0) {
      warnings.push({
        code: "currency_high",
        label: "通貨偏り",
        detail: `${byCurrency[0].label} が配当全体の ${(byCurrency[0].shareNet * 100).toFixed(1)}% を占めています`,
      });
    }
  }

  return {
    totalAnnualNetJpy: totalNet,
    totalAnnualGrossJpy: totalGross,
    bySymbol,
    bySector,
    byCurrency,
    byAccount,
    top1Share,
    top3Share,
    top5Share,
    topSectorName,
    topSectorShare,
    hhi,
    concentrationLevel,
    warnings,
  };
}

export interface DividendCutSimulationResult {
  beforeAnnualNetJpy: number;
  afterAnnualNetJpy: number;
  annualDropJpy: number;
  monthlyDropJpy: number;
  dropRatio: number;
}

export function simulateDividendCut(
  bySymbol: DividendSlice[],
  params: { mode: "symbol" | "sector"; targetKey: string; cutRate: number },
): DividendCutSimulationResult {
  const beforeAnnualNetJpy = bySymbol.reduce(
    (sum, s) => sum + s.annualNetJpy,
    0,
  );
  const clampedCut = Math.max(0, Math.min(1, params.cutRate));

  let affectedAnnual = 0;
  for (const s of bySymbol) {
    if (params.mode === "symbol" && s.key === params.targetKey) {
      affectedAnnual += s.annualNetJpy;
    } else if (
      params.mode === "sector" &&
      (s.sector ?? "未分類") === params.targetKey
    ) {
      affectedAnnual += s.annualNetJpy;
    }
  }

  const annualDropJpy = affectedAnnual * clampedCut;
  const afterAnnualNetJpy = Math.max(0, beforeAnnualNetJpy - annualDropJpy);
  return {
    beforeAnnualNetJpy,
    afterAnnualNetJpy,
    annualDropJpy,
    monthlyDropJpy: annualDropJpy / 12,
    dropRatio: beforeAnnualNetJpy > 0 ? annualDropJpy / beforeAnnualNetJpy : 0,
  };
}

/**
 * Shifts Japanese stock payment months back by 3 months to approximate rights-vesting months,
 * matching `events-calendar.ts`. US stocks and funds remain on their payment months.
 */
export function deriveDividendRightsMonths(
  paymentMonths: number[],
  market: Market,
  monthlyAmounts?: Record<number, number>,
): { months: number[]; weights: Map<number, number> } {
  const validPayment = Array.from(
    new Set(paymentMonths.filter((m) => Number.isInteger(m) && m >= 1 && m <= 12)),
  ).sort((a, b) => a - b);
  const weights = new Map<number, number>();
  if (validPayment.length === 0) {
    return { months: [], weights };
  }

  let customSum = 0;
  let allHaveCustom = Boolean(monthlyAmounts);
  if (monthlyAmounts) {
    for (const pm of validPayment) {
      const amt = monthlyAmounts[pm];
      if (typeof amt === "number" && Number.isFinite(amt) && amt > 0) {
        customSum += amt;
      } else {
        allHaveCustom = false;
      }
    }
  }

  const outMonthsSet = new Set<number>();
  for (const pm of validPayment) {
    const rm = market === "JP" ? ((pm - 1 + 9) % 12) + 1 : pm;
    const w =
      allHaveCustom && customSum > 0 && monthlyAmounts
        ? monthlyAmounts[pm] / customSum
        : 1 / validPayment.length;
    outMonthsSet.add(rm);
    weights.set(rm, (weights.get(rm) ?? 0) + w);
  }

  return {
    months: Array.from(outMonthsSet).sort((a, b) => a - b),
    weights,
  };
}

export interface RightsMonthItem {
  key: string;
  symbolKey: string;
  symbol: string;
  name: string;
  kind: "dividend" | "yutai";
  accountType?: AccountType;
  amountJpy: number;
  detail?: string;
}

export interface RightsMonthBucket {
  month: number;
  dividendJpy: number;
  yutaiValueJpy: number;
  yutaiCount: number;
  amountJpy: number; // dividendJpy + yutaiValueJpy
  items: RightsMonthItem[];
}

export function buildRightsMonthCalendar(params: {
  rows: DividendHoldingRowInput[];
  shareholderBenefits: Record<string, ShareholderBenefit>;
  taxMode: "net" | "gross";
}): { buckets: RightsMonthBucket[]; maxAmount: number; totalAmount: number } {
  const { rows, shareholderBenefits, taxMode } = params;
  const buckets: RightsMonthBucket[] = Array.from({ length: 12 }, (_, idx) => ({
    month: idx + 1,
    dividendJpy: 0,
    yutaiValueJpy: 0,
    yutaiCount: 0,
    amountJpy: 0,
    items: [],
  }));

  for (const row of rows) {
    const annual = taxMode === "net" ? row.annualNetJpy : row.annualGrossJpy;
    if (annual <= 0 || row.paymentMonths.length === 0) continue;
    const { months, weights } = deriveDividendRightsMonths(
      row.paymentMonths,
      row.holding.market,
      row.forecast?.monthlyAmounts,
    );
    for (const m of months) {
      const w = weights.get(m) ?? 1 / months.length;
      const amt = annual * w;
      const bucket = buckets[m - 1];
      bucket.dividendJpy += amt;
      bucket.amountJpy += amt;
      bucket.items.push({
        key: `div-${row.holding.id}-${m}`,
        symbolKey: row.symbolKey,
        symbol: row.holding.symbol || "投信",
        name: row.holding.name,
        kind: "dividend",
        accountType: row.holding.accountType,
        amountJpy: amt,
      });
    }
  }

  // Deduplicate JP yutai benefits by symbolKey across accounts
  const seenYutai = new Set<string>();
  for (const row of rows) {
    if (row.holding.market !== "JP") continue;
    if (seenYutai.has(row.symbolKey)) continue;
    const benefit = shareholderBenefits[row.symbolKey];
    if (!benefit || !benefit.rightsMonths || benefit.rightsMonths.length === 0) {
      continue;
    }
    seenYutai.add(row.symbolKey);
    const validMonths = Array.from(
      new Set(
        benefit.rightsMonths.filter((m) => Number.isInteger(m) && m >= 1 && m <= 12),
      ),
    );
    if (validMonths.length === 0) continue;
    const perMonthValue =
      benefit.annualValueJpy > 0 ? benefit.annualValueJpy / validMonths.length : 0;

    for (const m of validMonths) {
      const bucket = buckets[m - 1];
      bucket.yutaiCount += 1;
      bucket.yutaiValueJpy += perMonthValue;
      bucket.amountJpy += perMonthValue;
      bucket.items.push({
        key: `yutai-${row.symbolKey}-${m}`,
        symbolKey: row.symbolKey,
        symbol: row.holding.symbol,
        name: row.holding.name,
        kind: "yutai",
        amountJpy: perMonthValue,
        detail: benefit.description,
      });
    }
  }

  for (const b of buckets) {
    b.items.sort((a, bItem) => {
      if (a.kind !== bItem.kind) return a.kind === "dividend" ? -1 : 1;
      return bItem.amountJpy - a.amountJpy;
    });
  }

  const maxAmount = Math.max(...buckets.map((b) => b.amountJpy), 0);
  const totalAmount = buckets.reduce((sum, b) => sum + b.amountJpy, 0);
  return { buckets, maxAmount, totalAmount };
}

export interface ThinMonthsResult {
  averageMonthlyJpy: number;
  thinThresholdJpy: number;
  thinMonths: number[]; // amount < 50% of average (includes 0)
  zeroMonths: number[]; // amount === 0
}

export function detectThinMonths(
  buckets: Array<{ month: number; amountJpy: number }>,
): ThinMonthsResult {
  const total = buckets.reduce((sum, b) => sum + Math.max(0, b.amountJpy), 0);
  if (total <= 0) {
    return {
      averageMonthlyJpy: 0,
      thinThresholdJpy: 0,
      thinMonths: [],
      zeroMonths: [],
    };
  }
  const averageMonthlyJpy = total / 12;
  const thinThresholdJpy = averageMonthlyJpy * 0.5;
  const thinMonths: number[] = [];
  const zeroMonths: number[] = [];
  for (const b of buckets) {
    const val = Math.max(0, b.amountJpy);
    if (val === 0) {
      zeroMonths.push(b.month);
      thinMonths.push(b.month);
    } else if (val < thinThresholdJpy) {
      thinMonths.push(b.month);
    }
  }
  return { averageMonthlyJpy, thinThresholdJpy, thinMonths, zeroMonths };
}

export interface WatchlistMonthCandidate {
  symbolKey: string;
  symbol: string;
  name: string;
  market: Market;
  matchReason: "dividend" | "yutai" | "both";
  alreadyHeld: boolean;
  dividendYieldNet: number | null;
  totalYieldNet: number | null;
  annualBenefitJpy: number;
}

export function findWatchlistCandidatesForMonth(params: {
  month: number;
  basis: "payment" | "rights";
  watchlist: WatchlistItem[];
  dividendForecasts: Record<string, DividendForecast>;
  shareholderBenefits: Record<string, ShareholderBenefit>;
  usdJpyRate: number;
  heldSymbolKeys: Set<string>;
}): WatchlistMonthCandidate[] {
  const {
    month,
    basis,
    watchlist,
    dividendForecasts,
    shareholderBenefits,
    usdJpyRate,
    heldSymbolKeys,
  } = params;
  const fxFallback = usdJpyRate > 0 ? usdJpyRate : 150;
  const candidates: WatchlistMonthCandidate[] = [];

  for (const w of watchlist) {
    const key = getDividendSymbolKey(w);
    const fc = dividendForecasts[key];
    const benefit = w.market === "JP" ? shareholderBenefits[key] : undefined;

    let matchesDividend = false;
    if (fc && !fc.noDividend && fc.annualDividendPerShare > 0 && fc.paymentMonths.length > 0) {
      if (basis === "payment") {
        matchesDividend = fc.paymentMonths.includes(month);
      } else {
        matchesDividend = deriveDividendRightsMonths(
          fc.paymentMonths,
          w.market,
        ).months.includes(month);
      }
    }

    const matchesYutai =
      basis === "rights" &&
      Boolean(benefit && benefit.rightsMonths.includes(month));

    if (!matchesDividend && !matchesYutai) continue;

    const divPerShare =
      typeof w.annualDividendPerShare === "number" && w.annualDividendPerShare > 0
        ? w.annualDividendPerShare
        : fc && !fc.noDividend && fc.annualDividendPerShare > 0
          ? fc.annualDividendPerShare
          : 0;
    const price =
      typeof w.currentPrice === "number" && w.currentPrice > 0
        ? w.currentPrice
        : 0;
    const taxRate = getEstimatedDividendTaxRate(w.market, "SPECIFIC");
    const dividendYieldNet =
      price > 0 && divPerShare > 0 ? (divPerShare / price) * (1 - taxRate) : null;

    const annualBenefitJpy =
      benefit && benefit.annualValueJpy > 0 ? benefit.annualValueJpy : 0;
    const refShares =
      benefit?.minShares && benefit.minShares > 0 ? benefit.minShares : 100;
    const fx = w.currency === "USD" ? fxFallback : 1;
    const refValueJpy = price > 0 ? price * refShares * fx : 0;
    const benefitYield =
      refValueJpy > 0 && annualBenefitJpy > 0
        ? annualBenefitJpy / refValueJpy
        : 0;
    const totalYieldNet =
      dividendYieldNet !== null || benefitYield > 0
        ? (dividendYieldNet ?? 0) + benefitYield
        : null;

    candidates.push({
      symbolKey: key,
      symbol: w.symbol,
      name: w.name,
      market: w.market,
      matchReason:
        matchesDividend && matchesYutai
          ? "both"
          : matchesYutai
            ? "yutai"
            : "dividend",
      alreadyHeld: heldSymbolKeys.has(key),
      dividendYieldNet,
      totalYieldNet,
      annualBenefitJpy,
    });
  }

  return candidates.sort(
    (a, b) => (b.totalYieldNet ?? -1) - (a.totalYieldNet ?? -1),
  );
}
