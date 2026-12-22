"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ACCOUNT_LABELS,
  MARKET_LABELS,
  SIDE_LABELS,
  TRADE_TAG_PRESETS,
  deriveAcquisitionFxRates,
  formatCurrency,
  formatCurrencyMasked,
  formatDateJP,
  formatJpy,
  formatJpyMasked,
  formatQuantity,
  getDividendSymbolKey,
} from "@/lib/format";
import {
  TRADE_REVIEW_LABELS,
  TRADE_REVIEW_OPTIONS,
  applyJournalTemplate,
  type TradeReview,
} from "@/lib/journal";
import { usePortfolio } from "@/lib/portfolio-context";
import {
  applyTradeToHoldings,
  estimateSellRealizedPnlJpy,
  findMatchingHolding,
} from "@/lib/trade-sync";
import { usePersistentState } from "@/lib/use-persistent-state";
import type {
  AccountType,
  Market,
  PriceHistoryRange,
  Trade,
  TradeSide,
} from "@/lib/types";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";
import { PullToCloseHandle, usePullToClose } from "@/lib/use-pull-to-close";
import { StockPriceChart } from "./stock-price-chart";

function ReviewPicker({
  value,
  onChange,
}: {
  value: TradeReview | "";
  onChange: (next: TradeReview | "") => void;
}) {
  return (
    <div
      role="group"
      aria-label="売却後の振り返り（当初の仮説どおりだったか）"
      className="flex flex-wrap items-center gap-1.5"
    >
      <span className="text-[11px] font-semibold text-ink-secondary">
        振り返り（仮説どおり？）
      </span>
      {TRADE_REVIEW_OPTIONS.map((opt) => (
        <button
          key={opt}
          type="button"
          aria-pressed={value === opt}
          onClick={() => onChange(value === opt ? "" : opt)}
          className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
            value === opt
              ? "border-brand bg-brand-soft text-brand"
              : "border-hairline bg-card text-ink-secondary hover:bg-subtle"
          }`}
        >
          {TRADE_REVIEW_LABELS[opt]}
        </button>
      ))}
    </div>
  );
}

type TradeDisplayMode = "flat" | "monthly";
type PageSizeOption = 30 | 50 | 100 | 0; // 0 means all

interface MonthlyTradeGroup {
  monthKey: string; // YYYY-MM
  label: string; // YYYY年M月
  trades: Trade[];
  buyTotalJpy: number;
  sellTotalJpy: number;
  realizedPnlJpy: number;
}

interface TradeFormState {
  editingId: string | null;
  tradeDate: string;
  settlementDate: string;
  side: TradeSide;
  market: Market;
  accountType: AccountType;
  symbol: string;
  name: string;
  quantity: string;
  price: string;
  fee: string;
  tax: string;
  fxRate: string;
  settlementAmountJpy: string;
  settlementManual: boolean;
  realizedPnlJpy: string;
  memo: string;
  review: TradeReview | "";
  tags: string[];
  customTagInput: string;
  syncHoldingOnCreate: boolean;
}

function buildEmptyTradeForm(usdJpyRate: number): TradeFormState {
  return {
    editingId: null,
    tradeDate: new Date().toISOString().slice(0, 10),
    settlementDate: "",
    side: "BUY",
    market: "JP",
    accountType: "NISA_GROWTH",
    symbol: "",
    name: "",
    quantity: "",
    price: "",
    fee: "0",
    tax: "0",
    fxRate: usdJpyRate.toFixed(2),
    settlementAmountJpy: "",
    settlementManual: false,
    realizedPnlJpy: "",
    memo: "",
    review: "",
    tags: [],
    customTagInput: "",
    syncHoldingOnCreate: true,
  };
}

function computeEstimatedSettlementJpy(
  form: Pick<
    TradeFormState,
    "market" | "side" | "quantity" | "price" | "fee" | "tax" | "fxRate"
  >,
  fallbackUsdJpy: number,
): number {
  const qty = Number(form.quantity);
  const price = Number(form.price);
  if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price < 0) {
    return 0;
  }
  const fee = Number(form.fee) || 0;
  const tax = Number(form.tax) || 0;
  const unitDivisor = form.market === "FUND" ? 10000 : 1;
  const grossNative = (qty * price) / unitDivisor;
  const netNative =
    form.side === "BUY"
      ? grossNative + fee + tax
      : Math.max(0, grossNative - fee - tax);
  const fx =
    form.market === "US"
      ? Number(form.fxRate) > 0
        ? Number(form.fxRate)
        : fallbackUsdJpy
      : 1;
  return Math.round(netNative * fx);
}

function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split("-");
  if (!y || !m) return monthKey;
  return `${y}年${Number(m)}月`;
}

export function TradesView() {
  const searchParams = useSearchParams();
  const initialQuery = searchParams.get("q") ?? "";
  const initialTagParam = searchParams.get("tag") ?? "";

  const {
    holdings,
    trades,
    usdJpyRate,
    privacyMode,
    dataMode,
    addTrade,
    updateTrade,
    deleteTrade,
  } = usePortfolio();

  const [sideFilter, setSideFilter] = usePersistentState<"ALL" | TradeSide>(
    "trades.sideFilter",
    "ALL",
  );
  const [marketFilter, setMarketFilter] = usePersistentState<"ALL" | Market>(
    "trades.marketFilter",
    "ALL",
  );
  const [accountFilter, setAccountFilter] = usePersistentState<
    "ALL" | AccountType
  >("trades.accountFilter", "ALL");
  const [tagFilter, setTagFilter] = usePersistentState(
    "trades.tagFilter",
    initialTagParam || "ALL",
  );
  const [yearFilter, setYearFilter] = usePersistentState(
    "trades.yearFilter",
    "ALL",
  );
  const [dateFrom, setDateFrom] = usePersistentState("trades.dateFrom", "");
  const [dateTo, setDateTo] = usePersistentState("trades.dateTo", "");
  const [displayMode, setDisplayMode] = usePersistentState<TradeDisplayMode>(
    "trades.displayMode",
    "flat",
  );
  const [pageSize, setPageSize] = usePersistentState<PageSizeOption>(
    "trades.pageSize",
    30,
  );
  const [page, setPage] = usePersistentState("trades.page", 1);
  const [query, setQuery] = usePersistentState("trades.query", initialQuery);

  useEffect(() => {
    if (initialQuery) setQuery(initialQuery);
  }, [initialQuery, setQuery]);

  useEffect(() => {
    if (initialTagParam) {
      setTagFilter(initialTagParam);
      setPage(1);
    }
  }, [initialTagParam, setTagFilter, setPage]);

  const [selectedTradeId, setSelectedTradeId] = useState<string | null>(null);
  const [syncFeedback, setSyncFeedback] = useState<string | null>(null);

  // Inline memo/tag editor inside Trade Detail Modal
  const [editingMemoTradeId, setEditingMemoTradeId] = useState<string | null>(
    null,
  );
  const [memoDraft, setMemoDraft] = useState("");
  const [reviewDraft, setReviewDraft] = useState<TradeReview | "">("");
  const [tagsDraft, setTagsDraft] = useState<string[]>([]);
  const [inlineCustomTag, setInlineCustomTag] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Manual Trade Create/Edit Modal
  const [tradeModalOpen, setTradeModalOpen] = useState(false);
  const [tradeForm, setTradeForm] = useState<TradeFormState>(() =>
    buildEmptyTradeForm(usdJpyRate),
  );
  const [tradeFormError, setTradeFormError] = useState<string | null>(null);

  const closeDetail = useCallback(() => {
    setSelectedTradeId(null);
    setEditingMemoTradeId(null);
    setConfirmDeleteId(null);
  }, []);

  const closeTradeModal = useCallback(() => {
    setTradeModalOpen(false);
    setTradeFormError(null);
  }, []);

  useBodyScrollLock(selectedTradeId !== null && !tradeModalOpen, closeDetail);
  useBodyScrollLock(tradeModalOpen, closeTradeModal);

  const {
    scrollRef: detailScrollRef,
    backdropRef: detailBackdropRef,
    progressRef: detailPullProgressRef,
    pullState: detailPullState,
  } = usePullToClose({
    enabled: selectedTradeId !== null && !tradeModalOpen,
    onClose: closeDetail,
  });

  const selectedTrade = useMemo(
    () => trades.find((t) => t.id === selectedTradeId) ?? null,
    [trades, selectedTradeId],
  );

  const selectedTradeChartContext = useMemo(() => {
    if (!selectedTrade) return null;
    const symKey = getDividendSymbolKey(selectedTrade);
    const symbolTrades = trades
      .filter((t) => getDividendSymbolKey(t) === symKey)
      .sort((a, b) => b.tradeDate.localeCompare(a.tradeDate));
    const matchingHoldings = holdings.filter(
      (h) => getDividendSymbolKey(h) === symKey,
    );

    let currentPrice = selectedTrade.price;
    let avgCost: number | undefined;
    let updatedAt: string | undefined = symbolTrades[0]?.tradeDate.slice(0, 10);

    if (matchingHoldings.length > 0) {
      let totalQty = 0;
      let weightedCost = 0;
      let latestUpdated = "";
      let latestPrice = matchingHoldings[0].currentPrice;
      for (const h of matchingHoldings) {
        totalQty += h.quantity;
        weightedCost += h.avgCost * h.quantity;
        if (h.updatedAt >= latestUpdated) {
          latestUpdated = h.updatedAt;
          latestPrice = h.currentPrice;
        }
      }
      currentPrice = latestPrice;
      avgCost = totalQty > 0 ? weightedCost / totalQty : undefined;
      if (latestUpdated) {
        updatedAt = latestUpdated;
      }
    } else if (symbolTrades.length > 0) {
      currentPrice = symbolTrades[0].price;
    }

    const refIso = (updatedAt ?? selectedTrade.tradeDate).slice(0, 10);
    const tradeIso = selectedTrade.tradeDate.slice(0, 10);
    const refMs = Date.parse(`${refIso}T00:00:00Z`);
    const tradeMs = Date.parse(`${tradeIso}T00:00:00Z`);
    const diffDays =
      Number.isFinite(refMs) && Number.isFinite(tradeMs)
        ? Math.max(0, (refMs - tradeMs) / 86_400_000)
        : 0;
    const defaultRange: PriceHistoryRange =
      diffDays > 1050 ? "all" : diffDays > 350 ? "3y" : "1y";

    return {
      symKey,
      symbolTrades,
      currentPrice,
      avgCost,
      updatedAt,
      isCurrentlyHeld: matchingHoldings.length > 0,
      defaultRange,
    };
  }, [selectedTrade, trades, holdings]);

  const availableYears = useMemo(() => {
    const years = new Set<string>();
    for (const t of trades) {
      const y = t.tradeDate.slice(0, 4);
      if (/^\d{4}$/.test(y)) years.add(y);
    }
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [trades]);

  const availableTags = useMemo(() => {
    const set = new Set<string>();
    for (const t of trades) {
      for (const tag of t.tags ?? []) {
        if (tag.trim()) set.add(tag.trim());
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, "ja"));
  }, [trades]);

  const effectiveYear =
    yearFilter === "ALL" || availableYears.includes(yearFilter)
      ? yearFilter
      : "ALL";

  const effectiveTag =
    tagFilter === "ALL" || availableTags.includes(tagFilter)
      ? tagFilter
      : "ALL";

  const filteredTrades = useMemo(() => {
    const q = query.trim().toLowerCase();
    return trades
      .filter((t) => {
        if (sideFilter !== "ALL" && t.side !== sideFilter) return false;
        if (marketFilter !== "ALL" && t.market !== marketFilter) return false;
        if (accountFilter !== "ALL" && t.accountType !== accountFilter) {
          return false;
        }
        if (effectiveTag !== "ALL" && !(t.tags ?? []).includes(effectiveTag)) {
          return false;
        }
        if (effectiveYear !== "ALL" && !t.tradeDate.startsWith(effectiveYear)) {
          return false;
        }
        const day = t.tradeDate.slice(0, 10);
        if (dateFrom && day < dateFrom) return false;
        if (dateTo && day > dateTo) return false;
        if (q) {
          const hay =
            `${t.symbol} ${t.name} ${t.memo ?? ""} ${(t.tags ?? []).join(" ")} ${t.source}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => b.tradeDate.localeCompare(a.tradeDate));
  }, [
    trades,
    sideFilter,
    marketFilter,
    accountFilter,
    effectiveTag,
    effectiveYear,
    dateFrom,
    dateTo,
    query,
  ]);

  const totalPages =
    pageSize === 0 ? 1 : Math.max(1, Math.ceil(filteredTrades.length / pageSize));
  const currentPage = Math.min(page, totalPages);

  const paginatedTrades = useMemo(() => {
    if (pageSize === 0) return filteredTrades;
    const start = (currentPage - 1) * pageSize;
    return filteredTrades.slice(start, start + pageSize);
  }, [filteredTrades, pageSize, currentPage]);

  const monthlyGroups = useMemo<MonthlyTradeGroup[]>(() => {
    const map = new Map<string, MonthlyTradeGroup>();
    for (const t of paginatedTrades) {
      const monthKey = t.tradeDate.slice(0, 7) || "不明";
      let group = map.get(monthKey);
      if (!group) {
        group = {
          monthKey,
          label: formatMonthLabel(monthKey),
          trades: [],
          buyTotalJpy: 0,
          sellTotalJpy: 0,
          realizedPnlJpy: 0,
        };
        map.set(monthKey, group);
      }
      group.trades.push(t);
      if (t.side === "BUY") {
        group.buyTotalJpy += t.settlementAmountJpy;
      } else {
        group.sellTotalJpy += t.settlementAmountJpy;
        if (typeof t.realizedPnlJpy === "number") {
          group.realizedPnlJpy += t.realizedPnlJpy;
        }
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      b.monthKey.localeCompare(a.monthKey),
    );
  }, [paginatedTrades]);

  const summary = useMemo(() => {
    let buyCount = 0;
    let sellCount = 0;
    let buyTotalJpy = 0;
    let sellTotalJpy = 0;
    let realizedPnlJpy = 0;

    for (const t of filteredTrades) {
      if (t.side === "BUY") {
        buyCount += 1;
        buyTotalJpy += t.settlementAmountJpy;
      } else {
        sellCount += 1;
        sellTotalJpy += t.settlementAmountJpy;
        if (typeof t.realizedPnlJpy === "number") {
          realizedPnlJpy += t.realizedPnlJpy;
        }
      }
    }

    return {
      buyCount,
      sellCount,
      buyTotalJpy,
      sellTotalJpy,
      realizedPnlJpy,
    };
  }, [filteredTrades]);

  const hasActiveFilters =
    sideFilter !== "ALL" ||
    marketFilter !== "ALL" ||
    accountFilter !== "ALL" ||
    effectiveTag !== "ALL" ||
    effectiveYear !== "ALL" ||
    dateFrom !== "" ||
    dateTo !== "" ||
    query.trim() !== "";

  const resetFilters = () => {
    setSideFilter("ALL");
    setMarketFilter("ALL");
    setAccountFilter("ALL");
    setTagFilter("ALL");
    setYearFilter("ALL");
    setDateFrom("");
    setDateTo("");
    setQuery("");
    setPage(1);
  };

  const derivedFxMap = useMemo(
    () => deriveAcquisitionFxRates(trades),
    [trades],
  );

  const matchingFormHolding = useMemo(() => {
    if (!tradeForm.name.trim() && !tradeForm.symbol.trim()) return null;
    return findMatchingHolding(holdings, {
      market: tradeForm.market,
      accountType: tradeForm.accountType,
      symbol: tradeForm.symbol,
      name: tradeForm.name,
    });
  }, [
    holdings,
    tradeForm.market,
    tradeForm.accountType,
    tradeForm.symbol,
    tradeForm.name,
  ]);

  const estimatedSellRealizedPnl = useMemo(() => {
    if (tradeForm.side !== "SELL" || !matchingFormHolding) return null;
    const qty = Number(tradeForm.quantity);
    const price = Number(tradeForm.price);
    const fee = Number(tradeForm.fee) || 0;
    const fx =
      tradeForm.market === "US"
        ? Number(tradeForm.fxRate) > 0
          ? Number(tradeForm.fxRate)
          : usdJpyRate
        : 1;
    return estimateSellRealizedPnlJpy({
      holding: matchingFormHolding,
      sellQuantity: qty,
      sellPrice: price,
      feeNative: fee,
      sellFxRate: fx,
      derivedFxMap,
    });
  }, [
    tradeForm.side,
    tradeForm.quantity,
    tradeForm.price,
    tradeForm.fee,
    tradeForm.market,
    tradeForm.fxRate,
    matchingFormHolding,
    usdJpyRate,
    derivedFxMap,
  ]);

  const holdingSyncPreview = useMemo(() => {
    if (tradeForm.editingId) return null;
    const qty = Number(tradeForm.quantity);
    const price = Number(tradeForm.price);
    if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price < 0) {
      return null;
    }
    if (!tradeForm.name.trim() && !tradeForm.symbol.trim()) return null;
    const draftTrade: Trade = {
      id: "__preview__",
      tradeDate: tradeForm.tradeDate || "2026-12-18",
      symbol: tradeForm.symbol.trim().toUpperCase(),
      name: tradeForm.name.trim() || tradeForm.symbol.trim().toUpperCase(),
      market: tradeForm.market,
      currency: tradeForm.market === "US" ? "USD" : "JPY",
      accountType: tradeForm.accountType,
      side: tradeForm.side,
      quantity: qty,
      price,
      fee: Math.max(0, Number(tradeForm.fee) || 0),
      tax: Math.max(0, Number(tradeForm.tax) || 0),
      fxRate:
        tradeForm.market === "US"
          ? Number(tradeForm.fxRate) > 0
            ? Number(tradeForm.fxRate)
            : usdJpyRate
          : undefined,
      settlementAmountJpy: 0,
      source: "手動登録",
    };
    return applyTradeToHoldings(holdings, draftTrade, usdJpyRate, derivedFxMap);
  }, [tradeForm, holdings, usdJpyRate, derivedFxMap]);

  // Manual Trade Create/Edit Handlers
  const openCreateTradeModal = () => {
    setTradeForm(buildEmptyTradeForm(usdJpyRate));
    setTradeFormError(null);
    setTradeModalOpen(true);
  };

  const openEditTradeModal = (trade: Trade) => {
    setTradeForm({
      editingId: trade.id,
      tradeDate: trade.tradeDate.slice(0, 10),
      settlementDate: trade.settlementDate?.slice(0, 10) ?? "",
      side: trade.side,
      market: trade.market,
      accountType: trade.accountType,
      symbol: trade.symbol,
      name: trade.name,
      quantity: String(trade.quantity),
      price: String(trade.price),
      fee: String(trade.fee),
      tax: String(trade.tax),
      fxRate: trade.fxRate ? String(trade.fxRate) : usdJpyRate.toFixed(2),
      settlementAmountJpy: String(trade.settlementAmountJpy),
      settlementManual: true,
      realizedPnlJpy:
        typeof trade.realizedPnlJpy === "number"
          ? String(trade.realizedPnlJpy)
          : "",
      memo: trade.memo ?? "",
      review: trade.review ?? "",
      tags: trade.tags ? [...trade.tags] : [],
      customTagInput: "",
      syncHoldingOnCreate: false,
    });
    setTradeFormError(null);
    setTradeModalOpen(true);
  };

  const handlePrefillTradeFromHolding = (holdingId: string) => {
    const h = holdings.find((item) => item.id === holdingId);
    if (!h) return;
    setTradeForm((prev) => ({
      ...prev,
      market: h.market,
      accountType: h.accountType,
      symbol: h.symbol,
      name: h.name,
      price: String(h.currentPrice),
      fxRate: h.currency === "USD" ? usdJpyRate.toFixed(2) : prev.fxRate,
      settlementManual: false,
    }));
  };

  const toggleFormTag = (tag: string) => {
    setTradeForm((prev) => ({
      ...prev,
      tags: prev.tags.includes(tag)
        ? prev.tags.filter((t) => t !== tag)
        : [...prev.tags, tag],
    }));
  };

  const addCustomFormTag = () => {
    const cleaned = tradeForm.customTagInput.trim().replace(/^#/, "");
    if (!cleaned) return;
    setTradeForm((prev) => ({
      ...prev,
      tags: prev.tags.includes(cleaned) ? prev.tags : [...prev.tags, cleaned],
      customTagInput: "",
    }));
  };

  const handleSaveTradeForm = (e: React.FormEvent) => {
    e.preventDefault();
    const name = tradeForm.name.trim();
    const symbol = tradeForm.symbol.trim().toUpperCase();
    const qty = Number(tradeForm.quantity);
    const price = Number(tradeForm.price);
    const fee = Number(tradeForm.fee) || 0;
    const tax = Number(tradeForm.tax) || 0;
    const fxRateNum =
      tradeForm.market === "US"
        ? Number(tradeForm.fxRate) > 0
          ? Number(tradeForm.fxRate)
          : usdJpyRate
        : undefined;

    if (!tradeForm.tradeDate) {
      setTradeFormError("約定日を入力してください。");
      return;
    }
    if (!name) {
      setTradeFormError("銘柄名 / ファンド名を入力してください。");
      return;
    }
    if (tradeForm.market !== "FUND" && !symbol) {
      setTradeFormError(
        "日本株・米国株は証券コードまたはティッカーを入力してください。",
      );
      return;
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      setTradeFormError("数量は 0 より大きい数値を入力してください。");
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      setTradeFormError("約定単価は 0 以上の数値を入力してください。");
      return;
    }

    const estimatedSettlement = computeEstimatedSettlementJpy(
      tradeForm,
      usdJpyRate,
    );
    const settlementAmountJpy =
      tradeForm.settlementManual && tradeForm.settlementAmountJpy.trim() !== ""
        ? Number(tradeForm.settlementAmountJpy)
        : estimatedSettlement;

    if (!Number.isFinite(settlementAmountJpy) || settlementAmountJpy < 0) {
      setTradeFormError("受渡金額（円換算）を正しく入力してください。");
      return;
    }

    const realizedPnlNum =
      tradeForm.side === "SELL"
        ? tradeForm.realizedPnlJpy.trim() !== ""
          ? Number(tradeForm.realizedPnlJpy)
          : !tradeForm.editingId &&
              tradeForm.syncHoldingOnCreate &&
              estimatedSellRealizedPnl !== null
            ? estimatedSellRealizedPnl
            : undefined
        : undefined;
    if (realizedPnlNum !== undefined && !Number.isFinite(realizedPnlNum)) {
      setTradeFormError("実現損益は数値で入力してください。");
      return;
    }

    const existing = tradeForm.editingId
      ? trades.find((t) => t.id === tradeForm.editingId)
      : undefined;

    const nextTrade: Trade = {
      id:
        tradeForm.editingId ??
        `manual-t-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      tradeDate: tradeForm.tradeDate,
      settlementDate: tradeForm.settlementDate || undefined,
      symbol: tradeForm.market === "FUND" ? symbol : symbol,
      name,
      market: tradeForm.market,
      currency: tradeForm.market === "US" ? "USD" : "JPY",
      accountType: tradeForm.accountType,
      side: tradeForm.side,
      quantity: qty,
      price,
      fee: Math.max(0, fee),
      tax: Math.max(0, tax),
      fxRate: fxRateNum,
      settlementAmountJpy: Math.round(settlementAmountJpy),
      realizedPnlJpy:
        realizedPnlNum !== undefined ? Math.round(realizedPnlNum) : undefined,
      source: existing?.source ?? "手動登録",
      memo: tradeForm.memo.trim() || undefined,
      review:
        tradeForm.side === "SELL" && tradeForm.review
          ? tradeForm.review
          : undefined,
      tags: tradeForm.tags.length > 0 ? tradeForm.tags : undefined,
    };

    if (tradeForm.editingId) {
      updateTrade(nextTrade);
    } else {
      const syncOutcome = addTrade(nextTrade, {
        syncHolding: tradeForm.syncHoldingOnCreate,
      });
      if (syncOutcome && syncOutcome.action !== "unchanged") {
        const displayTitle = symbol ? `${symbol} ${name}` : name;
        if (syncOutcome.action === "created") {
          setSyncFeedback(
            `売買を登録し、保有銘柄に「${displayTitle}」（${formatQuantity(qty, nextTrade.market)}）を新規追加しました。`,
          );
        } else if (syncOutcome.action === "closed") {
          setSyncFeedback(
            `売却を登録し、「${displayTitle}」を全数量売却として保有銘柄から除外しました（誤操作時は世代履歴から復元可能）。`,
          );
        } else if (
          typeof syncOutcome.beforeQuantity === "number" &&
          typeof syncOutcome.afterQuantity === "number"
        ) {
          setSyncFeedback(
            `売買を登録し、保有銘柄「${displayTitle}」の数量を ${formatQuantity(syncOutcome.beforeQuantity, nextTrade.market)} → ${formatQuantity(syncOutcome.afterQuantity, nextTrade.market)} に自動更新しました。`,
          );
        }
      }
    }
    setTradeModalOpen(false);
    setTradeFormError(null);
  };

  // Inline Memo & Tag Editor inside Trade Detail Modal
  const openInlineMemoEditor = (trade: Trade) => {
    setMemoDraft(trade.memo ?? "");
    setReviewDraft(trade.review ?? "");
    setTagsDraft(trade.tags ? [...trade.tags] : []);
    setInlineCustomTag("");
    setEditingMemoTradeId(trade.id);
  };

  const toggleInlineTag = (tag: string) => {
    setTagsDraft((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );
  };

  const addInlineCustomTag = () => {
    const cleaned = inlineCustomTag.trim().replace(/^#/, "");
    if (!cleaned) return;
    setTagsDraft((prev) => (prev.includes(cleaned) ? prev : [...prev, cleaned]));
    setInlineCustomTag("");
  };

  const handleSaveInlineMemo = (trade: Trade) => {
    updateTrade({
      ...trade,
      memo: memoDraft.trim() || undefined,
      review: trade.side === "SELL" && reviewDraft ? reviewDraft : undefined,
      tags: tagsDraft.length > 0 ? tagsDraft : undefined,
    });
    setEditingMemoTradeId(null);
  };

  const handleDeleteTrade = (tradeId: string) => {
    deleteTrade(tradeId);
    setConfirmDeleteId(null);
    if (selectedTradeId === tradeId) {
      setSelectedTradeId(null);
    }
  };

  const renderDesktopRow = (trade: Trade) => (
    <tr
      key={trade.id}
      onClick={() => {
        setSelectedTradeId(trade.id);
        setEditingMemoTradeId(null);
        setConfirmDeleteId(null);
      }}
      className="cursor-pointer transition-colors hover:bg-brand-soft/45"
    >
      <td className="tabular-nums px-4 py-3.5 text-ink-secondary">
        {formatDateJP(trade.tradeDate)}
      </td>
      <td className="px-4 py-3.5">
        <span
          className={`inline-flex rounded-md px-2 py-0.5 text-xs font-semibold ${
            trade.side === "BUY"
              ? "bg-brand-soft text-brand"
              : "bg-amber-50 text-amber-800"
          }`}
        >
          {SIDE_LABELS[trade.side]}
        </span>
      </td>
      <td className="px-4 py-3.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {trade.market !== "FUND" && (
            <span className="font-mono text-xs font-semibold text-brand">
              {trade.symbol}
            </span>
          )}
          <span
            className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
              trade.market === "FUND"
                ? "bg-teal-50 text-teal-800"
                : "bg-subtle text-ink-secondary"
            }`}
          >
            {MARKET_LABELS[trade.market]}
          </span>
          <span className="rounded bg-brand-soft px-1.5 py-0.5 text-[11px] font-medium text-brand">
            {ACCOUNT_LABELS[trade.accountType]}
          </span>
          {trade.tags &&
            trade.tags.map((tag) => (
              <span
                key={tag}
                className="rounded-full border border-hairline bg-subtle/70 px-2 py-0.5 text-[10px] font-medium text-ink-secondary"
              >
                #{tag}
              </span>
            ))}
        </div>
        <div className="mt-0.5 font-medium text-ink">{trade.name}</div>
        {trade.memo && (
          <div className="mt-0.5 max-w-sm truncate text-[11px] text-ink-muted">
            {trade.memo}
          </div>
        )}
      </td>
      <td className="tabular-nums whitespace-nowrap px-4 py-3.5 text-right font-medium text-ink">
        {formatQuantity(trade.quantity, trade.market)}
      </td>
      <td className="tabular-nums whitespace-nowrap px-4 py-3.5 text-right text-ink-secondary">
        <div>{formatCurrency(trade.price, trade.currency)}</div>
        {trade.fxRate && (
          <div className="text-[11px] text-ink-muted">
            @¥{trade.fxRate.toFixed(2)}
          </div>
        )}
      </td>
      <td className="tabular-nums whitespace-nowrap px-4 py-3.5 text-right font-semibold text-ink">
        {formatJpyMasked(trade.settlementAmountJpy, privacyMode)}
      </td>
      <td className="tabular-nums whitespace-nowrap px-4 py-3.5 text-right">
        {typeof trade.realizedPnlJpy === "number" ? (
          <span
            className={`font-semibold ${
              trade.realizedPnlJpy >= 0 ? "text-gain" : "text-loss"
            }`}
          >
            {formatJpyMasked(trade.realizedPnlJpy, privacyMode, true)}
          </span>
        ) : (
          <span className="text-ink-muted">—</span>
        )}
      </td>
    </tr>
  );

  const renderMobileCard = (trade: Trade) => (
    <button
      key={trade.id}
      type="button"
      onClick={() => {
        setSelectedTradeId(trade.id);
        setEditingMemoTradeId(null);
        setConfirmDeleteId(null);
      }}
      className="block w-full rounded-xl border border-hairline bg-card p-4 text-left shadow-2xs transition-colors active:bg-subtle/60"
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5">
          <span className="tabular-nums font-medium text-ink-secondary">
            {formatDateJP(trade.tradeDate)}
          </span>
          <span
            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
              trade.side === "BUY"
                ? "bg-brand-soft text-brand"
                : "bg-amber-50 text-amber-800"
            }`}
          >
            {SIDE_LABELS[trade.side]}
          </span>
          <span className="rounded bg-subtle px-1.5 py-0.5 text-[10px] font-medium text-ink-secondary">
            {ACCOUNT_LABELS[trade.accountType]}
          </span>
        </div>
        <span
          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
            trade.market === "FUND"
              ? "bg-teal-50 text-teal-800"
              : "text-ink-muted"
          }`}
        >
          {MARKET_LABELS[trade.market]}
        </span>
      </div>

      <div className="mt-2 flex items-baseline justify-between gap-3">
        <div className="min-w-0">
          {trade.market !== "FUND" && (
            <span className="mr-1.5 font-mono text-xs font-semibold text-brand">
              {trade.symbol}
            </span>
          )}
          <span className="text-sm font-semibold text-ink">{trade.name}</span>
        </div>
        <div className="tabular-nums shrink-0 text-sm font-bold text-ink">
          {formatJpyMasked(trade.settlementAmountJpy, privacyMode)}
        </div>
      </div>

      {((trade.tags && trade.tags.length > 0) || trade.memo) && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {trade.tags?.map((tag) => (
            <span
              key={tag}
              className="rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-medium text-brand"
            >
              #{tag}
            </span>
          ))}
          {trade.memo && (
            <span className="line-clamp-1 text-[11px] text-ink-muted">
              {trade.memo}
            </span>
          )}
        </div>
      )}

      <div className="tabular-nums mt-2 flex items-center justify-between border-t border-hairline pt-2 text-xs text-ink-secondary">
        <span>
          {formatQuantity(trade.quantity, trade.market)} ×{" "}
          {formatCurrency(trade.price, trade.currency)}
          {trade.fxRate ? ` (@¥${trade.fxRate.toFixed(1)})` : ""}
        </span>
        {typeof trade.realizedPnlJpy === "number" && (
          <span
            className={`font-semibold ${
              trade.realizedPnlJpy >= 0 ? "text-gain" : "text-loss"
            }`}
          >
            損益 {formatJpyMasked(trade.realizedPnlJpy, privacyMode, true)}
          </span>
        )}
      </div>
    </button>
  );

  const estimatedFormSettlement = computeEstimatedSettlementJpy(
    tradeForm,
    usdJpyRate,
  );

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">
            売買記録
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            約定履歴の確認・戦略タグや売買メモの記録・年別や期間指定での絞り込みができます。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            id="trades-add-manual"
            onClick={openCreateTradeModal}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-hairline bg-card px-3.5 py-2 text-xs font-semibold text-ink shadow-2xs transition-colors hover:bg-subtle sm:text-sm"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-4 w-4"
              aria-hidden="true"
            >
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            売買を手動登録
          </button>
          <Link
            id="trades-go-import"
            href="/import?kind=SBI_TRADES"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-brand-hover sm:text-sm"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-4 w-4"
              aria-hidden="true"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
            CSV取込
          </Link>
        </div>
      </div>

      {syncFeedback && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-gain-bg px-4 py-2.5 text-xs text-gain"
        >
          <span>{syncFeedback}</span>
          <button
            type="button"
            onClick={() => setSyncFeedback(null)}
            aria-label="通知を閉じる"
            className="shrink-0 rounded p-0.5 opacity-70 hover:opacity-100"
          >
            ✕
          </button>
        </div>
      )}

      {/* Summary Strip */}
      <section
        aria-label="売買記録サマリー"
        className="grid grid-cols-2 gap-3 lg:grid-cols-4"
      >
        <div className="rounded-xl border border-hairline bg-card p-4 shadow-2xs">
          <div className="text-xs font-medium text-ink-muted">表示件数</div>
          <div className="tabular-nums mt-1.5 text-xl font-bold text-ink">
            {filteredTrades.length} 件
          </div>
          <div className="tabular-nums mt-1 text-xs text-ink-muted">
            買付 {summary.buyCount} / 売却 {summary.sellCount}
          </div>
        </div>

        <div className="rounded-xl border border-hairline bg-card p-4 shadow-2xs">
          <div className="text-xs font-medium text-ink-muted">
            買付合計（円換算）
          </div>
          <div className="tabular-nums mt-1.5 text-xl font-bold text-ink">
            {formatJpyMasked(summary.buyTotalJpy, privacyMode)}
          </div>
          <div className="mt-1 text-xs text-ink-muted">受渡金額ベース</div>
        </div>

        <div className="rounded-xl border border-hairline bg-card p-4 shadow-2xs">
          <div className="text-xs font-medium text-ink-muted">
            売却合計（円換算）
          </div>
          <div className="tabular-nums mt-1.5 text-xl font-bold text-ink">
            {formatJpyMasked(summary.sellTotalJpy, privacyMode)}
          </div>
          <div className="mt-1 text-xs text-ink-muted">受渡金額ベース</div>
        </div>

        <div className="rounded-xl border border-hairline bg-card p-4 shadow-2xs">
          <div className="text-xs font-medium text-ink-muted">
            実現損益（売却分）
          </div>
          <div
            className={`tabular-nums mt-1.5 text-xl font-bold ${
              summary.realizedPnlJpy > 0
                ? "text-gain"
                : summary.realizedPnlJpy < 0
                  ? "text-loss"
                  : "text-ink"
            }`}
          >
            {formatJpyMasked(summary.realizedPnlJpy, privacyMode, true)}
          </div>
          <div className="mt-1 text-xs text-ink-muted">記録済み損益の合計</div>
        </div>
      </section>

      {/* Filters */}
      <section
        aria-label="売買記録の絞り込み"
        className="space-y-3 rounded-xl border border-hairline bg-card p-3.5 shadow-2xs sm:p-4"
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="売買区分フィルタ"
              className="inline-flex rounded-lg bg-subtle p-1"
            >
              {(["ALL", "BUY", "SELL"] as const).map((side) => (
                <button
                  key={side}
                  id={`filter-side-${side.toLowerCase()}`}
                  type="button"
                  onClick={() => {
                    setSideFilter(side);
                    setPage(1);
                  }}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                    sideFilter === side
                      ? "bg-card text-ink shadow-2xs"
                      : "text-ink-secondary hover:text-ink"
                  }`}
                >
                  {side === "ALL" ? "すべて" : SIDE_LABELS[side]}
                </button>
              ))}
            </div>

            <select
              id="trades-filter-year"
              aria-label="年フィルタ"
              value={effectiveYear}
              onChange={(e) => {
                setYearFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-hairline bg-card px-3 py-1.5 text-xs font-medium text-ink focus:border-brand focus:outline-none"
            >
              <option value="ALL">すべての年</option>
              {availableYears.map((y) => (
                <option key={y} value={y}>
                  {y}年
                </option>
              ))}
            </select>

            <select
              id="trades-filter-market"
              aria-label="市場フィルタ"
              value={marketFilter}
              onChange={(e) => {
                setMarketFilter(e.target.value as "ALL" | Market);
                setPage(1);
              }}
              className="rounded-lg border border-hairline bg-card px-3 py-1.5 text-xs font-medium text-ink focus:border-brand focus:outline-none"
            >
              <option value="ALL">すべての資産</option>
              <option value="JP">日本株</option>
              <option value="US">米国株</option>
              <option value="FUND">投資信託</option>
            </select>

            <select
              id="trades-filter-account"
              aria-label="口座区分フィルタ"
              value={accountFilter}
              onChange={(e) => {
                setAccountFilter(e.target.value as "ALL" | AccountType);
                setPage(1);
              }}
              className="rounded-lg border border-hairline bg-card px-3 py-1.5 text-xs font-medium text-ink focus:border-brand focus:outline-none"
            >
              <option value="ALL">すべての口座</option>
              <option value="SPECIFIC">特定口座</option>
              <option value="NISA_GROWTH">NISA（成長投資枠）</option>
              <option value="NISA_TSUMITATE">NISA（つみたて）</option>
              <option value="NISA_LEGACY">旧NISA・旧つみたてNISA</option>
              <option value="GENERAL">一般口座</option>
            </select>

            {availableTags.length > 0 && (
              <select
                id="trades-filter-tag"
                aria-label="戦略タグフィルタ"
                value={effectiveTag}
                onChange={(e) => {
                  setTagFilter(e.target.value);
                  setPage(1);
                }}
                className="rounded-lg border border-hairline bg-card px-3 py-1.5 text-xs font-medium text-ink focus:border-brand focus:outline-none"
              >
                <option value="ALL">すべてのタグ</option>
                {availableTags.map((tag) => (
                  <option key={tag} value={tag}>
                    #{tag}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="relative w-full lg:w-64">
            <input
              id="search-trades"
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="コード・銘柄名・メモ・タグ検索..."
              className="w-full rounded-lg border border-hairline bg-canvas/60 py-1.5 pr-3 pl-8 text-sm text-ink placeholder:text-ink-muted focus:border-brand focus:bg-card focus:outline-none"
            />
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.3-4.3" />
            </svg>
          </div>
        </div>

        {/* Date Range, Display Mode & Page Size Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-hairline pt-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-ink-muted">期間指定:</span>
            <input
              id="trades-date-from"
              type="date"
              aria-label="開始日"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(1);
              }}
              className="tabular-nums rounded-lg border border-hairline bg-card px-2.5 py-1 text-xs text-ink focus:border-brand focus:outline-none"
            />
            <span className="text-ink-muted">〜</span>
            <input
              id="trades-date-to"
              type="date"
              aria-label="終了日"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
              className="tabular-nums rounded-lg border border-hairline bg-card px-2.5 py-1 text-xs text-ink focus:border-brand focus:outline-none"
            />
            {hasActiveFilters && (
              <button
                type="button"
                id="trades-reset-filters"
                onClick={resetFilters}
                className="rounded-md px-2 py-1 text-xs font-semibold text-brand hover:bg-brand-soft"
              >
                条件クリア
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="表示形式"
              className="inline-flex rounded-lg bg-subtle p-0.5"
            >
              <button
                type="button"
                id="trades-view-flat"
                onClick={() => setDisplayMode("flat")}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  displayMode === "flat"
                    ? "bg-card text-brand shadow-2xs"
                    : "text-ink-secondary hover:text-ink"
                }`}
              >
                一覧
              </button>
              <button
                type="button"
                id="trades-view-monthly"
                onClick={() => setDisplayMode("monthly")}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  displayMode === "monthly"
                    ? "bg-card text-brand shadow-2xs"
                    : "text-ink-secondary hover:text-ink"
                }`}
              >
                月別グループ
              </button>
            </div>

            <select
              id="trades-page-size"
              aria-label="表示件数"
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value) as PageSizeOption);
                setPage(1);
              }}
              className="rounded-lg border border-hairline bg-card px-2.5 py-1 text-[11px] font-medium text-ink focus:border-brand focus:outline-none"
            >
              <option value={30}>30件ずつ</option>
              <option value={50}>50件ずつ</option>
              <option value={100}>100件ずつ</option>
              <option value={0}>全件表示</option>
            </select>
          </div>
        </div>
      </section>

      {/* Trade List */}
      {filteredTrades.length === 0 ? (
        <div className="rounded-xl border border-hairline bg-card px-6 py-12 text-center">
          <p className="text-sm font-medium text-ink">
            条件に一致する売買記録がありません。
          </p>
          <p className="mt-1 text-xs text-ink-muted">
            検索条件や期間指定をクリアするか、手動登録・CSVインポートで約定履歴を追加してください。
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={openCreateTradeModal}
              className="rounded-lg border border-hairline bg-card px-4 py-2 text-xs font-semibold text-ink hover:bg-subtle"
            >
              ＋ 売買を手動登録
            </button>
          </div>
        </div>
      ) : displayMode === "monthly" ? (
        <div className="space-y-4">
          {monthlyGroups.map((group) => (
            <section
              key={group.monthKey}
              className="overflow-hidden rounded-xl border border-hairline bg-card shadow-2xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline bg-subtle/70 px-4 py-2.5 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-ink">{group.label}</span>
                  <span className="tabular-nums rounded bg-card px-1.5 py-0.5 text-[11px] font-medium text-ink-secondary">
                    {group.trades.length}件
                  </span>
                </div>
                <div className="tabular-nums flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-ink-secondary">
                  {group.buyTotalJpy > 0 && (
                    <span>
                      買付{" "}
                      <strong className="text-ink">
                        {formatJpyMasked(group.buyTotalJpy, privacyMode)}
                      </strong>
                    </span>
                  )}
                  {group.sellTotalJpy > 0 && (
                    <span>
                      売却{" "}
                      <strong className="text-ink">
                        {formatJpyMasked(group.sellTotalJpy, privacyMode)}
                      </strong>
                    </span>
                  )}
                  {group.realizedPnlJpy !== 0 && (
                    <span>
                      損益{" "}
                      <strong
                        className={
                          group.realizedPnlJpy >= 0 ? "text-gain" : "text-loss"
                        }
                      >
                        {formatJpyMasked(
                          group.realizedPnlJpy,
                          privacyMode,
                          true,
                        )}
                      </strong>
                    </span>
                  )}
                </div>
              </div>

              {/* Desktop rows */}
              <div className="hidden overflow-x-auto lg:block">
                <table className="w-full border-collapse text-left text-sm">
                  <tbody className="divide-y divide-hairline">
                    {group.trades.map(renderDesktopRow)}
                  </tbody>
                </table>
              </div>

              {/* Mobile cards inside group */}
              <div className="space-y-2 p-2.5 lg:hidden">
                {group.trades.map(renderMobileCard)}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden overflow-hidden rounded-xl border border-hairline bg-card shadow-2xs lg:block">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-hairline bg-subtle/60 text-xs font-semibold text-ink-secondary">
                    <th className="px-4 py-3">約定日</th>
                    <th className="px-4 py-3">区分</th>
                    <th className="px-4 py-3">銘柄 / タグ・メモ</th>
                    <th className="px-4 py-3 text-right">数量</th>
                    <th className="px-4 py-3 text-right">約定単価</th>
                    <th className="px-4 py-3 text-right">受渡金額（円換算）</th>
                    <th className="px-4 py-3 text-right">実現損益</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {paginatedTrades.map(renderDesktopRow)}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Ledger Cards */}
          <div className="space-y-2.5 lg:hidden">
            {paginatedTrades.map(renderMobileCard)}
          </div>
        </>
      )}

      {/* Pagination Bar */}
      {filteredTrades.length > 0 && totalPages > 1 && (
        <nav
          aria-label="売買記録のページ移動"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-hairline bg-card px-4 py-3 text-xs shadow-2xs"
        >
          <span className="tabular-nums text-ink-secondary">
            {filteredTrades.length}件中{" "}
            <strong className="text-ink">
              {(currentPage - 1) * pageSize + 1}〜
              {Math.min(currentPage * pageSize, filteredTrades.length)}件
            </strong>{" "}
            を表示（{currentPage} / {totalPages}ページ）
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded-lg border border-hairline bg-card px-3 py-1.5 font-semibold text-ink-secondary transition-colors hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-40"
            >
              ← 前へ
            </button>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="rounded-lg border border-hairline bg-card px-3 py-1.5 font-semibold text-ink-secondary transition-colors hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-40"
            >
              次へ →
            </button>
          </div>
        </nav>
      )}

      {/* Trade Detail Modal */}
      {selectedTrade && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center overscroll-contain sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="trade-detail-title"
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
            onClick={(e) => e.stopPropagation()}
          >
            <PullToCloseHandle
              pullState={detailPullState}
              progressRef={detailPullProgressRef}
            />
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`rounded px-2 py-0.5 text-xs font-semibold ${
                      selectedTrade.side === "BUY"
                        ? "bg-brand-soft text-brand"
                        : "bg-amber-50 text-amber-800"
                    }`}
                  >
                    {SIDE_LABELS[selectedTrade.side]}
                  </span>
                  {selectedTrade.market !== "FUND" && (
                    <span className="font-mono text-xs font-bold text-brand">
                      {selectedTrade.symbol}
                    </span>
                  )}
                  <span
                    className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                      selectedTrade.market === "FUND"
                        ? "bg-teal-50 text-teal-800"
                        : "bg-subtle text-ink-secondary"
                    }`}
                  >
                    {MARKET_LABELS[selectedTrade.market]}
                  </span>
                  <span className="rounded bg-subtle px-1.5 py-0.5 text-[11px] text-ink-secondary">
                    {ACCOUNT_LABELS[selectedTrade.accountType]}
                  </span>
                </div>
                <h2
                  id="trade-detail-title"
                  className="mt-1.5 text-lg font-bold text-ink"
                >
                  {selectedTrade.name}
                </h2>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => openEditTradeModal(selectedTrade)}
                  className="rounded-lg border border-hairline px-2.5 py-1.5 text-xs font-semibold text-ink-secondary hover:bg-subtle hover:text-ink"
                >
                  編集
                </button>
                {confirmDeleteId === selectedTrade.id ? (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleDeleteTrade(selectedTrade.id)}
                      className="rounded-lg bg-loss px-2.5 py-1.5 text-xs font-semibold text-white"
                    >
                      削除確定
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="rounded-lg px-2 py-1.5 text-xs text-ink-muted hover:bg-subtle"
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(selectedTrade.id)}
                    className="rounded-lg border border-hairline px-2.5 py-1.5 text-xs font-semibold text-loss hover:bg-loss-bg"
                  >
                    削除
                  </button>
                )}
                <button
                  type="button"
                  id="close-trade-detail"
                  onClick={closeDetail}
                  aria-label="閉じる"
                  className="rounded-lg p-1.5 text-ink-muted hover:bg-subtle hover:text-ink"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    className="h-5 w-5"
                    aria-hidden="true"
                  >
                    <path d="M18 6 6 18" />
                    <path d="m6 6 12 12" />
                  </svg>
                </button>
              </div>
            </div>

            <dl className="tabular-nums mt-4 divide-y divide-hairline text-sm">
              <div className="flex justify-between py-2.5">
                <dt className="text-ink-muted">約定日</dt>
                <dd className="font-medium text-ink">
                  {formatDateJP(selectedTrade.tradeDate)}
                </dd>
              </div>
              <div className="flex justify-between py-2.5">
                <dt className="text-ink-muted">受渡日</dt>
                <dd className="font-medium text-ink">
                  {selectedTrade.settlementDate
                    ? formatDateJP(selectedTrade.settlementDate)
                    : "—"}
                </dd>
              </div>
              <div className="flex justify-between py-2.5">
                <dt className="text-ink-muted">
                  {selectedTrade.market === "FUND"
                    ? "約定口数 × 基準価額（1万口）"
                    : "数量 × 約定単価"}
                </dt>
                <dd className="font-medium text-ink">
                  {formatQuantity(selectedTrade.quantity, selectedTrade.market)}{" "}
                  ×{" "}
                  {formatCurrency(selectedTrade.price, selectedTrade.currency)}
                </dd>
              </div>
              {selectedTrade.fxRate && (
                <div className="flex justify-between py-2.5">
                  <dt className="text-ink-muted">適用為替レート</dt>
                  <dd className="font-medium text-ink">
                    1 USD = ¥{selectedTrade.fxRate.toFixed(2)}
                  </dd>
                </div>
              )}
              <div className="flex justify-between py-2.5">
                <dt className="text-ink-muted">手数料 / 税額</dt>
                <dd className="font-medium text-ink-secondary">
                  {formatCurrencyMasked(
                    selectedTrade.fee,
                    selectedTrade.currency,
                    privacyMode,
                  )}{" "}
                  /{" "}
                  {formatCurrencyMasked(
                    selectedTrade.tax,
                    selectedTrade.currency,
                    privacyMode,
                  )}
                </dd>
              </div>
              <div className="flex justify-between py-2.5">
                <dt className="text-ink-muted">受渡金額（円換算）</dt>
                <dd className="font-bold text-ink">
                  {formatJpyMasked(
                    selectedTrade.settlementAmountJpy,
                    privacyMode,
                  )}
                </dd>
              </div>
              {typeof selectedTrade.realizedPnlJpy === "number" && (
                <div className="flex justify-between py-2.5">
                  <dt className="text-ink-muted">実現損益</dt>
                  <dd
                    className={`font-bold ${
                      selectedTrade.realizedPnlJpy >= 0
                        ? "text-gain"
                        : "text-loss"
                    }`}
                  >
                    {formatJpyMasked(
                      selectedTrade.realizedPnlJpy,
                      privacyMode,
                      true,
                    )}
                  </dd>
                </div>
              )}
              <div className="flex justify-between py-2.5">
                <dt className="text-ink-muted">取込元</dt>
                <dd className="text-xs font-medium text-ink-secondary">
                  {selectedTrade.source}
                </dd>
              </div>
            </dl>

            {/* Inline Memo & Strategy Tags Section */}
            <div className="mt-4 rounded-xl border border-hairline bg-subtle/60 p-3.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold text-ink-secondary">
                  売買メモ・戦略タグ
                </div>
                {editingMemoTradeId !== selectedTrade.id && (
                  <button
                    type="button"
                    onClick={() => openInlineMemoEditor(selectedTrade)}
                    className="text-[11px] font-semibold text-brand hover:underline"
                  >
                    {selectedTrade.memo ||
                    (selectedTrade.tags && selectedTrade.tags.length > 0)
                      ? "メモ・タグを編集"
                      : "メモ・タグを追加"}
                  </button>
                )}
              </div>

              {editingMemoTradeId === selectedTrade.id ? (
                <div className="mt-2.5 space-y-2.5">
                  <div className="flex flex-wrap gap-1.5">
                    {TRADE_TAG_PRESETS.map((tag) => {
                      const active = tagsDraft.includes(tag);
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => toggleInlineTag(tag)}
                          className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                            active
                              ? "bg-brand text-white"
                              : "border border-hairline bg-card text-ink-secondary hover:bg-subtle"
                          }`}
                        >
                          #{tag}
                        </button>
                      );
                    })}
                    {tagsDraft
                      .filter((t) => !TRADE_TAG_PRESETS.includes(t))
                      .map((custom) => (
                        <button
                          key={custom}
                          type="button"
                          onClick={() => toggleInlineTag(custom)}
                          className="rounded-full bg-brand px-2.5 py-1 text-[11px] font-medium text-white"
                        >
                          #{custom} ×
                        </button>
                      ))}
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={inlineCustomTag}
                      onChange={(e) => setInlineCustomTag(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addInlineCustomTag();
                        }
                      }}
                      placeholder="カスタムタグを追加..."
                      className="min-w-0 flex-1 rounded-lg border border-hairline bg-card px-2.5 py-1 text-xs text-ink focus:border-brand focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={addInlineCustomTag}
                      className="rounded-lg border border-hairline bg-card px-2.5 py-1 text-xs font-semibold text-ink-secondary hover:bg-subtle"
                    >
                      追加
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setMemoDraft((prev) =>
                          applyJournalTemplate(prev, selectedTrade.side),
                        )
                      }
                      className="rounded-lg border border-hairline bg-card px-2.5 py-1 text-[11px] font-semibold text-brand hover:bg-brand-soft"
                    >
                      ＋ {selectedTrade.side === "BUY" ? "買付" : "売却"}ジャーナルのテンプレートを挿入
                    </button>
                  </div>
                  {selectedTrade.side === "SELL" && (
                    <ReviewPicker value={reviewDraft} onChange={setReviewDraft} />
                  )}
                  <textarea
                    rows={5}
                    value={memoDraft}
                    onChange={(e) => setMemoDraft(e.target.value)}
                    placeholder="例: 決算後の押し目で買い増し。利回り4.2%水準。"
                    className="w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingMemoTradeId(null)}
                      className="rounded-lg px-3 py-1.5 text-xs font-medium text-ink-muted hover:bg-card"
                    >
                      キャンセル
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSaveInlineMemo(selectedTrade)}
                      className="rounded-lg bg-brand px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-hover"
                    >
                      保存する
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-2 space-y-2">
                  {selectedTrade.tags && selectedTrade.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {selectedTrade.tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-full bg-brand-soft px-2.5 py-0.5 text-[11px] font-medium text-brand"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  )}
                  {selectedTrade.review && (
                    <span
                      data-testid="trade-review-badge"
                      className="inline-block rounded-full border border-hairline bg-subtle px-2.5 py-0.5 text-[11px] font-semibold text-ink-secondary"
                    >
                      振り返り: {TRADE_REVIEW_LABELS[selectedTrade.review]}
                    </span>
                  )}
                  {selectedTrade.memo ? (
                    <p className="whitespace-pre-wrap leading-relaxed text-ink">
                      {selectedTrade.memo}
                    </p>
                  ) : (
                    (!selectedTrade.tags ||
                      selectedTrade.tags.length === 0) && (
                      <p className="text-[11px] text-ink-muted">
                        売買理由や戦略タグを記録しておくと、あとから振り返りやすくなります。
                      </p>
                    )
                  )}
                </div>
              )}
            </div>

            {/* Embedded Price Trend & Trade Timing Chart */}
            {selectedTradeChartContext && (
              <div className="mt-5 border-t border-hairline pt-4">
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h3 className="text-xs font-semibold text-ink-secondary">
                      価格推移・売買タイミング
                    </h3>
                    {!selectedTradeChartContext.isCurrentlyHeld && (
                      <span className="rounded bg-subtle px-1.5 py-0.5 text-[10px] font-medium text-ink-muted">
                        売却済銘柄
                      </span>
                    )}
                  </div>
                  <Link
                    href={`/charts?symbol=${encodeURIComponent(selectedTradeChartContext.symKey)}`}
                    className="text-xs font-semibold text-brand hover:underline"
                  >
                    大きいチャートで見る →
                  </Link>
                </div>

                <StockPriceChart
                  key={`${selectedTradeChartContext.symKey}-${selectedTradeChartContext.defaultRange}`}
                  symbol={selectedTrade.symbol}
                  name={selectedTrade.name}
                  market={selectedTrade.market}
                  currency={selectedTrade.currency}
                  currentPrice={selectedTradeChartContext.currentPrice}
                  avgCost={selectedTradeChartContext.avgCost}
                  updatedAt={selectedTradeChartContext.updatedAt}
                  trades={selectedTradeChartContext.symbolTrades}
                  dataMode={dataMode}
                  compact
                  defaultRange={selectedTradeChartContext.defaultRange}
                  highlightedTradeId={selectedTrade.id}
                  onSelectTrade={(trade) => {
                    if (trade && trade.id !== selectedTrade.id) {
                      setSelectedTradeId(trade.id);
                      setEditingMemoTradeId(null);
                      setConfirmDeleteId(null);
                    }
                  }}
                />

                {selectedTradeChartContext.symbolTrades.length > 1 && (
                  <div className="mt-3 rounded-xl border border-hairline bg-subtle/45 p-3">
                    <div className="flex items-center justify-between text-[11px] font-semibold text-ink-secondary">
                      <span>
                        この銘柄の売買履歴（全
                        {selectedTradeChartContext.symbolTrades.length}件）
                      </span>
                      <span className="text-[10px] font-normal text-ink-muted">
                        クリックで表示中の売買を切替
                      </span>
                    </div>
                    <div className="mt-2 max-h-36 divide-y divide-hairline overflow-y-auto rounded-lg border border-hairline bg-card">
                      {selectedTradeChartContext.symbolTrades.map((t) => {
                        const isCurrent = t.id === selectedTrade.id;
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => {
                              setSelectedTradeId(t.id);
                              setEditingMemoTradeId(null);
                              setConfirmDeleteId(null);
                            }}
                            className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs transition-colors ${
                              isCurrent
                                ? "bg-brand-soft/70 font-semibold text-ink"
                                : "hover:bg-subtle/60"
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span className="tabular-nums text-[11px] text-ink-secondary">
                                {formatDateJP(t.tradeDate)}
                              </span>
                              <span
                                className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                  t.side === "BUY"
                                    ? "bg-brand-soft text-brand"
                                    : "bg-amber-50 text-amber-800"
                                }`}
                              >
                                {SIDE_LABELS[t.side]}
                              </span>
                              <span className="truncate text-[10px] text-ink-muted">
                                {ACCOUNT_LABELS[t.accountType]}
                              </span>
                            </div>
                            <div className="tabular-nums shrink-0 text-[11px] text-ink">
                              {formatQuantity(t.quantity, t.market)} ×{" "}
                              {formatCurrency(t.price, t.currency)}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Manual Trade Create / Edit Modal */}
      {tradeModalOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center overscroll-contain sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="trade-form-title"
          onClick={closeTradeModal}
        >
          <div aria-hidden="true" className="fixed inset-0 bg-ink/40" />
          <div
            className="relative z-10 isolate max-h-[90vh] w-full overflow-y-auto overscroll-contain rounded-t-2xl border border-hairline bg-card p-5 shadow-xl [backface-visibility:hidden] [transform:translateZ(0)] sm:max-w-lg sm:rounded-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 id="trade-form-title" className="text-base font-bold text-ink">
                {tradeForm.editingId ? "売買記録を編集" : "売買記録を手動登録"}
              </h2>
              <button
                type="button"
                onClick={closeTradeModal}
                aria-label="閉じる"
                className="rounded-lg p-1 text-ink-muted hover:bg-subtle hover:text-ink"
              >
                ✕
              </button>
            </div>

            <form
              onSubmit={handleSaveTradeForm}
              className="mt-4 space-y-3.5 text-xs"
            >
              {!tradeForm.editingId && holdings.length > 0 && (
                <div>
                  <label className="block font-medium text-ink-secondary">
                    保有銘柄から入力補助（任意）
                  </label>
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) {
                        handlePrefillTradeFromHolding(e.target.value);
                      }
                    }}
                    className="mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                  >
                    <option value="">保有銘柄を選択して自動入力...</option>
                    {holdings.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.market !== "FUND" ? `${h.symbol} ` : ""}
                        {h.name}（{ACCOUNT_LABELS[h.accountType]}）
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-ink-secondary">
                    約定日 *
                  </label>
                  <input
                    type="date"
                    value={tradeForm.tradeDate}
                    onChange={(e) =>
                      setTradeForm((prev) => ({
                        ...prev,
                        tradeDate: e.target.value,
                      }))
                    }
                    required
                    className="tabular-nums mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-medium text-ink-secondary">
                    売買区分
                  </label>
                  <div className="mt-1 grid grid-cols-2 gap-1 rounded-lg bg-subtle p-1">
                    {(["BUY", "SELL"] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() =>
                          setTradeForm((prev) => ({ ...prev, side: s }))
                        }
                        className={`rounded-md py-1.5 text-xs font-semibold transition-colors ${
                          tradeForm.side === s
                            ? "bg-card text-ink shadow-2xs"
                            : "text-ink-secondary hover:text-ink"
                        }`}
                      >
                        {SIDE_LABELS[s]}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-ink-secondary">
                    資産区分
                  </label>
                  <select
                    value={tradeForm.market}
                    onChange={(e) =>
                      setTradeForm((prev) => ({
                        ...prev,
                        market: e.target.value as Market,
                        settlementManual: false,
                      }))
                    }
                    className="mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                  >
                    <option value="JP">日本株 (JPY)</option>
                    <option value="US">米国株 (USD)</option>
                    <option value="FUND">投資信託 (JPY / 1万口)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-ink-secondary">
                    口座区分
                  </label>
                  <select
                    value={tradeForm.accountType}
                    onChange={(e) =>
                      setTradeForm((prev) => ({
                        ...prev,
                        accountType: e.target.value as AccountType,
                      }))
                    }
                    className="mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                  >
                    <option value="NISA_GROWTH">NISA（成長投資枠）</option>
                    <option value="NISA_TSUMITATE">NISA（つみたて）</option>
                    <option value="SPECIFIC">特定口座</option>
                    <option value="NISA_LEGACY">旧NISA</option>
                    <option value="GENERAL">一般口座</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block font-medium text-ink-secondary">
                    コード / ティッカー
                  </label>
                  <input
                    type="text"
                    value={tradeForm.symbol}
                    onChange={(e) =>
                      setTradeForm((prev) => ({
                        ...prev,
                        symbol: e.target.value,
                      }))
                    }
                    placeholder={tradeForm.market === "US" ? "VOO" : "7203"}
                    className="mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 font-mono text-xs text-ink focus:border-brand focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-ink-secondary">
                    銘柄名 / ファンド名 *
                  </label>
                  <input
                    type="text"
                    value={tradeForm.name}
                    onChange={(e) =>
                      setTradeForm((prev) => ({ ...prev, name: e.target.value }))
                    }
                    required
                    placeholder="例: トヨタ自動車"
                    className="mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div>
                  <label className="block font-medium text-ink-secondary">
                    {tradeForm.market === "FUND" ? "口数 *" : "株数 *"}
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    required
                    value={tradeForm.quantity}
                    onChange={(e) =>
                      setTradeForm((prev) => ({
                        ...prev,
                        quantity: e.target.value,
                      }))
                    }
                    className="tabular-nums mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-medium text-ink-secondary">
                    単価 ({tradeForm.market === "US" ? "USD" : "JPY"}) *
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    required
                    value={tradeForm.price}
                    onChange={(e) =>
                      setTradeForm((prev) => ({
                        ...prev,
                        price: e.target.value,
                      }))
                    }
                    className="tabular-nums mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-medium text-ink-secondary">
                    手数料
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={tradeForm.fee}
                    onChange={(e) =>
                      setTradeForm((prev) => ({ ...prev, fee: e.target.value }))
                    }
                    className="tabular-nums mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-medium text-ink-secondary">
                    税額
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={tradeForm.tax}
                    onChange={(e) =>
                      setTradeForm((prev) => ({ ...prev, tax: e.target.value }))
                    }
                    className="tabular-nums mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {tradeForm.market === "US" && (
                  <div>
                    <label className="block font-medium text-ink-secondary">
                      適用為替レート (USD/JPY)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="1"
                      value={tradeForm.fxRate}
                      onChange={(e) =>
                        setTradeForm((prev) => ({
                          ...prev,
                          fxRate: e.target.value,
                        }))
                      }
                      className="tabular-nums mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                    />
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between">
                    <label className="font-medium text-ink-secondary">
                      受渡金額（円換算）
                    </label>
                    {tradeForm.settlementManual && (
                      <button
                        type="button"
                        onClick={() =>
                          setTradeForm((prev) => ({
                            ...prev,
                            settlementManual: false,
                            settlementAmountJpy: "",
                          }))
                        }
                        className="text-[10px] font-semibold text-brand hover:underline"
                      >
                        自動計算に戻す
                      </button>
                    )}
                  </div>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    value={
                      tradeForm.settlementManual
                        ? tradeForm.settlementAmountJpy
                        : estimatedFormSettlement > 0
                          ? String(estimatedFormSettlement)
                          : ""
                    }
                    onChange={(e) =>
                      setTradeForm((prev) => ({
                        ...prev,
                        settlementManual: true,
                        settlementAmountJpy: e.target.value,
                      }))
                    }
                    placeholder="自動計算"
                    className="tabular-nums mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs font-semibold text-ink focus:border-brand focus:outline-none"
                  />
                </div>

                {tradeForm.side === "SELL" && (
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <label className="font-medium text-ink-secondary">
                        実現損益（円・任意）
                      </label>
                      {estimatedSellRealizedPnl !== null && (
                        <button
                          type="button"
                          onClick={() =>
                            setTradeForm((prev) => ({
                              ...prev,
                              realizedPnlJpy: String(estimatedSellRealizedPnl),
                            }))
                          }
                          className="tabular-nums text-[10px] font-semibold text-brand hover:underline"
                        >
                          取得単価から試算 ({formatJpy(estimatedSellRealizedPnl, true)})
                        </button>
                      )}
                    </div>
                    <input
                      type="number"
                      step="1"
                      value={tradeForm.realizedPnlJpy}
                      onChange={(e) =>
                        setTradeForm((prev) => ({
                          ...prev,
                          realizedPnlJpy: e.target.value,
                        }))
                      }
                      placeholder={
                        !tradeForm.editingId &&
                        tradeForm.syncHoldingOnCreate &&
                        estimatedSellRealizedPnl !== null
                          ? `未入力時は概算 ${formatJpy(estimatedSellRealizedPnl, true)} を自動記録`
                          : "例: 25000 / -12000"
                      }
                      className="tabular-nums mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                    />
                  </div>
                )}
              </div>

              {/* Holding Auto-Sync Option (New Manual Trades Only) */}
              {!tradeForm.editingId && (
                <div className="rounded-xl border border-hairline bg-subtle/50 p-3">
                  <label className="flex cursor-pointer items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={tradeForm.syncHoldingOnCreate}
                      onChange={(e) =>
                        setTradeForm((prev) => ({
                          ...prev,
                          syncHoldingOnCreate: e.target.checked,
                        }))
                      }
                      className="mt-0.5 accent-brand"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-ink">
                        保有銘柄の数量・平均取得単価にも自動反映する
                      </div>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-ink-muted">
                        買付時は移動平均法で数量・取得単価（新規銘柄は保有追加）を更新し、売却時は保有数量を減算します。
                      </p>
                      {tradeForm.syncHoldingOnCreate && holdingSyncPreview && (
                        <div className="tabular-nums mt-1.5 rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-[11px] text-ink-secondary">
                          {holdingSyncPreview.action === "created" && (
                            <span>
                              反映プレビュー: 新規保有として{" "}
                              <strong className="text-brand">
                                {formatQuantity(
                                  holdingSyncPreview.afterQuantity ?? 0,
                                  tradeForm.market,
                                )}
                              </strong>{" "}
                              （取得単価{" "}
                              {formatCurrency(
                                holdingSyncPreview.afterAvgCost ?? 0,
                                tradeForm.market === "US" ? "USD" : "JPY",
                              )}
                              ）を追加
                            </span>
                          )}
                          {holdingSyncPreview.action === "updated" && (
                            <span>
                              反映プレビュー: 数量{" "}
                              <strong>
                                {formatQuantity(
                                  holdingSyncPreview.beforeQuantity ?? 0,
                                  tradeForm.market,
                                )}
                              </strong>{" "}
                              →{" "}
                              <strong className="text-brand">
                                {formatQuantity(
                                  holdingSyncPreview.afterQuantity ?? 0,
                                  tradeForm.market,
                                )}
                              </strong>
                              {tradeForm.side === "BUY" &&
                                typeof holdingSyncPreview.beforeAvgCost ===
                                  "number" &&
                                typeof holdingSyncPreview.afterAvgCost ===
                                  "number" && (
                                  <>
                                    {" "}
                                    / 平均取得単価{" "}
                                    {formatCurrency(
                                      holdingSyncPreview.beforeAvgCost,
                                      tradeForm.market === "US" ? "USD" : "JPY",
                                    )}{" "}
                                    →{" "}
                                    <strong className="text-ink">
                                      {formatCurrency(
                                        holdingSyncPreview.afterAvgCost,
                                        tradeForm.market === "US"
                                          ? "USD"
                                          : "JPY",
                                      )}
                                    </strong>
                                  </>
                                )}
                            </span>
                          )}
                          {holdingSyncPreview.action === "closed" && (
                            <span className="text-amber-800">
                              反映プレビュー: 保有全数量（
                              {formatQuantity(
                                holdingSyncPreview.beforeQuantity ?? 0,
                                tradeForm.market,
                              )}
                              ）の売却として保有銘柄リストから完了除外
                            </span>
                          )}
                          {holdingSyncPreview.action === "unchanged" && (
                            <span className="text-ink-muted">
                              該当する保有ポジションが見つからないため、売買記録のみ保存されます
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </label>
                </div>
              )}

              {/* Strategy Tags */}
              <div>
                <label className="block font-medium text-ink-secondary">
                  戦略タグ（任意）
                </label>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {TRADE_TAG_PRESETS.map((tag) => {
                    const active = tradeForm.tags.includes(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => toggleFormTag(tag)}
                        className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          active
                            ? "bg-brand text-white"
                            : "border border-hairline bg-card text-ink-secondary hover:bg-subtle"
                        }`}
                      >
                        #{tag}
                      </button>
                    );
                  })}
                  {tradeForm.tags
                    .filter((t) => !TRADE_TAG_PRESETS.includes(t))
                    .map((custom) => (
                      <button
                        key={custom}
                        type="button"
                        onClick={() => toggleFormTag(custom)}
                        className="rounded-full bg-brand px-2.5 py-1 text-[11px] font-medium text-white"
                      >
                        #{custom} ×
                      </button>
                    ))}
                </div>
                <div className="mt-2 flex gap-1.5">
                  <input
                    type="text"
                    value={tradeForm.customTagInput}
                    onChange={(e) =>
                      setTradeForm((prev) => ({
                        ...prev,
                        customTagInput: e.target.value,
                      }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addCustomFormTag();
                      }
                    }}
                    placeholder="カスタムタグを入力..."
                    className="min-w-0 flex-1 rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs text-ink focus:border-brand focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={addCustomFormTag}
                    className="rounded-lg border border-hairline bg-card px-3 py-1.5 text-xs font-semibold text-ink-secondary hover:bg-subtle"
                  >
                    追加
                  </button>
                </div>
              </div>

              <div>
                <label className="block font-medium text-ink-secondary">
                  売買メモ（任意）
                </label>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setTradeForm((prev) => ({
                        ...prev,
                        memo: applyJournalTemplate(prev.memo, prev.side),
                      }))
                    }
                    className="rounded-lg border border-hairline bg-card px-2.5 py-1 text-[11px] font-semibold text-brand hover:bg-brand-soft"
                  >
                    ＋ ジャーナルのテンプレートを挿入
                  </button>
                </div>
                <textarea
                  rows={tradeForm.memo.includes("【") ? 5 : 2}
                  value={tradeForm.memo}
                  onChange={(e) =>
                    setTradeForm((prev) => ({ ...prev, memo: e.target.value }))
                  }
                  placeholder="例: 増配発表を受けて買い増し"
                  className="mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                />
                {tradeForm.side === "SELL" && (
                  <div className="mt-2">
                    <ReviewPicker
                      value={tradeForm.review}
                      onChange={(review) =>
                        setTradeForm((prev) => ({ ...prev, review }))
                      }
                    />
                  </div>
                )}
              </div>

              {tradeFormError && (
                <div className="rounded-lg bg-loss-bg px-3 py-2 text-xs font-medium text-loss">
                  {tradeFormError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-hairline pt-3">
                <button
                  type="button"
                  onClick={closeTradeModal}
                  className="rounded-lg border border-hairline px-3.5 py-2 text-xs font-semibold text-ink-secondary hover:bg-subtle"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover"
                >
                  {tradeForm.editingId ? "変更を保存" : "売買を登録"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
