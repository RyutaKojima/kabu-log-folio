"use client";

import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import {
  buildUpcomingCalendarEvents,
  type CalendarEventKind,
  type UpcomingCalendarEvent,
} from "@/lib/events-calendar";
import { formatDateJP, getDividendSymbolKey } from "@/lib/format";
import { usePortfolio } from "@/lib/portfolio-context";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";
import type {
  CalendarEventApiItem,
  CalendarEventsApiResponse,
  Market,
} from "@/lib/types";

const CLIENT_BOOT_TODAY_ISO =
  typeof window !== "undefined" ? new Date().toISOString().slice(0, 10) : "2026-04-01";
const noopSubscribe = () => () => {};

type TypeFilter = "ALL" | CalendarEventKind;
type ScopeFilter = "ALL" | "HOLDING" | "WATCHLIST";

const KIND_META: Record<
  CalendarEventKind,
  { label: string; badgeClass: string }
> = {
  EARNINGS: {
    label: "決算発表",
    badgeClass: "border-indigo-200 bg-indigo-50 text-indigo-800",
  },
  EX_DIVIDEND: {
    label: "配当権利",
    badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-800",
  },
  YUTAI_RIGHTS: {
    label: "株主優待",
    badgeClass: "border-amber-200 bg-amber-50 text-amber-800",
  },
};

function formatMonthHeading(ym: string): string {
  const [y, m] = ym.split("-");
  return `${y}年${Number(m)}月`;
}

function formatCountdownLabel(daysUntil: number): string {
  if (daysUntil === 0) return "本日";
  if (daysUntil === 1) return "明日";
  return `あと${daysUntil}日`;
}

export function EventsCalendarCard() {
  const {
    holdings,
    watchlist,
    dividendForecasts,
    shareholderBenefits,
    symbolEvents,
    upsertSymbolEvent,
    deleteSymbolEvent,
  } = usePortfolio();

  const todayIso = useSyncExternalStore(
    noopSubscribe,
    () => CLIENT_BOOT_TODAY_ISO,
    () => "2026-04-01",
  );

  const [typeFilter, setTypeFilter] = useState<TypeFilter>("ALL");
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>("ALL");
  const [apiCalendarMap, setApiCalendarMap] = useState<
    Record<string, CalendarEventApiItem>
  >({});
  const [fetching, setFetching] = useState(false);
  const [fetchStatus, setFetchStatus] = useState<{
    tone: "info" | "success" | "error";
    message: string;
  } | null>(null);

  // Manual override modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [draftSymbolKey, setDraftSymbolKey] = useState("");
  const [draftEarningsDate, setDraftEarningsDate] = useState("");
  const [draftExDivDate, setDraftExDivDate] = useState("");
  const [draftMemo, setDraftMemo] = useState("");

  const closeModal = useCallback(() => setModalOpen(false), []);
  useBodyScrollLock(modalOpen, closeModal);

  const symbolChoices = useMemo(() => {
    const map = new Map<
      string,
      { symbolKey: string; symbol: string; name: string; market: Market }
    >();
    for (const h of holdings) {
      if (h.market === "FUND" || !h.symbol.trim()) continue;
      const key = getDividendSymbolKey(h);
      if (!map.has(key)) {
        map.set(key, {
          symbolKey: key,
          symbol: h.symbol,
          name: h.name,
          market: h.market,
        });
      }
    }
    for (const w of watchlist) {
      if (w.market === "FUND" || !w.symbol.trim()) continue;
      const key = getDividendSymbolKey(w);
      if (!map.has(key)) {
        map.set(key, {
          symbolKey: key,
          symbol: w.symbol,
          name: w.name,
          market: w.market,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      a.symbol.localeCompare(b.symbol),
    );
  }, [holdings, watchlist]);

  const allEvents = useMemo(
    () =>
      buildUpcomingCalendarEvents({
        holdings,
        watchlist,
        dividendForecasts,
        shareholderBenefits,
        symbolEvents,
        apiCalendarMap,
        todayIso,
        maxDaysAhead: 180,
      }),
    [
      holdings,
      watchlist,
      dividendForecasts,
      shareholderBenefits,
      symbolEvents,
      apiCalendarMap,
      todayIso,
    ],
  );

  const filteredEvents = useMemo(() => {
    return allEvents.filter((ev) => {
      if (typeFilter !== "ALL" && ev.kind !== typeFilter) return false;
      if (scopeFilter === "HOLDING" && !ev.isHolding) return false;
      if (scopeFilter === "WATCHLIST" && !ev.isWatchlist) return false;
      return true;
    });
  }, [allEvents, typeFilter, scopeFilter]);

  const groupedByMonth = useMemo(() => {
    const groups = new Map<string, UpcomingCalendarEvent[]>();
    for (const ev of filteredEvents) {
      const ym = ev.date.slice(0, 7);
      const list = groups.get(ym);
      if (list) list.push(ev);
      else groups.set(ym, [ev]);
    }
    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [filteredEvents]);

  const handleAutoFetch = async () => {
    if (symbolChoices.length === 0) {
      setFetchStatus({
        tone: "info",
        message: "取得対象の日本株・米国株がありません。",
      });
      return;
    }
    setFetching(true);
    setFetchStatus(null);
    try {
      const res = await fetch("/api/calendar-events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: symbolChoices.map((s) => ({
            symbolKey: s.symbolKey,
            symbol: s.symbol,
            market: s.market,
          })),
        }),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const json = (await res.json()) as CalendarEventsApiResponse;
      const nextMap: Record<string, CalendarEventApiItem> = {
        ...apiCalendarMap,
      };
      let okCount = 0;
      for (const item of json.results) {
        if (item.status === "ok") {
          nextMap[item.symbolKey] = item;
          okCount += 1;
        }
      }
      setApiCalendarMap(nextMap);
      setFetchStatus({
        tone: okCount > 0 ? "success" : "info",
        message:
          okCount > 0
            ? `${okCount}銘柄の予定日を更新しました（手動設定がある項目は手動を優先）。`
            : "外部APIから追加の予定日を取得できませんでした。手動登録も利用できます。",
      });
    } catch {
      setFetchStatus({
        tone: "error",
        message: "予定日の自動取得に失敗しました。",
      });
    } finally {
      setFetching(false);
    }
  };

  const openEditModal = (symbolKey?: string) => {
    const targetKey = symbolKey ?? symbolChoices[0]?.symbolKey ?? "";
    const existing = symbolEvents[targetKey];
    setDraftSymbolKey(targetKey);
    setDraftEarningsDate(existing?.nextEarningsDate ?? "");
    setDraftExDivDate(existing?.nextExDividendDate ?? "");
    setDraftMemo(existing?.memo ?? "");
    setModalOpen(true);
  };

  const handleSaveOverride = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftSymbolKey) return;
    const earn = draftEarningsDate.trim();
    const exDiv = draftExDivDate.trim();
    const memo = draftMemo.trim();
    if (!earn && !exDiv && !memo) {
      deleteSymbolEvent(draftSymbolKey);
      setModalOpen(false);
      return;
    }
    upsertSymbolEvent({
      symbolKey: draftSymbolKey,
      nextEarningsDate: earn || undefined,
      nextExDividendDate: exDiv || undefined,
      memo: memo || undefined,
      updatedAt: todayIso,
    });
    setModalOpen(false);
  };

  const handleDeleteOverride = () => {
    if (!draftSymbolKey) return;
    deleteSymbolEvent(draftSymbolKey);
    setModalOpen(false);
  };

  const nearTermCount = filteredEvents.filter((ev) => ev.daysUntil <= 7).length;

  return (
    <section className="rounded-xl border border-hairline bg-card p-4 shadow-2xs sm:p-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-bold text-ink">
              権利落ち日・決算発表日カレンダー
            </h2>
            {nearTermCount > 0 && (
              <span className="rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                7日以内 {nearTermCount}件
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-ink-muted">
            保有・ウォッチ銘柄の今後180日以内の決算・配当権利・株主優待スケジュールをまとめて確認できます（優先順位: 手動設定 &gt; 自動取得 &gt; 配当/優待から推定）。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            id="btn-fetch-calendar-events"
            onClick={() => void handleAutoFetch()}
            disabled={fetching || symbolChoices.length === 0}
            className="rounded-lg border border-brand bg-brand-soft/60 px-3 py-1.5 text-xs font-semibold text-brand transition-colors hover:bg-brand-soft disabled:opacity-50"
          >
            {fetching ? "取得中..." : "予定を自動取得"}
          </button>
          <button
            type="button"
            id="btn-add-calendar-event"
            onClick={() => openEditModal()}
            disabled={symbolChoices.length === 0}
            className="rounded-lg border border-hairline bg-card px-3 py-1.5 text-xs font-semibold text-ink-secondary transition-colors hover:bg-subtle hover:text-ink disabled:opacity-50"
          >
            + 手動で予定登録
          </button>
        </div>
      </div>

      {fetchStatus && (
        <div
          className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
            fetchStatus.tone === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : fetchStatus.tone === "error"
                ? "border-rose-200 bg-rose-50 text-rose-700"
                : "border-hairline bg-subtle/60 text-ink-secondary"
          }`}
        >
          {fetchStatus.message}
        </div>
      )}

      {/* Filter Bar */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-3">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {(
            [
              { value: "ALL", label: "すべて" },
              { value: "EARNINGS", label: "決算発表" },
              { value: "EX_DIVIDEND", label: "配当権利" },
              { value: "YUTAI_RIGHTS", label: "株主優待" },
            ] as const
          ).map((item) => (
            <button
              key={item.value}
              type="button"
              onClick={() => setTypeFilter(item.value)}
              className={`rounded-full border px-2.5 py-1 font-semibold transition-colors ${
                typeFilter === item.value
                  ? "border-brand bg-brand text-white"
                  : "border-hairline bg-subtle/50 text-ink-secondary hover:bg-subtle hover:text-ink"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="inline-flex rounded-lg border border-hairline bg-subtle p-0.5 text-[11px]">
          {(
            [
              { value: "ALL", label: "すべて" },
              { value: "HOLDING", label: "保有のみ" },
              { value: "WATCHLIST", label: "ウォッチのみ" },
            ] as const
          ).map((item) => (
            <button
              key={item.value}
              type="button"
              onClick={() => setScopeFilter(item.value)}
              className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                scopeFilter === item.value
                  ? "bg-card text-brand shadow-2xs"
                  : "text-ink-secondary hover:text-ink"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Timeline */}
      {groupedByMonth.length === 0 ? (
        <div className="mt-4 rounded-xl bg-subtle/40 p-6 text-center text-xs text-ink-muted">
          今後180日以内の該当イベントはありません。「予定を自動取得」または「手動で予定登録」で決算日・権利日を追加できます。
        </div>
      ) : (
        <div className="mt-4 space-y-5">
          {groupedByMonth.map(([ym, events]) => (
            <div key={ym}>
              <h3 className="mb-2 flex items-center gap-2 text-xs font-bold text-ink-secondary">
                <span>{formatMonthHeading(ym)}</span>
                <span className="h-px flex-1 bg-hairline" />
                <span className="tabular-nums text-[11px] font-medium text-ink-muted">
                  {events.length}件
                </span>
              </h3>
              <ul className="divide-y divide-hairline rounded-xl border border-hairline bg-card/60">
                {events.map((ev) => {
                  const meta = KIND_META[ev.kind];
                  const urgent = ev.daysUntil <= 7;
                  return (
                    <li
                      key={ev.id}
                      className="flex flex-col gap-2 px-3.5 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="tabular-nums w-24 shrink-0 font-semibold text-ink">
                          {formatDateJP(ev.date)}
                        </span>
                        <span
                          className={`tabular-nums shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                            urgent
                              ? "border-rose-300 bg-rose-50 text-rose-700"
                              : "border-hairline bg-subtle text-ink-secondary"
                          }`}
                        >
                          {formatCountdownLabel(ev.daysUntil)}
                        </span>
                        <span
                          className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${meta.badgeClass}`}
                        >
                          {meta.label}
                        </span>
                        <span className="font-mono text-[11px] font-bold text-brand">
                          {ev.symbol}
                        </span>
                        <span className="truncate font-medium text-ink">
                          {ev.name}
                        </span>
                        {ev.isHolding && (
                          <span className="rounded bg-subtle px-1.5 py-0.5 text-[10px] text-ink-secondary">
                            保有
                          </span>
                        )}
                        {ev.isWatchlist && (
                          <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] text-sky-700">
                            ウォッチ
                          </span>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center justify-between gap-2 sm:justify-end">
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] ${
                            ev.isEstimated
                              ? "border-hairline bg-subtle/70 text-ink-muted"
                              : "border-brand/30 bg-brand-soft/60 text-brand"
                          }`}
                        >
                          {ev.sourceLabel}
                        </span>
                        {ev.detail && (
                          <span className="max-w-44 truncate text-[11px] text-ink-muted">
                            {ev.detail}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditModal(ev.symbolKey)}
                          className="rounded-md border border-hairline bg-card px-2 py-0.5 text-[11px] font-medium text-ink-secondary hover:bg-subtle hover:text-ink"
                        >
                          編集
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}

      {/* Manual Override Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="calendar-event-modal-title"
          onClick={closeModal}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-hairline bg-card p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3
                id="calendar-event-modal-title"
                className="text-sm font-bold text-ink"
              >
                決算日・権利落ち日を手動設定
              </h3>
              <button
                type="button"
                onClick={closeModal}
                aria-label="閉じる"
                className="rounded-lg px-2 py-1 text-sm text-ink-muted hover:bg-subtle hover:text-ink"
              >
                ×
              </button>
            </div>

            <form onSubmit={handleSaveOverride} className="mt-4 space-y-3 text-xs">
              <label className="block space-y-1">
                <span className="font-medium text-ink-secondary">銘柄</span>
                <select
                  value={draftSymbolKey}
                  onChange={(e) => {
                    const nextKey = e.target.value;
                    setDraftSymbolKey(nextKey);
                    const ex = symbolEvents[nextKey];
                    setDraftEarningsDate(ex?.nextEarningsDate ?? "");
                    setDraftExDivDate(ex?.nextExDividendDate ?? "");
                    setDraftMemo(ex?.memo ?? "");
                  }}
                  className="w-full rounded-lg border border-hairline bg-card px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                >
                  {symbolChoices.map((s) => (
                    <option key={s.symbolKey} value={s.symbolKey}>
                      {s.symbol} {s.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="font-medium text-ink-secondary">
                  次回 決算発表予定日
                </span>
                <input
                  type="date"
                  value={draftEarningsDate}
                  onChange={(e) => setDraftEarningsDate(e.target.value)}
                  className="w-full rounded-lg border border-hairline bg-card px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-medium text-ink-secondary">
                  次回 配当権利落ち日 / 権利付き最終日
                </span>
                <input
                  type="date"
                  value={draftExDivDate}
                  onChange={(e) => setDraftExDivDate(e.target.value)}
                  className="w-full rounded-lg border border-hairline bg-card px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-medium text-ink-secondary">メモ</span>
                <input
                  type="text"
                  value={draftMemo}
                  onChange={(e) => setDraftMemo(e.target.value)}
                  placeholder="例: 本決算・増配発表に注目"
                  className="w-full rounded-lg border border-hairline bg-card px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none"
                />
              </label>

              <div className="flex items-center justify-between pt-2">
                {symbolEvents[draftSymbolKey] ? (
                  <button
                    type="button"
                    onClick={handleDeleteOverride}
                    className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                  >
                    設定を削除
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={closeModal}
                    className="rounded-lg border border-hairline bg-card px-3 py-1.5 text-xs font-semibold text-ink-secondary hover:bg-subtle"
                  >
                    キャンセル
                  </button>
                  <button
                    type="submit"
                    className="rounded-lg bg-brand px-4 py-1.5 text-xs font-semibold text-white hover:bg-brand-hover"
                  >
                    保存
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
