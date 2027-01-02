"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  MARKET_LABELS,
  formatCurrency,
  formatDateJP,
  formatJpyMasked,
  formatPaymentMonths,
  formatPercent,
  getDividendSymbolKey,
  getEstimatedDividendTaxRate,
} from "@/lib/format";
import { usePortfolio } from "@/lib/portfolio-context";
import type {
  AutoDividendInfoItem,
  PriceHistoryResponse,
  LiveQuotesResponse,
  Market,
  SectorLookupResponse,
  ShareholderBenefit,
  WatchlistItem,
  YutaiLookupItem,
  YutaiLookupResponse,
} from "@/lib/types";
import {
  computeTechSnapshot,
  computeWatchlistAlerts,
  getTechCacheKey,
  isActionableAlert,
  isTechSnapshotStale,
  type WatchlistAlert,
  type WatchlistTechSnapshot,
} from "@/lib/watchlist-alerts";
import {
  BUILTIN_WATCHLIST_PRESETS,
  DEFAULT_WATCHLIST_FILTERS,
  collectSectors,
  countActiveFilters,
  filtersEqual,
  matchesWatchlistFilters,
  normalizeFilters,
  type WatchlistFilterPreset,
  type WatchlistFilters,
} from "@/lib/watchlist-screening";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";
import { usePersistentState } from "@/lib/use-persistent-state";
import { PullToCloseHandle, usePullToClose } from "@/lib/use-pull-to-close";
import {
  YIELD_DISPLAY_STATE_KEY,
  computeWatchlistYields,
  resolveWatchlistYieldDisplay,
  type YieldDisplayMode,
} from "@/lib/yield-display";
import { ExternalStockLinks } from "./external-stock-links";
import {
  StockDetailHeader,
  StockIdentityBadges,
  StockRecentTradesSection,
  YieldDisplayToggle,
} from "./stock-detail-parts";
import { StockPriceChart } from "./stock-price-chart";
import { SymbolNoteSection } from "./symbol-note-section";
import { BuySimulatorSection } from "./buy-simulator-section";
import { DividendSafetySection } from "./dividend-safety-section";
import { YutaiSection } from "./yutai-section";

const ALERT_TONE_CLASS: Record<WatchlistAlert["tone"], string> = {
  buy: "bg-emerald-50 text-emerald-800",
  warn: "bg-loss-bg text-loss",
  info: "bg-subtle text-ink-secondary",
};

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
  alerts: WatchlistAlert[];
  currentYield: number | null;
  targetYield: number | null;
  currentTotalYield: number | null;
  targetTotalYield: number | null;
  hasBenefitValue: boolean;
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
  compareMode?: boolean;
  compareKeys?: string[];
  onToggleCompareMode?: () => void;
  onToggleCompareKey?: (symbolKey: string) => void;
  onOpenCompare?: () => void;
}

export function WatchlistPanel({
  onConvertToHolding,
  onRefreshAllQuotes,
  isUpdatingQuotes,
  compareMode = false,
  compareKeys = [],
  onToggleCompareMode,
  onToggleCompareKey,
  onOpenCompare,
}: WatchlistPanelProps) {
  const {
    watchlist,
    trades,
    dividends,
    dividendForecasts,
    symbolNotes,
    shareholderBenefits,
    privacyMode,
    dataMode,
    addWatchlistItem,
    updateWatchlistItem,
    deleteWatchlistItem,
    upsertSymbolNote,
    upsertShareholderBenefit,
    deleteShareholderBenefit,
    mergeShareholderBenefits,
  } = usePortfolio();

  const [marketFilter, setMarketFilter] = useState<"ALL" | Market>("ALL");
  const [onlyHighlighted, setOnlyHighlighted] = useState(false);
  const [sortField, setSortField] = useState<WatchlistSortField>("target_gap");
  const [yieldDisplayMode, setYieldDisplayMode] =
    usePersistentState<YieldDisplayMode>(YIELD_DISPLAY_STATE_KEY, "total");
  const [query, setQuery] = useState("");
  const [storedFilters, setFilters] = usePersistentState<WatchlistFilters>(
    "watchlist.filters",
    DEFAULT_WATCHLIST_FILTERS,
  );
  const filters = useMemo(() => normalizeFilters(storedFilters), [storedFilters]);
  const [customPresets, setCustomPresets] = usePersistentState<
    WatchlistFilterPreset[]
  >("watchlist.filterPresets", []);
  const [techCache, setTechCache] = usePersistentState<
    Record<string, WatchlistTechSnapshot>
  >("watchlist.techCache", {});
  const [showFilters, setShowFilters] = useState(false);
  const [presetName, setPresetName] = useState("");
  const [isRefreshingTech, setIsRefreshingTech] = useState(false);
  const attemptedTechKeys = useRef<Set<string>>(new Set());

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
  const [detailConfirmDelete, setDetailConfirmDelete] = useState(false);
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
    setDetailConfirmDelete(false);
  }, []);

  useBodyScrollLock(selectedWatchlistId !== null, closeDetail);
  useBodyScrollLock(modalOpen, closeModal);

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
      const alerts = computeWatchlistAlerts(
        item,
        techCache[getTechCacheKey(item)],
      );

      const {
        currentDividendYield: currentYield,
        targetDividendYield: targetYield,
        currentTotalYield,
        targetTotalYield,
        hasBenefitValue,
      } = computeWatchlistYields({
        market: item.market,
        currentPrice: cur,
        targetBuyPrice: target,
        annualDividendPerShare: div,
        benefit,
      });

      return {
        item,
        symbolKey,
        benefit,
        dayChangeRatio,
        targetGapRatio,
        priceDropNeededRatio,
        isReached,
        isNear,
        alerts,
        currentYield,
        targetYield,
        currentTotalYield,
        targetTotalYield,
        hasBenefitValue,
      };
    });
  }, [watchlist, shareholderBenefits, techCache]);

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
      const metricYield =
        yieldDisplayMode === "total" ? e.currentTotalYield : e.currentYield;
      if (metricYield !== null) {
        yieldSum += metricYield;
        yieldCount += 1;
      }
    }
    return {
      total: enriched.length,
      reachedCount,
      nearCount,
      avgYield: yieldCount > 0 ? yieldSum / yieldCount : null,
    };
  }, [enriched, yieldDisplayMode]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = enriched.filter((e) => {
      if (marketFilter !== "ALL" && e.item.market !== marketFilter) {
        return false;
      }
      if (onlyHighlighted && !e.isReached && !e.isNear) {
        return false;
      }
      if (
        !matchesWatchlistFilters(
          {
            item: e.item,
            benefit: e.benefit,
            yieldValue:
              yieldDisplayMode === "total"
                ? e.currentTotalYield
                : e.currentYield,
            isReached: e.isReached,
            isNear: e.isNear,
            alerts: e.alerts,
          },
          filters,
        )
      ) {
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
        case "yield": {
          const ya =
            yieldDisplayMode === "total"
              ? (a.currentTotalYield ?? -1)
              : (a.currentYield ?? -1);
          const yb =
            yieldDisplayMode === "total"
              ? (b.currentTotalYield ?? -1)
              : (b.currentYield ?? -1);
          return yb - ya;
        }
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
  }, [
    enriched,
    marketFilter,
    onlyHighlighted,
    query,
    sortField,
    yieldDisplayMode,
    filters,
  ]);

  const sectorOptions = useMemo(() => collectSectors(watchlist), [watchlist]);
  const activeFilterCount = countActiveFilters(filters);
  const alertCount = useMemo(
    () =>
      enriched.filter((e) =>
        e.alerts.some(
          (a) =>
            isActionableAlert(a) &&
            a.kind !== "target_reached" &&
            a.kind !== "target_near",
        ),
      ).length,
    [enriched],
  );
  const allPresets = useMemo(
    () => [...BUILTIN_WATCHLIST_PRESETS, ...customPresets],
    [customPresets],
  );

  const updateFilters = (patch: Partial<WatchlistFilters>) =>
    setFilters({ ...filters, ...patch });

  const saveCurrentAsPreset = () => {
    const name = presetName.trim();
    if (!name || activeFilterCount === 0) return;
    setCustomPresets((prev) => [
      ...prev.filter((pr) => pr.name !== name),
      { id: `custom-${Date.now()}`, name, filters },
    ]);
    setPresetName("");
  };

  const refreshTechSnapshots = useCallback(
    async (targets: WatchlistItem[]) => {
      const queue = targets.filter(
        (w) => w.market !== "FUND" && w.symbol.trim().length > 0,
      );
      if (queue.length === 0) return;
      setIsRefreshingTech(true);
      let cursor = 0;
      const results: Record<string, WatchlistTechSnapshot> = {};
      const worker = async () => {
        while (cursor < queue.length) {
          const target = queue[cursor];
          cursor += 1;
          try {
            const res = await fetch(
              `/api/price-history?symbol=${encodeURIComponent(
                target.symbol,
              )}&market=${target.market}&range=1y`,
            );
            if (!res.ok) continue;
            const body = (await res.json()) as PriceHistoryResponse;
            if (!Array.isArray(body.points)) continue;
            const snap = computeTechSnapshot(body.points);
            if (snap) results[getTechCacheKey(target)] = snap;
          } catch {
            // Ignore individual failures; alerts simply stay unavailable
          }
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(3, queue.length) }, () => worker()),
      );
      if (Object.keys(results).length > 0) {
        setTechCache((prev) => ({ ...prev, ...results }));
      }
      setIsRefreshingTech(false);
    },
    [setTechCache],
  );

  // Auto-refresh stale technical snapshots (12h TTL) once per mounted symbol
  useEffect(() => {
    const stale = watchlist
      .filter((w) => w.market !== "FUND" && w.symbol.trim())
      .filter((w) => {
        const key = getTechCacheKey(w);
        return (
          !attemptedTechKeys.current.has(key) &&
          isTechSnapshotStale(techCache[key])
        );
      })
      .slice(0, 30);
    if (stale.length === 0) return;
    for (const w of stale) attemptedTechKeys.current.add(getTechCacheKey(w));
    void refreshTechSnapshots(stale);
  }, [watchlist, techCache, refreshTechSnapshots]);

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
    const receivedDividendJpy = dividends
      .filter((record) => getDividendSymbolKey(record) === symbolKey)
      .reduce((sum, record) => sum + record.netAmountJpy, 0);
    return {
      item,
      symbolKey,
      benefit: selectedEntry.benefit,
      relatedTrades,
      forecast: dividendForecasts[symbolKey],
      receivedDividendJpy,
      note: symbolNotes[symbolKey],
    };
  }, [selectedEntry, trades, dividends, dividendForecasts, symbolNotes]);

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
            {yieldDisplayMode === "total"
              ? "平均想定利回り（配当＋優待）"
              : "平均想定配当利回り（配当設定銘柄）"}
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
              <option value="yield">
                {yieldDisplayMode === "total"
                  ? "想定総合利回り順"
                  : "想定配当利回り順"}
              </option>
              <option value="day_change">前日比順</option>
              <option value="added">登録日順</option>
            </select>

            <YieldDisplayToggle
              value={yieldDisplayMode}
              onChange={setYieldDisplayMode}
              idPrefix="watchlist"
            />

            {onToggleCompareMode && (
              <button
                type="button"
                id="watchlist-toggle-compare"
                aria-pressed={compareMode}
                onClick={onToggleCompareMode}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                  compareMode
                    ? "border-brand bg-brand-soft text-brand"
                    : "border-hairline bg-card text-ink-secondary hover:bg-subtle hover:text-ink"
                }`}
              >
                <span>{compareMode ? "比較選択中" : "銘柄比較"}</span>
                {compareKeys.length > 0 && (
                  <span className="tabular-nums rounded-full bg-brand px-1.5 py-0.25 text-[10px] font-bold text-white">
                    {compareKeys.length}
                  </span>
                )}
              </button>
            )}
            {compareMode && onOpenCompare && (
              <button
                type="button"
                id="watchlist-open-compare-toolbar"
                onClick={onOpenCompare}
                className="rounded-lg bg-brand px-2.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-brand-hover"
              >
                比較画面を開く
              </button>
            )}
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
        {/* Screening & alerts */}
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-hairline pt-3">
          <button
            type="button"
            id="watchlist-toggle-filters"
            aria-expanded={showFilters}
            onClick={() => setShowFilters((prev) => !prev)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
              activeFilterCount > 0
                ? "border-brand bg-brand-soft text-brand"
                : "border-hairline bg-card text-ink-secondary hover:bg-subtle"
            }`}
          >
            スクリーニング{activeFilterCount > 0 ? `（${activeFilterCount}）` : ""}
            {showFilters ? " ▲" : " ▼"}
          </button>
          <button
            type="button"
            id="watchlist-filter-alerts"
            onClick={() =>
              updateFilters({ alertsOnly: !filters.alertsOnly })
            }
            className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
              filters.alertsOnly
                ? "border-amber-300 bg-amber-50 text-amber-900"
                : "border-hairline bg-card text-ink-secondary hover:bg-subtle"
            }`}
          >
            🔔 アラートあり（{alertCount}）
          </button>
          <button
            type="button"
            id="watchlist-refresh-tech"
            onClick={() => {
              attemptedTechKeys.current = new Set();
              void refreshTechSnapshots(watchlist);
            }}
            disabled={isRefreshingTech}
            title="52週高値・安値と25日移動平均を価格推移から再計算します（12時間キャッシュ）"
            className="rounded-lg border border-hairline bg-card px-3 py-1.5 text-xs font-semibold text-ink-secondary transition-colors hover:bg-subtle hover:text-ink disabled:opacity-50"
          >
            {isRefreshingTech ? "判定更新中..." : "テクニカル判定を更新"}
          </button>
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={() => setFilters(DEFAULT_WATCHLIST_FILTERS)}
              className="text-xs font-semibold text-brand hover:underline"
            >
              条件をクリア
            </button>
          )}
        </div>

        {showFilters && (
          <div
            id="watchlist-filter-panel"
            className="mt-3 rounded-xl border border-hairline bg-subtle/40 p-3 text-xs"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-semibold text-ink-secondary">プリセット</span>
              {allPresets.map((preset) => {
                const active = filtersEqual(preset.filters, filters);
                return (
                  <span key={preset.id} className="inline-flex items-center">
                    <button
                      type="button"
                      onClick={() => setFilters(preset.filters)}
                      className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        active
                          ? "border-brand bg-brand-soft text-brand"
                          : "border-hairline bg-card text-ink-secondary hover:bg-subtle"
                      }`}
                    >
                      {preset.name}
                    </button>
                    {!preset.builtin && (
                      <button
                        type="button"
                        aria-label={`プリセット「${preset.name}」を削除`}
                        onClick={() =>
                          setCustomPresets((prev) =>
                            prev.filter((p) => p.id !== preset.id),
                          )
                        }
                        className="ml-0.5 px-1 text-[11px] text-ink-muted hover:text-loss"
                      >
                        ✕
                      </button>
                    )}
                  </span>
                );
              })}
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="flex flex-col gap-1">
                <span className="font-semibold text-ink-secondary">
                  最低利回り（{yieldDisplayMode === "total" ? "総合" : "配当"}）
                </span>
                <select
                  value={filters.minYield === null ? "" : String(filters.minYield)}
                  onChange={(e) =>
                    updateFilters({
                      minYield: e.target.value === "" ? null : Number(e.target.value),
                    })
                  }
                  className="rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs text-ink focus:border-brand focus:outline-none"
                >
                  <option value="">指定なし</option>
                  {[0.02, 0.03, 0.035, 0.04, 0.05, 0.06].map((v) => (
                    <option key={v} value={v}>
                      {(v * 100).toFixed(v * 1000 % 10 === 0 ? 0 : 1)}%以上
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-semibold text-ink-secondary">優待権利月</span>
                <select
                  value={filters.rightsMonth === null ? "" : String(filters.rightsMonth)}
                  onChange={(e) =>
                    updateFilters({
                      rightsMonth:
                        e.target.value === "" ? null : Number(e.target.value),
                    })
                  }
                  className="rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs text-ink focus:border-brand focus:outline-none"
                >
                  <option value="">指定なし</option>
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                    <option key={m} value={m}>
                      {m}月
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-semibold text-ink-secondary">セクター</span>
                <select
                  value={filters.sector ?? ""}
                  onChange={(e) =>
                    updateFilters({ sector: e.target.value || null })
                  }
                  className="rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs text-ink focus:border-brand focus:outline-none"
                >
                  <option value="">すべて</option>
                  {sectorOptions.map((sec) => (
                    <option key={sec} value={sec}>
                      {sec}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-semibold text-ink-secondary">シグナル</span>
                <select
                  value={filters.alertKind ?? ""}
                  onChange={(e) =>
                    updateFilters({
                      alertKind:
                        (e.target.value as WatchlistFilters["alertKind"]) || null,
                    })
                  }
                  className="rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs text-ink focus:border-brand focus:outline-none"
                >
                  <option value="">指定なし</option>
                  <option value="near_52w_low">52週安値圏</option>
                  <option value="near_52w_high">52週高値圏</option>
                  <option value="ma25_break_down">25日線割れ</option>
                  <option value="ma25_break_up">25日線上抜け</option>
                  <option value="below_ma25">25日線の下</option>
                  <option value="above_ma25">25日線の上</option>
                  <option value="day_drop">急落</option>
                  <option value="day_surge">急騰</option>
                </select>
              </label>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
              <label className="inline-flex items-center gap-1.5 font-medium text-ink-secondary">
                <input
                  type="checkbox"
                  checked={filters.yutaiOnly}
                  onChange={(e) => updateFilters({ yutaiOnly: e.target.checked })}
                />
                株主優待あり
              </label>
              <label className="inline-flex items-center gap-1.5 font-medium text-ink-secondary">
                <input
                  type="checkbox"
                  checked={filters.targetSignalOnly}
                  onChange={(e) =>
                    updateFilters({ targetSignalOnly: e.target.checked })
                  }
                />
                目標買値に到達・接近
              </label>
              <div className="ml-auto flex items-center gap-1.5">
                <input
                  type="text"
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                  placeholder="プリセット名"
                  maxLength={20}
                  className="w-32 rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none"
                />
                <button
                  type="button"
                  onClick={saveCurrentAsPreset}
                  disabled={!presetName.trim() || activeFilterCount === 0}
                  className="rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs font-semibold text-ink-secondary hover:bg-subtle disabled:opacity-50"
                >
                  現在の条件を保存
                </button>
              </div>
            </div>
            <p className="mt-2 text-[10px] text-ink-muted">
              ※ PER・PBRは取得元の都合で未対応です。52週・移動平均は直近1年の日足から算出します（投資信託は対象外）。
            </p>
          </div>
        )}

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
            const isCompared = compareKeys.includes(entry.symbolKey);
            return (
              <article
                key={item.id}
                onClick={() =>
                  compareMode && onToggleCompareKey
                    ? onToggleCompareKey(entry.symbolKey)
                    : setSelectedWatchlistId(item.id)
                }
                className={`cursor-pointer flex flex-col justify-between rounded-xl border p-4 shadow-2xs transition-colors hover:bg-brand-soft/20 ${
                  isCompared
                    ? "border-brand bg-brand-soft/40 ring-1 ring-brand/40"
                    : entry.isReached
                      ? "border-emerald-300 bg-card ring-1 ring-emerald-300/50"
                      : entry.isNear
                        ? "border-amber-200 bg-card"
                        : "border-hairline bg-card"
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <StockIdentityBadges
                        symbol={item.symbol}
                        market={item.market}
                        sector={item.sector}
                        size="card"
                      >
                        {compareMode && (
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                              isCompared
                                ? "bg-brand text-white"
                                : "border border-border-strong bg-card text-ink-muted"
                            }`}
                          >
                            {isCompared ? "選択中" : "比較選択"}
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
                        {Boolean(symbolNotes[entry.symbolKey]) && (
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            ノート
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
                        {entry.alerts
                          .filter(
                            (a) =>
                              isActionableAlert(a) &&
                              a.kind !== "target_reached" &&
                              a.kind !== "target_near",
                          )
                          .map((a) => (
                            <span
                              key={a.kind}
                              data-alert-kind={a.kind}
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${ALERT_TONE_CLASS[a.tone]}`}
                            >
                              🔔 {a.label}
                            </span>
                          ))}
                      </StockIdentityBadges>
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          if (compareMode && onToggleCompareKey) {
                            onToggleCompareKey(entry.symbolKey);
                          } else {
                            setSelectedWatchlistId(item.id);
                          }
                        }}
                        className="mt-1 block max-w-full line-clamp-2 text-left text-sm font-bold text-ink hover:text-brand"
                      >
                        {item.name}
                      </button>
                    </div>

                    <div className="tabular-nums shrink-0 text-right">
                      <div className="text-sm font-bold text-ink">
                        {typeof item.currentPrice === "number"
                          ? formatCurrency(item.currentPrice, item.currency)
                          : "現在値未設定"}
                      </div>
                      {entry.dayChangeRatio !== null && (
                        <div
                          className={`mt-0.5 text-xs font-semibold ${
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
                    {(() => {
                      const yieldDisplay = resolveWatchlistYieldDisplay({
                        mode: yieldDisplayMode,
                        currentDividendYield: entry.currentYield,
                        targetDividendYield: entry.targetYield,
                        currentTotalYield: entry.currentTotalYield,
                        targetTotalYield: entry.targetTotalYield,
                        hasBenefitValue: entry.hasBenefitValue,
                      });
                      return (
                        <div className="text-right">
                          <div className="text-[10px] text-ink-muted">
                            {yieldDisplay.label}
                          </div>
                          <div
                            title={
                              yieldDisplay.isTotalWithBenefit
                                ? entry.currentYield !== null
                                  ? `配当 ${formatPercent(entry.currentYield, false)} ＋ 優待`
                                  : "株主優待利回り"
                                : undefined
                            }
                            className="mt-0.5 font-semibold text-gain"
                          >
                            {yieldDisplay.currentYield !== null
                              ? formatPercent(yieldDisplay.currentYield, false)
                              : "—"}
                          </div>
                          {yieldDisplay.targetYield !== null && (
                            <div className="text-[10px] text-ink-muted">
                              目標時{" "}
                              {formatPercent(yieldDisplay.targetYield, false)}
                            </div>
                          )}
                        </div>
                      );
                    })()}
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
        const {
          item,
          symbolKey,
          benefit,
          relatedTrades,
          forecast,
          receivedDividendJpy,
          note,
        } = selectedDetail;
        const targetGap = selectedEntry?.targetGapRatio ?? null;
        const targetYield = selectedEntry?.targetYield ?? null;
        const currentYield = selectedEntry?.currentYield ?? null;
        const dayChangeRatio = selectedEntry?.dayChangeRatio ?? null;
        const annualDividendPerShare =
          typeof item.annualDividendPerShare === "number" &&
          item.annualDividendPerShare > 0
            ? item.annualDividendPerShare
            : forecast && !forecast.noDividend && forecast.annualDividendPerShare > 0
              ? forecast.annualDividendPerShare
              : null;

        return (
          <div
            className="fixed inset-0 z-50 flex h-dvh items-end justify-center overflow-hidden overscroll-contain pt-[calc(env(safe-area-inset-top,0px)+1rem)] max-sm:standalone:pt-[calc(env(safe-area-inset-top,0px)+0.5rem)] sm:items-center sm:p-4"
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
              className="relative z-10 isolate max-h-[min(100%,85dvh)] w-full overflow-y-auto overscroll-contain rounded-t-2xl border border-hairline bg-card px-5 pt-0 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] shadow-xl [backface-visibility:hidden] [transform:translateZ(0)] max-sm:standalone:max-h-[min(100%,96dvh)] sm:max-h-[90dvh] sm:max-w-2xl sm:rounded-2xl sm:px-6 sm:pt-0 sm:pb-6"
              onClick={(event) => event.stopPropagation()}
            >
              <PullToCloseHandle
                pullState={detailPullState}
                progressRef={detailPullProgressRef}
              />
              {/* 1. Header */}
              <StockDetailHeader
                titleId="watchlist-detail-title"
                symbol={item.symbol}
                name={item.name}
                market={item.market}
                sector={item.sector}
                closeButtonId="close-watchlist-detail"
                onClose={closeDetail}
                badges={
                  <>
                    {selectedEntry?.isReached && (
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                        目標買値到達
                      </span>
                    )}
                    {selectedEntry?.isNear && (
                      <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                        あと +{((selectedEntry.targetGapRatio ?? 0) * 100).toFixed(1)}%
                      </span>
                    )}
                  </>
                }
                actions={
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        closeDetail();
                        onConvertToHolding(item);
                      }}
                      className="rounded-lg bg-brand-soft px-2.5 py-1.5 text-xs font-semibold text-brand transition-colors hover:bg-brand hover:text-white"
                    >
                      保有へ登録
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        closeDetail();
                        openEditModal(item);
                      }}
                      className="rounded-lg border border-hairline px-2.5 py-1.5 text-xs font-semibold text-ink-secondary transition-colors hover:bg-subtle hover:text-ink"
                    >
                      編集
                    </button>
                    {detailConfirmDelete ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            deleteWatchlistItem(item.id);
                            closeDetail();
                          }}
                          className="rounded-lg bg-loss px-2.5 py-1.5 text-xs font-semibold text-white"
                        >
                          削除確定
                        </button>
                        <button
                          type="button"
                          onClick={() => setDetailConfirmDelete(false)}
                          className="rounded-lg px-2 py-1.5 text-xs text-ink-muted hover:bg-subtle"
                        >
                          取消
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setDetailConfirmDelete(true)}
                        className="rounded-lg border border-hairline px-2.5 py-1.5 text-xs font-semibold text-loss transition-colors hover:bg-loss-bg"
                      >
                        削除
                      </button>
                    )}
                  </>
                }
              />

              {/* 2. Primary KPI Summary Box (Watchlist-specific) */}
              <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl bg-subtle/70 p-4 sm:grid-cols-4">
                <div>
                  <div className="text-xs text-ink-muted">現在値</div>
                  <div className="tabular-nums mt-1 text-lg font-bold text-ink">
                    {typeof item.currentPrice === "number"
                      ? formatCurrency(item.currentPrice, item.currency)
                      : "未設定"}
                  </div>
                  {dayChangeRatio !== null && (
                    <div
                      className={`tabular-nums mt-0.5 text-[11px] font-semibold ${
                        dayChangeRatio >= 0 ? "text-gain" : "text-loss"
                      }`}
                    >
                      前日比 {formatPercent(dayChangeRatio)}
                    </div>
                  )}
                </div>
                <div>
                  <div className="text-xs text-ink-muted">目標買値</div>
                  <div className="tabular-nums mt-1 text-lg font-bold text-ink">
                    {typeof item.targetBuyPrice === "number"
                      ? formatCurrency(item.targetBuyPrice, item.currency)
                      : "未設定"}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-ink-muted">目標まで</div>
                  <div
                    className={`tabular-nums mt-1 text-lg font-bold ${
                      selectedEntry?.isReached ? "text-gain" : "text-ink"
                    }`}
                  >
                    {targetGap !== null
                      ? selectedEntry?.isReached
                        ? `到達`
                        : formatPercent(targetGap)
                      : "—"}
                  </div>
                  {selectedEntry?.isReached && targetGap !== null && (
                    <div className="tabular-nums mt-0.5 text-[11px] font-semibold text-gain">
                      ({formatPercent(targetGap)})
                    </div>
                  )}
                </div>
                <div className="sm:text-right">
                  <div className="text-xs text-ink-muted">想定配当利回り</div>
                  <div className="tabular-nums mt-1 text-lg font-bold text-gain">
                    {currentYield !== null
                      ? formatPercent(currentYield, false)
                      : "—"}
                  </div>
                  {targetYield !== null && (
                    <div className="tabular-nums mt-0.5 text-[11px] text-ink-muted">
                      目標時 {formatPercent(targetYield, false)}
                    </div>
                  )}
                </div>
              </div>

              {selectedEntry && selectedEntry.alerts.length > 0 && (
                <div
                  className="mt-3 flex flex-wrap items-center gap-1.5"
                  data-testid="watchlist-detail-alerts"
                >
                  <span className="text-[11px] font-semibold text-ink-muted">
                    シグナル
                  </span>
                  {selectedEntry.alerts.map((a) => (
                    <span
                      key={a.kind}
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${ALERT_TONE_CLASS[a.tone]}`}
                    >
                      {a.label}
                    </span>
                  ))}
                  {techCache[getTechCacheKey(item)] && (
                    <span className="tabular-nums text-[10px] text-ink-muted">
                      52週 {formatCurrency(techCache[getTechCacheKey(item)].low52w, item.currency)}
                      〜{formatCurrency(techCache[getTechCacheKey(item)].high52w, item.currency)}
                    </span>
                  )}
                </div>
              )}

              {/* 3. External Stock Links */}
              <ExternalStockLinks
                market={item.market}
                symbol={item.symbol}
                name={item.name}
              />

              {/* 4. Watchlist Memo (Watchlist-specific) */}
              {item.memo && (
                <div className="mt-4 rounded-xl border border-hairline bg-canvas/60 p-3.5 text-xs">
                  <h3 className="font-semibold text-ink-secondary">
                    ウォッチメモ
                  </h3>
                  <p className="mt-1.5 whitespace-pre-wrap rounded-lg bg-card px-3 py-2 text-xs leading-relaxed text-ink">
                    {item.memo}
                  </p>
                </div>
              )}

              {/* 5. Shared Interactive Investment Note */}
              <SymbolNoteSection
                key={symbolKey}
                symbolKey={symbolKey}
                currency={item.currency}
                currentPrice={item.currentPrice}
                note={note}
                onSave={upsertSymbolNote}
              />

              {/* 6. Embedded Price Trend & Trade Timing Chart */}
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
                  targetBuyPrice={item.targetBuyPrice}
                  targetPrice={note?.targetPrice}
                  stopPrice={note?.stopPrice}
                  updatedAt={item.priceUpdatedAt ?? item.updatedAt}
                  trades={relatedTrades}
                  dataMode={dataMode}
                  compact
                />
              </div>

              {/* 7. Dividend Summary Section */}
              <div className="mt-5 border-t border-hairline pt-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-ink-secondary">
                    配当情報
                  </h3>
                  <Link
                    href="/dividends"
                    className="text-xs font-semibold text-brand hover:underline"
                  >
                    配当管理で編集・確認 →
                  </Link>
                </div>
                <div className="mt-2.5 grid grid-cols-3 gap-2.5 rounded-xl bg-subtle/60 p-3 text-xs">
                  <div>
                    <div className="text-[11px] text-ink-muted">1株年間予想</div>
                    <div
                      className={`tabular-nums mt-0.5 font-bold ${
                        annualDividendPerShare !== null
                          ? "text-gain"
                          : "text-ink-secondary"
                      }`}
                    >
                      {annualDividendPerShare !== null
                        ? formatCurrency(annualDividendPerShare, item.currency)
                        : forecast?.noDividend
                          ? "無配"
                          : "未設定"}
                    </div>
                    {forecast &&
                      (forecast.noDividend ? (
                        <div className="mt-0.5 text-[10px] text-ink-muted">
                          直近1年実績なし（自動確認）
                        </div>
                      ) : (
                        forecast.paymentMonths?.length > 0 && (
                          <div className="mt-0.5 text-[10px] text-ink-muted">
                            支払月: {formatPaymentMonths(forecast.paymentMonths)}
                          </div>
                        )
                      ))}
                  </div>
                  <div>
                    <div className="text-[11px] text-ink-muted">
                      想定配当利回り
                    </div>
                    <div className="tabular-nums mt-0.5 font-bold text-ink">
                      {currentYield !== null
                        ? formatPercent(currentYield, false)
                        : "—"}
                    </div>
                    {targetYield !== null && (
                      <div className="tabular-nums mt-0.5 text-[10px] text-ink-muted">
                        目標時 {formatPercent(targetYield, false)}
                      </div>
                    )}
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] text-ink-muted">
                      受取累計（実績）
                    </div>
                    <div className="tabular-nums mt-0.5 font-bold text-ink">
                      {receivedDividendJpy > 0
                        ? formatJpyMasked(receivedDividendJpy, privacyMode)
                        : "—"}
                    </div>
                  </div>
                </div>
                <DividendSafetySection
                  key={selectedEntry?.symbolKey}
                  symbol={item.symbol}
                  market={item.market}
                />
              </div>

              {/* 8. Shareholder Benefit Section (JP only) */}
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

              {/* 8.5 Purchase Simulator */}
              <BuySimulatorSection
                key={`sim-${item.id}`}
                mode="new"
                symbolKey={symbolKey}
                market={item.market}
                currency={item.currency}
                sector={item.sector}
                currentPrice={item.currentPrice ?? 0}
                targetBuyPrice={item.targetBuyPrice}
                annualDividendPerShare={annualDividendPerShare ?? 0}
                benefit={benefit}
                privacyMode={privacyMode}
              />

              {/* 9. Metadata List */}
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

              {/* 10. Recent Trades */}
              <StockRecentTradesSection
                symbol={item.symbol}
                name={item.name}
                market={item.market}
                trades={relatedTrades}
                privacyMode={privacyMode}
                maxItems={5}
              />
            </div>
          </div>
        );
      })()}

      {/* Watchlist Add/Edit Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex h-dvh items-end justify-center overflow-hidden overscroll-contain pt-[calc(env(safe-area-inset-top,0px)+1rem)] max-sm:standalone:pt-[calc(env(safe-area-inset-top,0px)+0.5rem)] sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="watchlist-modal-title"
          onClick={closeModal}
        >
          <div aria-hidden="true" className="fixed inset-0 bg-ink/40" />
          <div
            className="relative z-10 isolate max-h-[min(100%,85dvh)] w-full overflow-y-auto overscroll-contain rounded-t-2xl border border-hairline bg-card px-5 pt-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] shadow-xl [backface-visibility:hidden] [transform:translateZ(0)] max-sm:standalone:max-h-[min(100%,96dvh)] sm:max-h-[90dvh] sm:max-w-lg sm:rounded-2xl sm:p-6"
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
