"use client";

import { useEffect, useMemo, useState } from "react";
import { formatPercent } from "@/lib/format";
import {
  evaluateDividendSafety,
  type DividendSafetyLevel,
} from "@/lib/dividend-safety";
import type { DividendHistoryResponse, Market } from "@/lib/types";

const historyCache = new Map<string, DividendHistoryResponse>();

const LEVEL_STYLES: Record<DividendSafetyLevel, string> = {
  excellent: "border-emerald-200 bg-emerald-50 text-emerald-800",
  stable: "border-hairline bg-subtle text-ink-secondary",
  caution: "border-amber-200 bg-amber-50 text-amber-900",
  risk: "border-rose-200 bg-loss-bg text-loss",
};

interface DividendSafetySectionProps {
  symbol: string;
  market: Market;
}

/**
 * Dividend safety card (shared by holdings and watchlist detail modals).
 * Evaluates up to ~10 years of ex-dividend history: consecutive increase years,
 * cut history and growth rate. Payout ratio / FCF coverage are not available
 * from the public chart API, so this is a history-based indicator only.
 */
export function DividendSafetySection({
  symbol,
  market,
}: DividendSafetySectionProps) {
  const cacheKey = `${market}|${symbol.trim().toUpperCase()}`;
  const supported = market !== "FUND" && symbol.trim().length > 0;
  const [fetched, setFetched] = useState<{
    key: string;
    data: DividendHistoryResponse | null;
    failed: boolean;
  } | null>(null);

  useEffect(() => {
    if (!supported || historyCache.has(cacheKey)) return;
    const controller = new AbortController();
    fetch(
      `/api/dividend-history?symbol=${encodeURIComponent(symbol)}&market=${market}`,
      { signal: controller.signal },
    )
      .then(async (res) => {
        const body = (await res.json()) as DividendHistoryResponse;
        if (!res.ok || body.status === "error") {
          setFetched({ key: cacheKey, data: null, failed: true });
          return;
        }
        historyCache.set(cacheKey, body);
        setFetched({ key: cacheKey, data: body, failed: false });
      })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === "AbortError") return;
        setFetched({ key: cacheKey, data: null, failed: true });
      });
    return () => controller.abort();
  }, [cacheKey, supported, symbol, market]);

  const data =
    historyCache.get(cacheKey) ??
    (fetched && fetched.key === cacheKey ? fetched.data : null);
  const failed = fetched?.key === cacheKey && fetched.failed;

  const result = useMemo(
    () => (data ? evaluateDividendSafety(data.events) : null),
    [data],
  );

  if (!supported) return null;

  const maxTotal = result
    ? Math.max(...result.years.map((y) => y.total), 0)
    : 0;
  const recentYears = result ? result.years.slice(-8) : [];

  return (
    <div
      className="mt-3 rounded-xl border border-hairline bg-subtle/40 p-3 text-xs"
      data-testid="dividend-safety"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-semibold text-ink-secondary">配当の安全性（履歴ベース）</h4>
        {result && (
          <span
            className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${LEVEL_STYLES[result.level]}`}
          >
            {result.label}・スコア {result.score}
          </span>
        )}
      </div>

      {!data && !failed && (
        <p className="mt-2 text-ink-muted">配当履歴を取得中...</p>
      )}
      {failed && (
        <p className="mt-2 text-ink-muted">配当履歴を取得できませんでした。</p>
      )}
      {data && !result && (
        <p className="mt-2 text-ink-muted">
          {data.message ?? "判定できる配当実績がありません。"}
        </p>
      )}

      {result && (
        <>
          <div className="tabular-nums mt-2 grid grid-cols-3 gap-2 rounded-lg bg-subtle/60 p-2.5">
            <div>
              <div className="text-[10px] text-ink-muted">連続増配</div>
              <div className="mt-0.5 font-semibold text-ink">
                {result.consecutiveIncreaseYears}年
              </div>
            </div>
            <div>
              <div className="text-[10px] text-ink-muted">減配回数</div>
              <div
                className={`mt-0.5 font-semibold ${
                  result.cutCount > 0 ? "text-loss" : "text-ink"
                }`}
              >
                {result.cutCount}回
              </div>
            </div>
            <div>
              <div className="text-[10px] text-ink-muted">年平均増配率</div>
              <div className="mt-0.5 font-semibold text-ink">
                {result.cagr !== null ? formatPercent(result.cagr) : "—"}
              </div>
            </div>
          </div>

          {recentYears.length > 0 && maxTotal > 0 && (
            <div
              className="mt-3 flex h-14 items-end gap-1.5"
              role="img"
              aria-label="年間配当（1株）の推移"
            >
              {recentYears.map((y) => (
                <div
                  key={y.year}
                  className="flex min-w-0 flex-1 flex-col items-center justify-end gap-0.5"
                  title={`${y.year}年: ${y.total.toFixed(2)}（${y.count}回）`}
                >
                  <div
                    className="w-full rounded-t-xs bg-brand/70"
                    style={{ height: `${Math.max(4, (y.total / maxTotal) * 40)}px` }}
                  />
                  <span className="text-[9px] text-ink-muted">
                    {String(y.year).slice(2)}
                  </span>
                </div>
              ))}
            </div>
          )}

          {result.reasons.length > 0 && (
            <ul className="mt-2 list-inside list-disc space-y-0.5 text-[11px] text-ink-secondary">
              {result.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-[10px] text-ink-muted">
            ※ 配当性向・フリーCFカバー率は取得対象外です。権利落ち実績の年別合計から判定した参考指標です。
          </p>
        </>
      )}
    </div>
  );
}
