"use client";

import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import {
  MARKET_LABELS,
  SIDE_LABELS,
  formatCurrency,
  formatDateJP,
  formatPaymentMonths,
  formatPercent,
  getDividendSymbolKey,
  getEstimatedDividendTaxRate,
} from "@/lib/format";
import { usePortfolio } from "@/lib/portfolio-context";
import type {
  AutoDividendInfoItem,
  LiveQuotesResponse,
  Market,
  SectorLookupResponse,
  ShareholderBenefit,
  WatchlistItem,
  YutaiLookupItem,
  YutaiLookupResponse,
} from "@/lib/types";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";
import { PullToCloseHandle, usePullToClose } from "@/lib/use-pull-to-close";
import { ExternalStockLinks } from "./external-stock-links";
import { StockPriceChart } from "./stock-price-chart";
import { YutaiSection } from "./yutai-section";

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
  symbolKey: string;
  benefit?: ShareholderBenefit;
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
    trades,
    dividendForecasts,
    symbolNotes,
    shareholderBenefits,
    privacyMode,
    dataMode,
    addWatchlistItem,
    updateWatchlistItem,
    deleteWatchlistItem,
    upsertShareholderBenefit,
    deleteShareholderBenefit,
    mergeShareholderBenefits,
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
  const [pendingYutaiDraft, setPendingYutaiDraft] =
    useState<ShareholderBenefit | null>(null);
  const [isAutoFillingYutai, setIsAutoFillingYutai] = useState(false);
  const [yutaiStatusMsg, setYutaiStatusMsg] = useState<{
    tone: "ok" | "warn" | "error";
    text: string;
  } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [selectedWatchlistId, setSelectedWatchlistId] = useState<string | null>(
    null,
  );

  const closeModal = useCallback(() => {
    setModalOpen(false);
    setFormError(null);
    setLookupMsg(null);
    setPendingYutaiDraft(null);
  }, []);

  const closeDetail = useCallback(() => {
    setSelectedWatchlistId(null);
  }, []);

  useBodyScrollLock(modalOpen, closeModal);
  useBodyScrollLock(
    selectedWatchlistId !== null && !modalOpen,
    closeDetail,
  );

  const {
    scrollRef: detailScrollRef,
    backdropRef: detailBackdropRef,
    progressRef: detailPullProgressRef,
    pullState: detailPullState,
  } = usePullToClose({
    enabled: selectedWatchlistId !== null && !modalOpen,
    onClose: closeDetail,
  });

  const enriched = useMemo<EnrichedWatchlistItem[]>(() => {
    return watchlist.map((item) => {
      const symbolKey = getDividendSymbolKey(item);
      const benefit =
        item.market === "JP" ? shareholderBenefits[symbolKey] : undefined;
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
        symbolKey,
        benefit,
        dayChangeRatio,
        targetGapRatio,
        priceDropNeededRatio,
        isReached,
        isNear,
        currentYield,
        targetYield,
      };
    });
  }, [watchlist, shareholderBenefits]);

  const jpWatchlistCount = useMemo(
    () =>
      new Set(
        watchlist
          .filter((item) => item.market === "JP" && item.symbol.trim())
          .map((item) => getDividendSymbolKey(item)),
      ).size,
    [watchlist],
  );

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

  const selectedEntry = useMemo(
    () =>
      enriched.find((entry) => entry.item.id === selectedWatchlistId) ?? null,
    [enriched, selectedWatchlistId],
  );

  const selectedDetail = useMemo(() => {
    if (!selectedEntry) return null;
    const item = selectedEntry.item;
    const symbolKey = selectedEntry.symbolKey;
    const relatedTrades =
      item.market === "FUND"
        ? trades
            .filter((trade) => trade.name === item.name)
            .sort((a, b) => b.tradeDate.localeCompare(a.tradeDate))
        : trades
            .filter(
              (trade) =>
                trade.symbol.toUpperCase() === item.symbol.toUpperCase(),
            )
            .sort((a, b) => b.tradeDate.localeCompare(a.tradeDate));
    return {
      item,
      symbolKey,
      benefit: selectedEntry.benefit,
      relatedTrades,
      forecast: dividendForecasts[symbolKey],
      note: symbolNotes[symbolKey],
    };
  }, [selectedEntry, trades, dividendForecasts, symbolNotes]);

  const openCreateModal = () => {
    setForm(EMPTY_FORM);
    setFormError(null);
    setLookupMsg(null);
    setPendingYutaiDraft(null);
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
    setPendingYutaiDraft(null);
    setModalOpen(true);
  };

  const handleAutoFillYutai = async () => {
    if (isAutoFillingYutai) return;
    const byKey = new Map<string, { symbolKey: string; symbol: string }>();
    for (const w of watchlist) {
      if (w.market !== "JP" || !w.symbol.trim()) continue;
      const key = getDividendSymbolKey(w);
      if (!byKey.has(key)) {
        byKey.set(key, {
          symbolKey: key,
          symbol: w.symbol.trim().toUpperCase(),
        });
      }
    }
    const targets = Array.from(byKey.values());
    if (targets.length === 0) {
      setYutaiStatusMsg({
        tone: "warn",
        text: "優待自動取得の対象となる日本株がありません。",
      });
      return;
    }

    setIsAutoFillingYutai(true);
    setYutaiStatusMsg(null);
    try {
      const res = await fetch("/api/yutai-info", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: targets }),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as YutaiLookupResponse;
      const todayIso = new Date().toISOString().slice(0, 10);
      const toMerge: ShareholderBenefit[] = [];
      let noBenefitCount = 0;

      for (const item of data.results) {
        if (item.status === "ok") {
          toMerge.push({
            symbolKey: item.symbolKey,
            annualValueJpy: item.annualValueJpy ?? 0,
            rightsMonths: item.rightsMonths ?? [],
            description: item.description ?? "",
            minShares: item.minShares,
            longTermCondition: item.longTermCondition,
            source: "auto",
            updatedAt: todayIso,
          });
        } else if (item.status === "no_benefit") {
          noBenefitCount += 1;
        }
      }

      const { appliedCount, skippedManualCount } = mergeShareholderBenefits(
        toMerge,
        { overwriteManual: false },
      );

      if (appliedCount === 0 && skippedManualCount === 0) {
        setYutaiStatusMsg({
          tone: "warn",
          text:
            noBenefitCount > 0
              ? `ウォッチリストの日本株 ${targets.length}銘柄を確認しましたが、新規の優待情報はありませんでした（優待なし ${noBenefitCount}件）。`
              : "優待情報を取得できませんでした。各銘柄の詳細モーダルから個別取得または手入力できます。",
        });
      } else {
        const parts: string[] = [];
        if (appliedCount > 0) parts.push(`${appliedCount}銘柄を更新`);
        if (noBenefitCount > 0) parts.push(`優待なし ${noBenefitCount}件`);
        if (skippedManualCount > 0) {
          parts.push(`手動設定を保護 ${skippedManualCount}件`);
        }
        setYutaiStatusMsg({
          tone: "ok",
          text: `株主優待情報を自動取得しました（${parts.join("・")}）。`,
        });
      }
    } catch {
      setYutaiStatusMsg({
        tone: "error",
        text: "株主優待情報の取得中にエラーが発生しました。",
      });
    } finally {
      setIsAutoFillingYutai(false);
    }
  };

  const handleAutoLookupSymbol = async () => {
    const sym = form.symbol.trim().toUpperCase();
    if (!sym || form.market === "FUND") {
      setLookupMsg("日本株または米国株のコード/ティッカーを入力してください。");
      return;
    }
    setLookupLoading(true);
    setLookupMsg(null);
    setPendingYutaiDraft(null);
    try {
      const [quoteRes, sectorRes, divRes, yutaiRes] = await Promise.all([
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
            includeJapaneseName: form.market === "JP",
          }),
        }).catch(() => null),
        fetch(
          `/api/dividend-info?symbol=${encodeURIComponent(sym)}&market=${encodeURIComponent(form.market)}`,
        ).catch(() => null),
        form.market === "JP"
          ? fetch(
              `/api/yutai-info?symbol=${encodeURIComponent(sym)}`,
            ).catch(() => null)
          : Promise.resolve(null),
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
      const yutaiData = yutaiRes?.ok
        ? ((await yutaiRes.json()) as YutaiLookupItem)
        : null;

      const qItem = quoteData?.quotes?.[0];
      const sItem = sectorData?.results?.[0];

      const filledParts: string[] = [];
      if (sItem?.shortName && !form.name.trim()) {
        filledParts.push("銘柄名");
      }
      if (qItem?.status === "ok" && typeof qItem.price === "number") {
        filledParts.push("現在値");
      }
      if (sItem?.sector && !form.sector.trim()) {
        filledParts.push("セクター");
      }
      if (
        divData?.status === "ok" &&
        typeof divData.annualDividendPerShare === "number" &&
        !form.annualDividendPerShare.trim()
      ) {
        filledParts.push("予想配当");
      }
      if (yutaiData?.status === "ok") {
        const todayIso = new Date().toISOString().slice(0, 10);
        setPendingYutaiDraft({
          symbolKey: yutaiData.symbolKey,
          annualValueJpy: yutaiData.annualValueJpy ?? 0,
          rightsMonths: yutaiData.rightsMonths ?? [],
          description: yutaiData.description ?? "",
          minShares: yutaiData.minShares,
          longTermCondition: yutaiData.longTermCondition,
          source: "auto",
          updatedAt: todayIso,
        });
        filledParts.push("優待情報");
      }

      setForm((prev) => {
        const next = { ...prev, symbol: sym };
        if (sItem?.shortName && !prev.name.trim()) {
          next.name = sItem.shortName;
        }
        if (qItem?.status === "ok" && typeof qItem.price === "number") {
          next.currentPrice = String(qItem.price);
        }
        if (sItem?.sector && !prev.sector.trim()) {
          next.sector = sItem.sector;
        }
        if (
          divData?.status === "ok" &&
          typeof divData.annualDividendPerShare === "number" &&
          !prev.annualDividendPerShare.trim()
        ) {
          next.annualDividendPerShare = String(divData.annualDividendPerShare);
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
    if (
      record.market === "JP" &&
      pendingYutaiDraft &&
      pendingYutaiDraft.symbolKey === getDividendSymbolKey(record)
    ) {
      mergeShareholderBenefits([pendingYutaiDraft], { overwriteManual: false });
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
            {jpWatchlistCount > 0 && (
              <button
                type="button"
                id="watchlist-autofill-yutai"
                onClick={() => void handleAutoFillYutai()}
                disabled={isAutoFillingYutai}
                title="ウォッチリストの日本株の株主優待情報をYahoo!ファイナンスJPから一括取得します（手動設定済みは保護）"
                className="rounded-lg border border-hairline bg-card px-3 py-1.5 text-xs font-semibold text-ink-secondary transition-colors hover:bg-subtle hover:text-ink disabled:opacity-50"
              >
                {isAutoFillingYutai ? "優待取得中..." : "優待自動取得"}
              </button>
            )}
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
        {yutaiStatusMsg && (
          <div
            role="status"
            className={`mt-3 flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
              yutaiStatusMsg.tone === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : yutaiStatusMsg.tone === "error"
                  ? "border-rose-200 bg-loss-bg text-loss"
                  : "border-amber-200 bg-amber-50 text-amber-900"
            }`}
          >
            <span>{yutaiStatusMsg.text}</span>
            <button
              type="button"
              onClick={() => setYutaiStatusMsg(null)}
              aria-label="通知を閉じる"
              className="shrink-0 text-[11px] font-semibold opacity-70 hover:opacity-100"
            >
              ✕
            </button>
          </div>
        )}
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
                onClick={() => setSelectedWatchlistId(item.id)}
                className={`cursor-pointer flex flex-col justify-between rounded-xl border bg-card p-4 shadow-2xs transition-colors hover:bg-brand-soft/20 ${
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
                        {entry.benefit &&
                          (entry.benefit.annualValueJpy > 0 ||
                            entry.benefit.rightsMonths.length > 0) && (
                            <span
                              title={
                                entry.benefit.description ||
                                "株主優待情報が登録されています"
                              }
                              className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800"
                            >
                              優待あり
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
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          setSelectedWatchlistId(item.id);
                        }}
                        className="mt-1 block max-w-full truncate text-left text-base font-bold text-ink hover:text-brand"
                      >
                        {item.name}
                      </button>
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

                <div
                  className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-2.5 text-xs"
                  onClick={(event) => event.stopPropagation()}
                >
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

      {/* Watchlist Detail Drawer */}
      {selectedDetail && (() => {
        const { item, symbolKey, benefit, relatedTrades, forecast, note } =
          selectedDetail;
        const targetGap = selectedEntry?.targetGapRatio ?? null;
        const targetYield = selectedEntry?.targetYield ?? null;
        const currentYield = selectedEntry?.currentYield ?? null;

        return (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center overscroll-contain sm:items-center sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="watchlist-detail-title"
            onClick={closeDetail}
          >
            <div
              ref={detailBackdropRef}
              aria-hidden="true"
              className="fixed inset-0 bg-ink/40"
            />
            <div
              ref={detailScrollRef}
              className="relative z-10 isolate max-h-[90vh] w-full overflow-y-auto overscroll-contain rounded-t-2xl border border-hairline bg-card p-5 shadow-xl [backface-visibility:hidden] [transform:translateZ(0)] sm:max-w-2xl sm:rounded-2xl sm:p-6"
              onClick={(event) => event.stopPropagation()}
            >
              <PullToCloseHandle
                pullState={detailPullState}
                progressRef={detailPullProgressRef}
              />
              <div className="flex items-start justify-between gap-3">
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
                  </div>
                  <h2
                    id="watchlist-detail-title"
                    className="mt-1.5 truncate text-lg font-bold text-ink"
                  >
                    {item.name}
                  </h2>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      closeDetail();
                      openEditModal(item);
                    }}
                    className="rounded-lg border border-hairline px-2.5 py-1.5 text-xs font-semibold text-ink-secondary hover:bg-subtle hover:text-ink"
                  >
                    編集
                  </button>
                  <button
                    type="button"
                    onClick={closeDetail}
                    aria-label="閉じる"
                    className="rounded-lg p-1.5 text-ink-muted hover:bg-subtle hover:text-ink"
                  >
                    ✕
                  </button>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-lg bg-subtle/70 p-3">
                  <div className="text-[11px] text-ink-muted">現在値</div>
                  <div className="tabular-nums mt-1 font-bold text-ink">
                    {typeof item.currentPrice === "number"
                      ? formatCurrency(item.currentPrice, item.currency)
                      : "未設定"}
                  </div>
                </div>
                <div className="rounded-lg bg-subtle/70 p-3">
                  <div className="text-[11px] text-ink-muted">目標買値</div>
                  <div className="tabular-nums mt-1 font-bold text-ink">
                    {typeof item.targetBuyPrice === "number"
                      ? formatCurrency(item.targetBuyPrice, item.currency)
                      : "未設定"}
                  </div>
                </div>
                <div className="rounded-lg bg-subtle/70 p-3">
                  <div className="text-[11px] text-ink-muted">目標まで</div>
                  <div className={`tabular-nums mt-1 font-bold ${selectedEntry?.isReached ? "text-gain" : "text-ink"}`}>
                    {targetGap !== null
                      ? selectedEntry?.isReached
                        ? `到達 (${formatPercent(targetGap)})`
                        : formatPercent(targetGap)
                      : "—"}
                  </div>
                </div>
                <div className="rounded-lg bg-subtle/70 p-3">
                  <div className="text-[11px] text-ink-muted">想定配当利回り</div>
                  <div className="tabular-nums mt-1 font-bold text-gain">
                    {currentYield !== null
                      ? formatPercent(currentYield, false)
                      : "—"}
                  </div>
                  {targetYield !== null && (
                    <div className="text-[10px] text-ink-muted">
                      目標時 {formatPercent(targetYield, false)}
                    </div>
                  )}
                </div>
              </div>

              <ExternalStockLinks
                market={item.market}
                symbol={item.symbol}
                name={item.name}
              />

              {item.memo && (
                <div className="mt-4 rounded-xl border border-hairline bg-canvas/60 p-3.5">
                  <h3 className="text-xs font-semibold text-ink-secondary">
                    ウォッチメモ
                  </h3>
                  <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed text-ink">
                    {item.memo}
                  </p>
                </div>
              )}

              {note && (
                <div className="mt-4 rounded-xl border border-hairline bg-canvas/60 p-3.5">
                  <h3 className="text-xs font-semibold text-ink-secondary">
                    銘柄投資ノート
                  </h3>
                  {note.thesis && (
                    <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed text-ink">
                      {note.thesis}
                    </p>
                  )}
                  {(typeof note.targetPrice === "number" ||
                    typeof note.stopPrice === "number") && (
                    <div className="tabular-nums mt-2 flex flex-wrap gap-2 text-xs">
                      {typeof note.targetPrice === "number" && (
                        <span className="rounded bg-card px-2 py-1 text-ink">
                          目標株価 {formatCurrency(note.targetPrice, item.currency)}
                        </span>
                      )}
                      {typeof note.stopPrice === "number" && (
                        <span className="rounded bg-card px-2 py-1 text-ink">
                          撤退ライン {formatCurrency(note.stopPrice, item.currency)}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {forecast && (
                <div className="mt-4 grid grid-cols-2 gap-2.5 rounded-xl border border-hairline bg-canvas/60 p-3.5 text-xs">
                  <div>
                    <div className="text-[11px] text-ink-muted">年間予想配当</div>
                    <div className="tabular-nums mt-0.5 font-bold text-gain">
                      {forecast.noDividend
                        ? "無配"
                        : forecast.annualDividendPerShare > 0
                          ? formatCurrency(
                              forecast.annualDividendPerShare,
                              forecast.currency,
                            )
                          : "未設定"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-ink-muted">支払月</div>
                    <div className="mt-0.5 font-medium text-ink">
                      {forecast.paymentMonths?.length
                        ? formatPaymentMonths(forecast.paymentMonths)
                        : "未設定"}
                    </div>
                  </div>
                </div>
              )}

              {item.market === "JP" && (() => {
                const refShares =
                  benefit?.minShares && benefit.minShares > 0
                    ? benefit.minShares
                    : 100;
                const curPrice =
                  typeof item.currentPrice === "number" && item.currentPrice > 0
                    ? item.currentPrice
                    : 0;
                const targetPrice =
                  typeof item.targetBuyPrice === "number" &&
                  item.targetBuyPrice > 0
                    ? item.targetBuyPrice
                    : 0;
                const divPerShare =
                  typeof item.annualDividendPerShare === "number" &&
                  item.annualDividendPerShare > 0
                    ? item.annualDividendPerShare
                    : forecast && !forecast.noDividend
                      ? forecast.annualDividendPerShare
                      : 0;
                const taxRate = getEstimatedDividendTaxRate("JP", "SPECIFIC");
                const annualDividendNetJpy =
                  divPerShare * refShares * (1 - taxRate);
                const marketValueJpy = curPrice * refShares;
                const costJpy =
                  (targetPrice > 0 ? targetPrice : curPrice) * refShares;
                const costYieldLabel =
                  targetPrice > 0
                    ? "総合利回り（目標時）"
                    : "総合利回り（現在値）";
                const referenceNote =
                  targetPrice > 0
                    ? `※ ${refShares.toLocaleString("ja-JP")}株保有・目標買値 ${formatCurrency(targetPrice, item.currency)} / 特定口座（税引後配当）で試算`
                    : `※ ${refShares.toLocaleString("ja-JP")}株保有・特定口座（税引後配当）で試算`;

                return (
                  <YutaiSection
                    key={item.id}
                    symbolKey={symbolKey}
                    symbol={item.symbol}
                    benefit={benefit}
                    marketValueJpy={marketValueJpy}
                    costJpy={costJpy}
                    annualDividendNetJpy={annualDividendNetJpy}
                    privacyMode={privacyMode}
                    costYieldLabel={costYieldLabel}
                    referenceNote={referenceNote}
                    onSave={upsertShareholderBenefit}
                    onDelete={deleteShareholderBenefit}
                  />
                );
              })()}

              <div className="mt-5 border-t border-hairline pt-4">
                <div className="mb-2.5 flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-ink-secondary">
                    価格推移・売買タイミング
                  </h3>
                  <Link
                    href={`/charts?symbol=${encodeURIComponent(symbolKey)}`}
                    className="text-xs font-semibold text-brand hover:underline"
                  >
                    大きいチャートで見る →
                  </Link>
                </div>
                <StockPriceChart
                  key={item.id}
                  symbol={item.symbol}
                  name={item.name}
                  market={item.market}
                  currency={item.currency}
                  currentPrice={item.currentPrice ?? 0}
                  updatedAt={item.priceUpdatedAt ?? item.updatedAt}
                  trades={relatedTrades}
                  dataMode={dataMode}
                  compact
                />
              </div>

              <div className="mt-5 border-t border-hairline pt-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-ink-secondary">
                    この銘柄の直近売買記録
                  </h3>
                  <Link
                    href={`/trades?q=${encodeURIComponent(
                      item.market === "FUND" ? item.name : item.symbol,
                    )}`}
                    className="text-xs font-semibold text-brand hover:underline"
                  >
                    売買記録で全件見る →
                  </Link>
                </div>
                {relatedTrades.length === 0 ? (
                  <p className="mt-2 text-xs text-ink-muted">
                    この銘柄に紐づく売買記録はまだありません。
                  </p>
                ) : (
                  <ul className="mt-2.5 space-y-2">
                    {relatedTrades.slice(0, 4).map((trade) => (
                      <li
                        key={trade.id}
                        className="flex items-center justify-between rounded-lg border border-hairline px-3 py-2 text-xs"
                      >
                        <div className="flex items-center gap-2">
                          <span className="tabular-nums text-ink-muted">
                            {formatDateJP(trade.tradeDate)}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 font-semibold ${
                              trade.side === "BUY"
                                ? "bg-brand-soft text-brand"
                                : "bg-amber-50 text-amber-800"
                            }`}
                          >
                            {SIDE_LABELS[trade.side]}
                          </span>
                        </div>
                        <span className="tabular-nums font-medium text-ink">
                          {formatCurrency(trade.price, trade.currency)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <dl className="tabular-nums mt-4 divide-y divide-hairline text-sm">
                <div className="flex justify-between py-2.5">
                  <dt className="text-ink-muted">登録日</dt>
                  <dd className="font-medium text-ink-secondary">
                    {formatDateJP(item.addedAt)}
                  </dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-ink-muted">最終更新日</dt>
                  <dd className="font-medium text-ink-secondary">
                    {formatDateJP(item.updatedAt)}
                  </dd>
                </div>
                {typeof item.priceUpdatedAt === "string" && (
                  <div className="flex justify-between py-2.5">
                    <dt className="text-ink-muted">株価更新日時</dt>
                    <dd className="font-medium text-ink-secondary">
                      {formatDateJP(item.priceUpdatedAt)}
                    </dd>
                  </div>
                )}
              </dl>
            </div>
          </div>
        );
      })()}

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
