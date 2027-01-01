import {
  readResponseBytesWithLimit,
  readResponseTextWithLimit,
  safeUpstreamFetch,
} from "./api-security";
import {
  findFundPresetByCode,
  isValidJpFundCode,
  parseToushinCsvNavPoints,
} from "./fund-nav";
import {
  filterPointsByRange,
  type PriceHistoryLookback,
} from "./price-series";
import { decodeCsvBytes } from "./sbi-csv-parser";
import type { PriceHistoryRange, PricePoint } from "./types";

const UA =
  "Mozilla/5.0 (compatible; KabuLogFolio/1.0; +https://github.com/RyutaKojima/kabu-log-folio)";
const MAX_FUND_RESPONSE_BYTES = 2 * 1024 * 1024;

async function fetchTextWithTimeout(
  url: string,
  options: { timeoutMs?: number; revalidate?: number; decodeShiftJis?: boolean } = {},
): Promise<{ ok: boolean; text: string }> {
  const timeoutMs = options.timeoutMs ?? 6000;
  try {
    const res = await safeUpstreamFetch(url, {
      timeoutMs,
      headers: {
        "User-Agent": UA,
        Accept: "text/csv,text/html,application/json,*/*",
      },
      revalidate: options.revalidate ?? 3600,
    });
    if (!res.ok) return { ok: false, text: "" };
    if (options.decodeShiftJis) {
      const buf = await readResponseBytesWithLimit(res, MAX_FUND_RESPONSE_BYTES);
      const decoded = decodeCsvBytes(buf);
      return { ok: true, text: decoded.text };
    }
    return {
      ok: true,
      text: await readResponseTextWithLimit(res, MAX_FUND_RESPONSE_BYTES),
    };
  } catch {
    return { ok: false, text: "" };
  }
}

async function fetchToushinAssociationNavSeries(
  fundCode: string,
): Promise<PricePoint[]> {
  const clean = fundCode.trim().toUpperCase();
  if (!isValidJpFundCode(clean)) return [];

  const preset = findFundPresetByCode(clean);
  const candidateUrls: string[] = [];
  if (preset?.isinCd) {
    candidateUrls.push(
      `https://toushin-lib.fwg.ne.jp/FdsWeb/FDST030000/csv-file-download?isinCd=${encodeURIComponent(preset.isinCd)}&associFundCd=${encodeURIComponent(clean)}`,
    );
  }
  candidateUrls.push(
    `https://toushin-lib.fwg.ne.jp/FdsWeb/FDST030000/csv-file-download?associFundCd=${encodeURIComponent(clean)}`,
  );

  for (const url of candidateUrls) {
    const res = await fetchTextWithTimeout(url, {
      timeoutMs: 6000,
      revalidate: 3600,
      decodeShiftJis: true,
    });
    if (!res.ok || !res.text) continue;
    const points = parseToushinCsvNavPoints(res.text);
    if (points.length >= 2) {
      return points;
    }
  }

  return [];
}

async function fetchYahooJpFundLatestQuote(fundCode: string): Promise<{
  price?: number;
  prevClose?: number;
  marketTime?: string;
} | null> {
  const clean = fundCode.trim().toUpperCase();
  if (!isValidJpFundCode(clean)) return null;

  const res = await fetchTextWithTimeout(
    `https://finance.yahoo.co.jp/quote/${encodeURIComponent(clean)}`,
    { timeoutMs: 5500, revalidate: 1800 },
  );
  if (!res.ok || !res.text) return null;

  const match = res.text.match(
    /window\.__PRELOADED_STATE__\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/,
  );
  if (!match) return null;

  try {
    const state = JSON.parse(match[1]) as {
      mainFundPriceBoard?: {
        fundPrices?: {
          price?: string;
          changePrice?: string;
          updateDate?: string;
        };
      };
    };
    const fp = state.mainFundPriceBoard?.fundPrices;
    if (!fp?.price) return null;
    const price = Number(fp.price.replace(/[,¥円\s]/g, ""));
    if (!Number.isFinite(price) || price <= 0) return null;

    let prevClose: number | undefined;
    if (fp.changePrice) {
      const delta = Number(fp.changePrice.replace(/[,¥円+\s]/g, "").replace(/−/g, "-"));
      if (Number.isFinite(delta) && price - delta > 0) {
        prevClose = Math.round(price - delta);
      }
    }

    let marketTime: string | undefined;
    if (fp.updateDate) {
      const dm = fp.updateDate.match(/(\d{4})[./年-](\d{1,2})[./月-](\d{1,2})/);
      if (dm) {
        marketTime = `${dm[1]}-${dm[2].padStart(2, "0")}-${dm[3].padStart(2, "0")}T00:00:00+09:00`;
      }
    }

    return {
      price: Math.round(price),
      prevClose,
      marketTime,
    };
  } catch {
    return null;
  }
}

async function fetchYahooChartFundSeries(
  fundCode: string,
  range: PriceHistoryRange,
): Promise<PricePoint[]> {
  const yfRange =
    range === "3m"
      ? "3mo"
      : range === "6m"
        ? "6mo"
        : range === "1y"
          ? "1y"
          : range === "3y"
            ? "3y"
            : "5y";
  const yfInterval = range === "3y" || range === "all" ? "1wk" : "1d";
  const res = await fetchTextWithTimeout(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      `${fundCode.trim().toUpperCase()}.T`,
    )}?range=${yfRange}&interval=${yfInterval}&includePrePost=false`,
    { timeoutMs: 5500, revalidate: 3600 },
  );
  if (!res.ok || !res.text) return [];
  try {
    const json = JSON.parse(res.text) as {
      chart?: {
        result?: Array<{
          timestamp?: number[];
          indicators?: { quote?: Array<{ close?: Array<number | null> }> };
        }>;
      };
    };
    const r = json.chart?.result?.[0];
    const ts = r?.timestamp;
    const closes = r?.indicators?.quote?.[0]?.close;
    if (!ts || !closes || ts.length === 0) return [];
    const byDate = new Map<string, PricePoint>();
    for (let i = 0; i < ts.length; i += 1) {
      const c = closes[i];
      if (typeof c !== "number" || !Number.isFinite(c) || c <= 0) continue;
      const d = new Date(ts[i] * 1000);
      const iso = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
      byDate.set(iso, { date: iso, close: Math.round(c) });
    }
    return Array.from(byDate.values()).sort((a, b) =>
      a.date.localeCompare(b.date),
    );
  } catch {
    return [];
  }
}

export async function fetchFundNavHistory(
  fundCode: string,
  range: PriceHistoryRange,
  lookback?: PriceHistoryLookback,
): Promise<PricePoint[]> {
  const clean = fundCode.trim().toUpperCase();
  if (!isValidJpFundCode(clean)) return [];

  const csvPoints = await fetchToushinAssociationNavSeries(clean);
  if (csvPoints.length >= 2) {
    if (range === "all") {
      if (!lookback || lookback === "max") {
        return csvPoints;
      }
      const years = lookback === "10y" ? 10 : 5;
      const latestIso = csvPoints[csvPoints.length - 1].date;
      const [y, m, d] = latestIso.split("-").map(Number);
      const cutoff = new Date(Date.UTC(y - years, (m || 1) - 1, d || 1));
      const cutoffIso = `${cutoff.getUTCFullYear()}-${String(cutoff.getUTCMonth() + 1).padStart(2, "0")}-${String(cutoff.getUTCDate()).padStart(2, "0")}`;
      const filtered = csvPoints.filter((p) => p.date >= cutoffIso);
      return filtered.length >= 2 ? filtered : csvPoints;
    }
    return filterPointsByRange(csvPoints, range);
  }

  return fetchYahooChartFundSeries(clean, range);
}

export async function fetchFundLatestQuote(fundCode: string): Promise<{
  ok: boolean;
  price?: number;
  prevClose?: number;
  marketTime?: string;
  error?: string;
}> {
  const clean = fundCode.trim().toUpperCase();
  if (!isValidJpFundCode(clean)) {
    return { ok: false, error: "無効なファンドコードです（8桁英数字）" };
  }

  const csvPoints = await fetchToushinAssociationNavSeries(clean);
  if (csvPoints.length >= 1) {
    const latest = csvPoints[csvPoints.length - 1];
    const prev = csvPoints.length >= 2 ? csvPoints[csvPoints.length - 2] : undefined;
    return {
      ok: true,
      price: latest.close,
      prevClose: prev?.close,
      marketTime: `${latest.date}T00:00:00+09:00`,
    };
  }

  const yfQuote = await fetchYahooJpFundLatestQuote(clean);
  if (yfQuote && typeof yfQuote.price === "number") {
    return {
      ok: true,
      price: yfQuote.price,
      prevClose: yfQuote.prevClose,
      marketTime: yfQuote.marketTime,
    };
  }

  return {
    ok: false,
    error: "基準価額の自動取得に失敗しました",
  };
}
