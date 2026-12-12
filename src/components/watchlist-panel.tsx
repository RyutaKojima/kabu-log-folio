"use client";

import { useCallback, useMemo, useState } from "react";
import {
  MARKET_LABELS,
  formatCurrency,
  formatDateJP,
  formatPercent,
} from "@/lib/format";
import { usePortfolio } from "@/lib/portfolio-context";
import type {
  AutoDividendInfoItem,
  LiveQuotesResponse,
  Market,
  SectorLookupResponse,
  WatchlistItem,
} from "@/lib/types";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";

type WatchlistSortField = "target_gap" | "yield" | "day_change" | "added";

interface WatchlistFormState {
  editingId: string | null;
  market: Market;
  symbol: string;
  name: string;
  currentPrice: string;
  targetBuyPrice: string;
  annualDividendPerShare: string;
  sector: string;
  memo: string;
}

const EMPTY_FORM: WatchlistFormState = {
  editingId: null,
  market: "JP",
  symbol: "",
  name: "",
  currentPrice: "",
  targetBuyPrice: "",
  annualDividendPerShare: "",
  sector: "",
  memo: "",
};

export interface EnrichedWatchlistItem {
  item: WatchlistItem;
  dayChangeRatio: number | null;
  targetGapRatio: number | null; // (currentPrice - targetBuyPrice) / targetBuyPrice; <= 0 means reached target!
  priceDropNeededRatio: number | null; // (targetBuyPrice - currentPrice) / currentPrice
  isReached: boolean;
  isNear: boolean; // within +5% above targetBuyPrice
  currentYield: number | null;
  targetYield: number | null;
}

export function computeWatchlistReachedCount(items: WatchlistItem[]): number {
  let count = 0;
  for (const w of items) {
    if (
      typeof w.currentPrice === "number" &&
      w.currentPrice > 0 &&
      typeof w.targetBuyPrice === "number" &&
      w.targetBuyPrice > 0 &&
      w.currentPrice <= w.targetBuyPrice
    ) {
      count += 1;
    }
  }
  return count;
}

interface WatchlistPanelProps {
  onConvertToHolding: (item: WatchlistItem) => void;
  onRefreshAllQuotes: () => void;
  isUpdatingQuotes: boolean;
}

export function WatchlistPanel({
  onConvertToHolding,
  onRefreshAllQuotes,
  isUpdatingQuotes,
}: WatchlistPanelProps) {
  const {
    watchlist,
    addWatchlistItem,
    updateWatchlistItem,
    deleteWatchlistItem,
  } = usePortfolio();

  const [marketFilter, setMarketFilter] = useState<"ALL" | Market>("ALL");
  const [onlyHighlighted, setOnlyHighlighted] = useState(false);
  const [sortField, setSortField] = useState<WatchlistSortField>("target_gap");
  const [query, setQuery] = useState("");

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<WatchlistFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupMsg, setLookupMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const closeModal = useCallback(() => {
    setModalOpen(false);
    setFormError(null);
    setLookupMsg(null);
  }, []);

  useBodyScrollLock(modalOpen, closeModal);

  const enriched = useMemo<EnrichedWatchlistItem[]>(() => {
    return watchlist.map((item) => {
      const cur =
        typeof item.currentPrice === "number" && item.currentPrice > 0
          ? item.currentPrice
          : null;
      const prev =
        typeof item.prevClose === "number" && item.prevClose > 0
          ? item.prevClose
          : null;
      const target =
        typeof item.targetBuyPrice === "number" && item.targetBuyPrice > 0
          ? item.targetBuyPrice
          : null;
      const div =
        typeof item.annualDividendPerShare === "number" &&
        item.annualDividendPerShare > 0
          ? item.annualDividendPerShare
          : null;

      const dayChangeRatio =
        cur !== null && prev !== null ? (cur - prev) / prev : null;
      const targetGapRatio =
        cur !== null && target !== null ? (cur - target) / target : null;
      const priceDropNeededRatio =
        cur !== null && target !== null ? (target - cur) / cur : null;

      const isReached = targetGapRatio !== null && targetGapRatio <= 0;
      const isNear =
        !isReached && targetGapRatio !== null && targetGapRatio <= 0.05;

      const currentYield = cur !== null && div !== null ? div / cur : null;
      const targetYield = target !== null && div !== null ? div / target : null;

      return {
        item,
        dayChangeRatio,
        targetGapRatio,
        priceDropNeededRatio,
        isReached,
        isNear,
        currentYield,
        targetYield,
      };
    });
  }, [watchlist]);

  const stats = useMemo(() => {
    let reachedCount = 0;
    let nearCount = 0;
    let yieldSum = 0;
    let yieldCount = 0;
    for (const e of enriched) {
      if (e.isReached) reachedCount += 1;
      else if (e.isNear) nearCount += 1;
      if (e.currentYield !== null) {
        yieldSum += e.currentYield;
        yieldCount += 1;
      }
    }
    return {
      total: enriched.length,
      reachedCount,
      nearCount,
      avgYield: yieldCount > 0 ? yieldSum / yieldCount : null,
    };
  }, [enriched]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = enriched.filter((e) => {
      if (marketFilter !== "ALL" && e.item.market !== marketFilter) {
        return false;
      }
      if (onlyHighlighted && !e.isReached && !e.isNear) {
        return false;
      }
      if (q) {
        const hay =
          `${e.item.symbol} ${e.item.name} ${e.item.sector ?? ""} ${e.item.memo ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return list.sort((a, b) => {
      switch (sortField) {
        case "yield":
          return (b.currentYield ?? -1) - (a.currentYield ?? -1);
        case "day_change":
          return (b.dayChangeRatio ?? -999) - (a.dayChangeRatio ?? -999);
        case "added":
          return b.item.addedAt.localeCompare(a.item.addedAt);
        case "target_gap":
        default: {
          const ga = a.targetGapRatio ?? 999;
          const gb = b.targetGapRatio ?? 999;
          return ga - gb;
        }
      }
    });
  }, [enriched, marketFilter, onlyHighlighted, query, sortField]);

  const openCreateModal = () => {
    setForm(EMPTY_FORM);
    setFormError(null);
    setLookupMsg(null);
    setModalOpen(true);
  };

  const openEditModal = (item: WatchlistItem) => {
    setForm({
      editingId: item.id,
      market: item.market,
      symbol: item.symbol,
      name: item.name,
      currentPrice:
        typeof item.currentPrice === "number" ? String(item.currentPrice) : "",
      targetBuyPrice:
        typeof item.targetBuyPrice === "number"
          ? String(item.targetBuyPrice)
          : "",
      annualDividendPerShare:
        typeof item.annualDividendPerShare === "number"
          ? String(item.annualDividendPerShare)
          : "",
      sector: item.sector ?? "",
      memo: item.memo ?? "",
    });
    setFormError(null);
    setLookupMsg(null);
    setModalOpen(true);
  };

  const handleAutoLookupSymbol = async () => {
    const sym = form.symbol.trim().toUpperCase();
    if (!sym || form.market === "FUND") {
      setLookupMsg("日本株または米国株のコード/ティッカーを入力してください。");
      return;
    }
    setLookupLoading(true);
    setLookupMsg(null);
    try {
      const [quoteRes, sectorRes, divRes] = await Promise.all([
        fetch("/api/quotes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            items: [{ symbol: sym, market: form.market }],
            includeUsdJpy: false,
          }),
        }).catch(() => null),
        fetch("/api/sector-info", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            items: [{ key: sym, symbol: sym, market: form.market }],
          }),
        }).catch(() => null),
        fetch(
          `/api/dividend-info?symbol=${encodeURIComponent(sym)}&market=${encodeURIComponent(form.market)}`,
        ).catch(() => null),
      ]);

      const quoteData = quoteRes?.ok
        ? ((await quoteRes.json()) as LiveQuotesResponse)
        : null;
      const sectorData = sectorRes?.ok
        ? ((await sectorRes.json()) as SectorLookupResponse)
        : null;
      const divData = divRes?.ok
        ? ((await divRes.json()) as AutoDividendInfoItem)
        : null;

      const qItem = quoteData?.quotes?.[0];
      const sItem = sectorData?.results?.[0];

      const filledParts: string[] = [];
      setForm((prev) => {
        const next = { ...prev, symbol: sym };
        if (sItem?.shortName && !prev.name.trim()) {
          next.name = sItem.shortName;
          filledParts.push("銘柄名");
        }
        if (qItem?.status === "ok" && typeof qItem.price === "number") {
          next.currentPrice = String(qItem.price);
          filledParts.push("現在値");
        }
        if (sItem?.sector && !prev.sector.trim()) {
          next.sector = sItem.sector;
          filledParts.push("セクター");
        }
        if (
          divData?.status === "ok" &&
          typeof divData.annualDividendPerShare === "number" &&
          !prev.annualDividendPerShare.trim()
        ) {
          next.annualDividendPerShare = String(divData.annualDividendPerShare);
          filledParts.push("予想配当");
        }
        return next;
      });

      if (filledParts.length > 0) {
        setLookupMsg(`市場データから ${filledParts.join("・")} を取得しました。`);
      } else {
        setLookupMsg(
          "該当銘柄の市場データが見つかりませんでした。手入力で登録できます。",
        );
      }
    } finally {
      setLookupLoading(false);
    }
  };

  const handleSaveForm = (e: React.FormEvent) => {
    e.preventDefault();
    const sym = form.symbol.trim().toUpperCase();
    const name = form.name.trim();
    if (!name && !sym) {
      setFormError("銘柄名または証券コードを入力してください。");
      return;
    }
    if (form.market !== "FUND" && !sym) {
      setFormError("日本株・米国株はコード/ティッカーを入力してください。");
      return;
    }

    const curNum = form.currentPrice.trim()
      ? Number(form.currentPrice)
      : undefined;
    const targetNum = form.targetBuyPrice.trim()
      ? Number(form.targetBuyPrice)
      : undefined;
    const divNum = form.annualDividendPerShare.trim()
      ? Number(form.annualDividendPerShare)
      : undefined;

    if (curNum !== undefined && (!Number.isFinite(curNum) || curNum < 0)) {
      setFormError("現在値は 0 以上の数値を入力してください。");
      return;
    }
    if (
      targetNum !== undefined &&
      (!Number.isFinite(targetNum) || targetNum <= 0)
    ) {
      setFormError("目標買値は 0 より大きい数値を入力してください。");
      return;
    }

    const todayIso = new Date().toISOString().slice(0, 10);
    const existing = form.editingId
      ? watchlist.find((w) => w.id === form.editingId)
      : undefined;

    const record: WatchlistItem = {
      id:
        form.editingId ??
        `watch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      symbol: sym,
      name: name || sym,
      market: form.market,
      currency: form.market === "US" ? "USD" : "JPY",
      currentPrice: curNum,
      prevClose: existing?.prevClose,
      targetBuyPrice: targetNum,
      annualDividendPerShare:
        divNum !== undefined && Number.isFinite(divNum) && divNum >= 0
          ? divNum
          : undefined,
      sector: form.sector.trim() || undefined,
      memo: form.memo.trim() || undefined,
      priceUpdatedAt: existing?.priceUpdatedAt,
      addedAt: existing?.addedAt ?? todayIso,
      updatedAt: todayIso,
    };

    if (form.editingId) {
      updateWatchlistItem(record);
    } else {
      addWatchlistItem(record);
    }
    closeModal();
  };

  return (
    <div className="space-y-5">
      {/* KPI Summary Strip */}
      <section className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-hairline bg-card p-4 shadow-2xs">
          <div className="text-xs font-medium text-ink-muted">
            ウォッチ銘柄数
          </div>
          <div className="tabular-nums mt-1.5 text-2xl font-bold text-ink">
            {stats.total} 銘柄
          </div>
          <div className="mt-1 text-xs text-ink-muted">
            購入検討・押し目待ちリスト
          </div>
        </div>

        <div className="rounded-xl border border-hairline bg-card p-4 shadow-2xs">
          <div className="text-xs font-medium text-ink-muted">
            目標買値シグナル
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="tabular-nums text-2xl font-bold text-gain">
              {stats.reachedCount} 件到達
            </span>
            {stats.nearCount > 0 && (
              <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">
                +5%以内 {stats.nearCount}件
              </span>
            )}
          </div>
          <div className="mt-1 text-xs text-ink-muted">
            現在値が目標買値以下の銘柄を強調表示
          </div>
        </div>

        <div className="rounded-xl border border-hairline bg-card p-4 shadow-2xs">
          <div className="text-xs font-medium text-ink-muted">
            平均想定利回り（配当設定銘柄）
          </div>
          <div className="tabular-nums mt-1.5 text-2xl font-bold text-ink">
            {stats.avgYield !== null
              ? formatPercent(stats.avgYield, false)
              : "—"}
          </div>
          <div className="mt-1 text-xs text-ink-muted">
            税引前・現在値ベース平均
          </div>
        </div>
      </section>

      {/* Filter & Action Bar */}
      <section className="rounded-xl border border-hairline bg-card p-3.5 shadow-2xs sm:p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-subtle p-1">
              {(["ALL", "JP", "US", "FUND"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMarketFilter(m)}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                    marketFilter === m
                      ? "bg-card text-ink shadow-2xs"
                      : "text-ink-secondary hover:text-ink"
                  }`}
                >
                  {m === "ALL" ? "すべて" : MARKET_LABELS[m]}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setOnlyHighlighted((prev) => !prev)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                onlyHighlighted
                  ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                  : "border-hairline bg-card text-ink-secondary hover:bg-subtle"
              }`}
            >
              目標到達・接近のみ
            </button>

            <select
              aria-label="ウォッチリスト並び替え"
              value={sortField}
              onChange={(e) =>
                setSortField(e.target.value as WatchlistSortField)
              }
              className="rounded-lg border border-hairline bg-card px-3 py-1.5 text-xs font-medium text-ink focus:border-brand focus:outline-none"
            >
              <option value="target_gap">目標買値に近い順</option>
              <option value="yield">想定利回り順</option>
              <option value="day_change">前日比順</option>
              <option value="added">登録日順</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="コード・銘柄名・メモ検索..."
              className="w-48 rounded-lg border border-hairline bg-canvas/60 px-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:bg-card focus:outline-none sm:w-56"
            />
            <button
              type="button"
              onClick={onRefreshAllQuotes}
              disabled={isUpdatingQuotes}
              className="rounded-lg border border-hairline bg-card px-3 py-1.5 text-xs font-semibold text-ink-secondary transition-colors hover:bg-subtle hover:text-ink disabled:opacity-50"
            >
              {isUpdatingQuotes ? "更新中..." : "株価更新"}
            </button>
            <button
              type="button"
              id="watchlist-add-btn"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1 rounded-lg bg-brand px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-brand-hover"
            >
              ＋ 注目銘柄を追加
            </button>
          </div>
        </div>
      </section>

      {/* Watchlist Cards */}
      {watchlist.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border-strong bg-card px-6 py-12 text-center">
          <p className="text-sm font-semibold text-ink">
            ウォッチリストに銘柄がまだありません
          </p>
          <p className="mt-1.5 text-xs text-ink-secondary">
            購入を検討している注目銘柄と狙っている指値（目標買値）を登録しておくと、買い時が一目でわかります。
          </p>
          <button
            type="button"
            onClick={openCreateModal}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover"
          >
            ＋ 最初の注目銘柄を追加
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-hairline bg-card p-10 text-center text-xs text-ink-muted">
          絞り込み条件に一致するウォッチ銘柄がありません。
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {filtered.map((entry) => {
            const { item } = entry;
            return (
              <article
                key={item.id}
                className={`flex flex-col justify-between rounded-xl border bg-card p-4 shadow-2xs transition-colors ${
                  entry.isReached
                    ? "border-emerald-300 ring-1 ring-emerald-300/50"
                    : entry.isNear
                      ? "border-amber-200"
                      : "border-hairline"
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {item.market !== "FUND" && item.symbol && (
                          <span className="font-mono text-xs font-bold text-brand">
                            {item.symbol}
                          </span>
                        )}
                        <span className="rounded bg-subtle px-1.5 py-0.5 text-[10px] font-medium text-ink-secondary">
                          {MARKET_LABELS[item.market]}
                        </span>
                        {item.sector && (
                          <span className="rounded border border-hairline px-1.5 py-0.5 text-[10px] text-ink-muted">
                            {item.sector}
                          </span>
                        )}
                        {entry.isReached && (
                          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                            目標買値到達
                          </span>
                        )}
                        {entry.isNear && (
                          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                            あと +{((entry.targetGapRatio ?? 0) * 100).toFixed(1)}%
                          </span>
                        )}
                      </div>
                      <h3 className="mt-1 truncate text-base font-bold text-ink">
                        {item.name}
                      </h3>
                    </div>

                    <div className="tabular-nums shrink-0 text-right">
                      <div className="text-base font-bold text-ink">
                        {typeof item.currentPrice === "number"
                          ? formatCurrency(item.currentPrice, item.currency)
                          : "現在値未設定"}
                      </div>
                      {entry.dayChangeRatio !== null && (
                        <div
                          className={`text-[11px] font-semibold ${
                            entry.dayChangeRatio >= 0
                              ? "text-gain"
                              : "text-loss"
                          }`}
                        >
                          前日比 {formatPercent(entry.dayChangeRatio)}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Metrics Grid */}
                  <div className="tabular-nums mt-3 grid grid-cols-3 gap-2 rounded-lg bg-subtle/60 p-2.5 text-xs">
                    <div>
                      <div className="text-[10px] text-ink-muted">目標買値</div>
                      <div className="mt-0.5 font-bold text-ink">
                        {typeof item.targetBuyPrice === "number"
                          ? formatCurrency(item.targetBuyPrice, item.currency)
                          : "未設定"}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-ink-muted">
                        目標までの乖離
                      </div>
                      <div
                        className={`mt-0.5 font-semibold ${
                          entry.isReached
                            ? "text-gain"
                            : entry.isNear
                              ? "text-amber-800"
                              : "text-ink-secondary"
                        }`}
                      >
                        {entry.priceDropNeededRatio !== null
                          ? entry.isReached
                            ? `到達 (${formatPercent(entry.targetGapRatio ?? 0)})`
                            : `${formatPercent(entry.priceDropNeededRatio)}`
                          : "—"}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[10px] text-ink-muted">
                        想定配当利回り
                      </div>
                      <div className="mt-0.5 font-semibold text-gain">
                        {entry.currentYield !== null
                          ? formatPercent(entry.currentYield, false)
                          : "—"}
                      </div>
                      {entry.targetYield !== null && (
                        <div className="text-[10px] text-ink-muted">
                          目標時 {formatPercent(entry.targetYield, false)}
                        </div>
                      )}
                    </div>
                  </div>

                  {item.memo && (
                    <p className="mt-2.5 line-clamp-2 text-xs leading-relaxed text-ink-secondary">
                      {item.memo}
                    </p>
                  )}
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-2.5 text-xs">
                  <span className="text-[10px] text-ink-muted">
                    登録 {formatDateJP(item.addedAt)}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onConvertToHolding(item)}
                      className="rounded-md bg-brand-soft px-2.5 py-1 text-[11px] font-semibold text-brand transition-colors hover:bg-brand hover:text-white"
                    >
                      保有へ登録
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(item)}
                      className="rounded-md border border-hairline px-2 py-1 text-[11px] font-medium text-ink-secondary hover:bg-subtle hover:text-ink"
                    >
                      編集
                    </button>
                    {confirmDeleteId === item.id ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            deleteWatchlistItem(item.id);
                            setConfirmDeleteId(null);
                          }}
                          className="rounded-md bg-loss px-2 py-1 text-[11px] font-semibold text-white"
                        >
                          削除確定
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded-md px-1.5 py-1 text-[11px] text-ink-muted hover:bg-subtle"
                        >
                          取消
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(item.id)}
                        className="rounded-md px-2 py-1 text-[11px] font-medium text-ink-muted hover:bg-loss-bg hover:text-loss"
                      >
                        削除
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Watchlist Add/Edit Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center overscroll-contain sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="watchlist-modal-title"
          onClick={closeModal}
        >
          <div aria-hidden="true" className="fixed inset-0 bg-ink/40" />
          <div
            className="relative z-10 isolate max-h-[90vh] w-full overflow-y-auto overscroll-contain rounded-t-2xl border border-hairline bg-card p-5 shadow-xl [backface-visibility:hidden] [transform:translateZ(0)] sm:max-w-lg sm:rounded-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h2
                id="watchlist-modal-title"
                className="text-base font-bold text-ink"
              >
                {form.editingId ? "ウォッチ銘柄を編集" : "注目銘柄をウォッチリストに追加"}
              </h2>
              <button
                type="button"
                onClick={closeModal}
                aria-label="閉じる"
                className="rounded-lg p-1 text-ink-muted hover:bg-subtle hover:text-ink"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveForm} className="mt-4 space-y-3.5 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block font-medium text-ink-secondary">
                    市場区分
                  </label>
                  <select
                    value={form.market}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        market: e.target.value as Market,
                      }))
                    }
                    className="mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                  >
                    <option value="JP">日本株 (JPY)</option>
                    <option value="US">米国株 (USD)</option>
                    <option value="FUND">投資信託 (JPY)</option>
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block font-medium text-ink-secondary">
                    コード / ティッカー
                  </label>
                  <div className="mt-1 flex gap-1.5">
                    <input
                      type="text"
                      value={form.symbol}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, symbol: e.target.value }))
                      }
                      placeholder={
                        form.market === "US"
                          ? "例: SCHD / NVDA"
                          : form.market === "JP"
                            ? "例: 8058"
                            : "任意"
                      }
                      className="min-w-0 flex-1 rounded-lg border border-hairline bg-card px-2.5 py-2 font-mono text-xs text-ink focus:border-brand focus:outline-none"
                    />
                    {form.market !== "FUND" && (
                      <button
                        type="button"
                        disabled={lookupLoading || !form.symbol.trim()}
                        onClick={() => void handleAutoLookupSymbol()}
                        className="shrink-0 rounded-lg border border-brand/30 bg-brand-soft px-3 py-2 text-xs font-semibold text-brand transition-colors hover:bg-brand hover:text-white disabled:opacity-50"
                      >
                        {lookupLoading ? "取得中..." : "銘柄情報を自動取得"}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {lookupMsg && (
                <div className="rounded-lg border border-hairline bg-subtle/70 px-3 py-2 text-[11px] text-ink-secondary">
                  {lookupMsg}
                </div>
              )}

              <div>
                <label className="block font-medium text-ink-secondary">
                  銘柄名 / ファンド名 *
                </label>
                <input
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, name: e.target.value }))
                  }
                  placeholder="例: 三菱商事"
                  className="mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block font-medium text-ink-secondary">
                    現在値 ({form.market === "US" ? "USD" : "JPY"})
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={form.currentPrice}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        currentPrice: e.target.value,
                      }))
                    }
                    placeholder="自動取得可"
                    className="tabular-nums mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-medium text-ink-secondary">
                    目標買値（指値目安）
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={form.targetBuyPrice}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        targetBuyPrice: e.target.value,
                      }))
                    }
                    placeholder="例: 2500"
                    className="tabular-nums mt-1 w-full rounded-lg border border-brand/40 bg-card px-2.5 py-2 text-xs font-semibold text-ink focus:border-brand focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-medium text-ink-secondary">
                    1株予想配当 (任意)
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={form.annualDividendPerShare}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        annualDividendPerShare: e.target.value,
                      }))
                    }
                    placeholder="利回り計算用"
                    className="tabular-nums mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-ink-secondary">
                  セクター（任意）
                </label>
                <input
                  type="text"
                  value={form.sector}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, sector: e.target.value }))
                  }
                  placeholder="例: 商社・卸売 / 半導体 / 高配当ETF"
                  className="mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-medium text-ink-secondary">
                  投資仮説・注目ポイント（任意）
                </label>
                <textarea
                  rows={3}
                  value={form.memo}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, memo: e.target.value }))
                  }
                  placeholder="例: 利回り4%ラインの2,500円割れでNISA成長投資枠にてエントリー予定。"
                  className="mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                />
              </div>

              {formError && (
                <div className="rounded-lg bg-loss-bg px-3 py-2 text-xs font-medium text-loss">
                  {formError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-hairline pt-3">
                <button
                  type="button"
                  onClick={closeModal}
                  className="rounded-lg border border-hairline px-3.5 py-2 text-xs font-semibold text-ink-secondary hover:bg-subtle"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover"
                >
                  {form.editingId ? "変更を保存" : "ウォッチリストに追加"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
