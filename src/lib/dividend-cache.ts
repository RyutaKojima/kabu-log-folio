import { getOwnRecordValue } from "./backup-validation";
import { formatDateJP } from "./format";
import type { AutoDividendInfoItem, DividendForecast, Market } from "./types";

export const DIVIDEND_CACHE_TTL_DAYS = 7;
export const DIVIDEND_CACHE_TTL_MS =
  DIVIDEND_CACHE_TTL_DAYS * 24 * 60 * 60 * 1000;

function parseForecastTimestampMs(
  forecast: Pick<DividendForecast, "fetchedAt" | "updatedAt">,
): number | null {
  const raw = forecast.fetchedAt ?? forecast.updatedAt;
  if (!raw) return null;
  const isoCandidate = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? `${raw}T00:00:00Z`
    : raw;
  const ms = Date.parse(isoCandidate);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Returns true if an auto-fetched dividend forecast is missing or older than 7 days.
 * Manual and sample forecasts never expire automatically.
 */
export function isAutoForecastExpired(
  forecast: DividendForecast | undefined,
  nowMs = Date.now(),
): boolean {
  if (!forecast) return true;
  if (forecast.source !== "auto") return false;
  const ts = parseForecastTimestampMs(forecast);
  if (ts === null) return true;
  return nowMs - ts >= DIVIDEND_CACHE_TTL_MS;
}

/**
 * Converts an API dividend response item ("ok" or "no_dividend") into a
 * DividendForecast record stamped with fetchedAt for 7-day TTL caching.
 */
export function buildAutoForecastFromApi(
  item: AutoDividendInfoItem,
  now = new Date(),
): DividendForecast | null {
  const symbol = item.symbol.trim().toUpperCase();
  if (!symbol) return null;

  const todayIso = now.toISOString().slice(0, 10);
  const fetchedAt = now.toISOString();
  const currency = item.currency ?? (item.market === "US" ? "USD" : "JPY");

  if (item.status === "no_dividend") {
    return {
      symbol,
      annualDividendPerShare: 0,
      currency,
      paymentMonths: [],
      note: item.message ?? "直近1年間の配当実績なし（無配）",
      source: "auto",
      sourceLabel: item.sourceLabel ?? "Yahoo Finance (無配確認)",
      noDividend: true,
      fetchedAt,
      updatedAt: todayIso,
    };
  }

  if (
    item.status !== "ok" ||
    typeof item.annualDividendPerShare !== "number" ||
    item.annualDividendPerShare <= 0
  ) {
    return null;
  }

  const exInfo = item.latestExDate
    ? `最新権利落ち ${formatDateJP(item.latestExDate)}`
    : "";
  const countInfo =
    item.paymentCount && item.paymentCount > 0
      ? `直近1年実績 ${item.paymentCount}回合計`
      : "直近1年実績ベース";
  const jpNote = item.market === "JP" ? "・支払月は権利落ち+3ヶ月目安" : "";

  const paymentMonths =
    item.paymentMonths && item.paymentMonths.length > 0
      ? item.paymentMonths
      : item.market === "US"
        ? [3, 6, 9, 12]
        : [6, 12];

  let monthlyAmounts: Record<number, number> | undefined;
  if (item.monthlyAmounts && Object.keys(item.monthlyAmounts).length > 0) {
    monthlyAmounts = { ...item.monthlyAmounts };
  } else if (item.recentEvents && item.recentEvents.length > 0) {
    const computed: Record<number, number> = {};
    for (const ev of item.recentEvents) {
      const exMonth = Number(ev.date.slice(5, 7));
      if (!Number.isInteger(exMonth) || exMonth < 1 || exMonth > 12) continue;
      const payMonth =
        item.market === "JP" ? ((exMonth - 1 + 3) % 12) + 1 : exMonth;
      computed[payMonth] = (computed[payMonth] ?? 0) + ev.amount;
    }
    if (Object.keys(computed).length > 0) {
      monthlyAmounts = computed;
    }
  }

  return {
    symbol,
    annualDividendPerShare: item.annualDividendPerShare,
    currency,
    paymentMonths,
    monthlyAmounts,
    note: [countInfo, exInfo].filter(Boolean).join(" / ") + jpNote,
    source: "auto",
    sourceLabel: item.sourceLabel ?? "Yahoo Finance (直近1年実績)",
    noDividend: false,
    fetchedAt,
    updatedAt: todayIso,
  };
}

export interface AutoFetchTargetSelection {
  targetsToFetch: Array<{ symbol: string; market: Market }>;
  missingCount: number;
  expiredCount: number;
}

/**
 * Selects JP/US stock targets that either have no cached forecast yet or whose
 * auto-fetched cache has exceeded the 7-day TTL, excluding symbols already attempted
 * during the current mount.
 */
export function selectAutoFetchTargets(
  allTargets: Array<{ symbol: string; market: Market }>,
  forecasts: Record<string, DividendForecast>,
  attemptedSymbols: Set<string>,
  nowMs = Date.now(),
): AutoFetchTargetSelection {
  const targetsToFetch: Array<{ symbol: string; market: Market }> = [];
  let missingCount = 0;
  let expiredCount = 0;

  for (const target of allTargets) {
    const key = target.symbol.trim().toUpperCase();
    if (!key || attemptedSymbols.has(key)) continue;

    const existing = getOwnRecordValue(forecasts, key);
    if (!existing) {
      targetsToFetch.push(target);
      missingCount += 1;
    } else if (isAutoForecastExpired(existing, nowMs)) {
      targetsToFetch.push(target);
      expiredCount += 1;
    }
  }

  return { targetsToFetch, missingCount, expiredCount };
}
