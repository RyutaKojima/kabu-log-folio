"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import {
  MARKET_LABELS,
  SIDE_LABELS,
  formatCurrency,
  formatDateJP,
  formatJpyMasked,
  formatQuantity,
} from "@/lib/format";
import type { Market, Trade } from "@/lib/types";
import type { YieldDisplayMode } from "@/lib/yield-display";

interface StockIdentityBadgesProps {
  symbol: string;
  market: Market;
  sector?: string;
  size?: "card" | "detail";
  children?: ReactNode;
}

/**
 * Shared identity badge row for both held stocks and watchlist items.
 * Keeps symbol/market/sector styling uniform while allowing domain-specific badges as children.
 */
export function StockIdentityBadges({
  symbol,
  market,
  sector,
  size = "card",
  children,
}: StockIdentityBadgesProps) {
  const isFund = market === "FUND";
  const marketTextSize = size === "detail" ? "text-[11px]" : "text-[10px]";

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {!isFund && symbol.trim() && (
        <span className="font-mono text-xs font-bold text-brand">{symbol}</span>
      )}
      <span
        className={`rounded px-1.5 py-0.5 font-medium ${marketTextSize} ${
          isFund ? "bg-teal-50 text-teal-800" : "bg-subtle text-ink-secondary"
        }`}
      >
        {MARKET_LABELS[market]}
      </span>
      {children}
      {sector && (
        <span className="rounded border border-hairline px-1.5 py-0.5 text-[10px] text-ink-muted">
          {sector}
        </span>
      )}
    </div>
  );
}

interface StockDetailHeaderProps {
  titleId: string;
  symbol: string;
  name: string;
  market: Market;
  sector?: string;
  badges?: ReactNode;
  actions?: ReactNode;
  closeButtonId?: string;
  onClose: () => void;
}

/**
 * Shared header for detail modals (holdings, watchlist, and trades).
 * Keeps symbol/market badge, stock name, and close button sticky at the top while scrolling.
 * Must be rendered as a direct child of the modal's overflow-y-auto scroll container so sticky works.
 */
export function StockDetailHeader({
  titleId,
  symbol,
  name,
  market,
  sector,
  badges,
  actions,
  closeButtonId,
  onClose,
}: StockDetailHeaderProps) {
  const isFund = market === "FUND";
  const trimmedSymbol = symbol.trim();
  const showSymbolInSticky = !isFund && Boolean(trimmedSymbol);
  const hasSecondaryRow = Boolean(
    showSymbolInSticky || badges || sector || actions,
  );

  return (
    <>
      <div
        data-testid="stock-detail-sticky-header"
        className="sticky top-0 z-20 -mx-5 rounded-t-2xl border-b border-hairline bg-card px-5 pt-2.5 pb-2.5 sm:-mx-6 sm:px-6 sm:pt-3 sm:pb-3"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-start gap-2">
            {showSymbolInSticky ? (
              <span className="mt-0.5 shrink-0 rounded bg-brand-soft px-1.5 py-0.5 font-mono text-xs font-bold text-brand">
                {trimmedSymbol}
              </span>
            ) : (
              <span
                className={`mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium ${
                  isFund
                    ? "bg-teal-50 text-teal-800"
                    : "bg-subtle text-ink-secondary"
                }`}
              >
                {MARKET_LABELS[market]}
              </span>
            )}
            <h2
              id={titleId}
              title={name}
              className="min-w-0 line-clamp-2 text-base font-bold leading-snug text-ink sm:text-lg"
            >
              {name}
            </h2>
          </div>
          <button
            type="button"
            id={closeButtonId}
            onClick={onClose}
            aria-label="閉じる"
            className="-mt-0.5 -mr-1 shrink-0 rounded-lg p-1.5 text-ink-muted transition-colors hover:bg-subtle hover:text-ink"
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

      {hasSecondaryRow && (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {showSymbolInSticky && (
              <span className="rounded bg-subtle px-1.5 py-0.5 text-[11px] font-medium text-ink-secondary">
                {MARKET_LABELS[market]}
              </span>
            )}
            {badges}
            {sector && (
              <span className="rounded border border-hairline px-1.5 py-0.5 text-[10px] text-ink-muted">
                {sector}
              </span>
            )}
          </div>
          {actions && (
            <div className="flex shrink-0 items-center gap-1.5">{actions}</div>
          )}
        </div>
      )}
    </>
  );
}

interface StockRecentTradesSectionProps {
  symbol: string;
  name: string;
  market: Market;
  trades: Trade[];
  privacyMode: boolean;
  maxItems?: number;
}

/**
 * Shared recent trades section at the bottom of held stock and watchlist detail modals.
 */
export function StockRecentTradesSection({
  symbol,
  name,
  market,
  trades,
  privacyMode,
  maxItems = 5,
}: StockRecentTradesSectionProps) {
  const visibleTrades = trades.slice(0, maxItems);
  const query = market === "FUND" ? name : symbol;

  return (
    <div className="mt-5 border-t border-hairline pt-4">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold text-ink-secondary">
          この銘柄の直近売買記録
        </h3>
        <Link
          href={`/trades?q=${encodeURIComponent(query)}`}
          className="text-xs font-semibold text-brand hover:underline"
        >
          売買記録で全件見る →
        </Link>
      </div>

      {visibleTrades.length === 0 ? (
        <p className="mt-2 text-xs text-ink-muted">
          この銘柄に紐づく売買記録はまだありません。
        </p>
      ) : (
        <ul className="mt-2.5 space-y-2">
          {visibleTrades.map((trade) => (
            <li
              key={trade.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline px-3 py-2 text-xs"
            >
              <div className="flex flex-wrap items-center gap-2">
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
                <span className="tabular-nums text-ink">
                  {formatQuantity(trade.quantity, trade.market)} ×{" "}
                  {formatCurrency(trade.price, trade.currency)}
                </span>
              </div>
              <span className="tabular-nums font-semibold text-ink">
                {formatJpyMasked(trade.settlementAmountJpy, privacyMode)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface YieldDisplayToggleProps {
  value: YieldDisplayMode;
  onChange: (next: YieldDisplayMode) => void;
  idPrefix: string;
}

/**
 * Shared segmented toggle for switching list yield display between
 * combined total yield (dividend + benefit) and dividend yield only.
 */
export function YieldDisplayToggle({
  value,
  onChange,
  idPrefix,
}: YieldDisplayToggleProps) {
  return (
    <div
      role="group"
      aria-label="利回り表示切替"
      className="inline-flex rounded-lg bg-subtle p-1"
    >
      <button
        type="button"
        id={`${idPrefix}-yield-total`}
        aria-pressed={value === "total"}
        title="配当と株主優待を合わせた総合利回りを表示"
        onClick={() => onChange("total")}
        className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors ${
          value === "total"
            ? "bg-card text-brand shadow-2xs"
            : "text-ink-secondary hover:text-ink"
        }`}
      >
        総合利回り
      </button>
      <button
        type="button"
        id={`${idPrefix}-yield-dividend`}
        aria-pressed={value === "dividend"}
        title="配当利回りのみを表示（株主優待を含まない）"
        onClick={() => onChange("dividend")}
        className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors ${
          value === "dividend"
            ? "bg-card text-brand shadow-2xs"
            : "text-ink-secondary hover:text-ink"
        }`}
      >
        配当のみ
      </button>
    </div>
  );
}
