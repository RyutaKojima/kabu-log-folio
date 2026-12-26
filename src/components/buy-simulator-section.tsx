"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import {
  computeCurrentYearNisaRemaining,
  simulatePurchase,
} from "@/lib/buy-simulator";
import {
  deriveAcquisitionFxRates,
  estimateHoldingDividend,
  evaluateHolding,
  formatCurrency,
  formatCurrencyMasked,
  formatJpyMasked,
  formatPercent,
  formatQuantity,
  getDividendSymbolKey,
  getHoldingAcquisitionFxRate,
} from "@/lib/format";
import { usePortfolio } from "@/lib/portfolio-context";
import type {
  AccountType,
  Currency,
  Market,
  ShareholderBenefit,
} from "@/lib/types";

const CLIENT_BOOT_YEAR =
  typeof window !== "undefined" ? new Date().getFullYear() : 2026;
const noopSubscribe = () => () => {};

const BUDGET_PRESETS = [
  { label: "5万", value: 50_000 },
  { label: "10万", value: 100_000 },
  { label: "30万", value: 300_000 },
  { label: "50万", value: 500_000 },
  { label: "100万", value: 1_000_000 },
];

export interface BuySimulatorSectionProps {
  mode: "add" | "new";
  symbolKey: string;
  market: Market;
  currency: Currency;
  priceUnit?: number;
  sector?: string;
  defaultAccountType?: AccountType;
  currentQuantity?: number;
  currentAvgCost?: number;
  currentAvgFxRate?: number;
  currentPrice: number;
  targetBuyPrice?: number;
  annualDividendPerShare: number;
  benefit?: ShareholderBenefit;
  privacyMode: boolean;
}

/**
 * Shared purchase / averaging-down simulator used in both holdings and
 * watchlist detail modals (UI consistency policy §4, placed between §8 and §9).
 */
export function BuySimulatorSection({
  mode,
  symbolKey,
  market,
  currency,
  priceUnit,
  sector,
  defaultAccountType = "SPECIFIC",
  currentQuantity = 0,
  currentAvgCost = 0,
  currentAvgFxRate,
  currentPrice,
  targetBuyPrice,
  annualDividendPerShare,
  benefit,
  privacyMode,
}: BuySimulatorSectionProps) {
  const {
    holdings,
    trades,
    dividendForecasts,
    nisaConfig,
    usdJpyRate,
  } = usePortfolio();

  const currentYear = useSyncExternalStore(
    noopSubscribe,
    () => CLIENT_BOOT_YEAR,
    () => 2026,
  );

  const initialQty =
    market === "JP" ? 100 : market === "US" ? 10 : 10_000;
  const initialAccount: AccountType =
    defaultAccountType === "NISA_GROWTH" ||
    (market === "FUND" && defaultAccountType === "NISA_TSUMITATE")
      ? defaultAccountType
      : "SPECIFIC";

  const [expanded, setExpanded] = useState(false);
  const [inputMode, setInputMode] = useState<"quantity" | "budget">("quantity");
  const [qtyDraft, setQtyDraft] = useState(String(initialQty));
  const [budgetDraft, setBudgetDraft] = useState("300000");
  const [simPriceDraft, setSimPriceDraft] = useState(
    currentPrice > 0 ? String(currentPrice) : "",
  );
  const [simFxDraft, setSimFxDraft] = useState(usdJpyRate.toFixed(2));
  const [accountType, setAccountType] = useState<AccountType>(initialAccount);

  const portfolioContext = useMemo(() => {
    const derivedFxMap = deriveAcquisitionFxRates(trades);
    const normalizedSector = sector?.trim() || "";
    let totalValueJpy = 0;
    let sectorValueJpy = 0;
    let totalAnnualDivNetJpy = 0;

    for (const h of holdings) {
      const acqFx = getHoldingAcquisitionFxRate(h, derivedFxMap);
      const val = evaluateHolding(h, usdJpyRate, acqFx?.rate);
      totalValueJpy += val.marketValueJpy;
      if (normalizedSector && (h.sector?.trim() || "") === normalizedSector) {
        sectorValueJpy += val.marketValueJpy;
      }
      const fc = dividendForecasts[getDividendSymbolKey(h)];
      if (fc && !fc.noDividend && fc.annualDividendPerShare > 0) {
        totalAnnualDivNetJpy += estimateHoldingDividend(
          h,
          fc.annualDividendPerShare,
          usdJpyRate,
          acqFx?.rate,
        ).annualNetJpy;
      }
    }

    const nisaRemaining = computeCurrentYearNisaRemaining(
      trades,
      nisaConfig,
      currentYear,
    );

    return {
      totalValueJpy,
      sectorValueJpy,
      totalAnnualDivNetJpy,
      nisaRemaining,
    };
  }, [holdings, trades, dividendForecasts, nisaConfig, usdJpyRate, sector, currentYear]);

  const parsedQty = Number(qtyDraft);
  const parsedBudget = Number(budgetDraft);
  const parsedSimPrice = Number(simPriceDraft);
  const parsedSimFx = Number(simFxDraft);

  const result = useMemo(
    () =>
      simulatePurchase({
        mode,
        inputMode,
        market,
        currency,
        priceUnit,
        accountType,
        currentQuantity,
        currentAvgCost,
        currentAvgFxRate,
        currentPrice,
        addQuantity: Number.isFinite(parsedQty) ? parsedQty : 0,
        budgetJpy: Number.isFinite(parsedBudget) ? parsedBudget : 0,
        simPrice:
          Number.isFinite(parsedSimPrice) && parsedSimPrice > 0
            ? parsedSimPrice
            : currentPrice,
        simFxRate:
          currency === "USD" && Number.isFinite(parsedSimFx) && parsedSimFx > 0
            ? parsedSimFx
            : usdJpyRate,
        annualDividendPerShare,
        benefit,
        portfolioTotalValueJpy: portfolioContext.totalValueJpy,
        sectorCurrentValueJpy: portfolioContext.sectorValueJpy,
        portfolioAnnualDividendNetJpy: portfolioContext.totalAnnualDivNetJpy,
        nisaAnnualGrowthRemainingJpy:
          portfolioContext.nisaRemaining.growthRemainingJpy,
        nisaAnnualTsumitateRemainingJpy:
          portfolioContext.nisaRemaining.tsumitateRemainingJpy,
        nisaAnnualTotalRemainingJpy:
          portfolioContext.nisaRemaining.totalRemainingJpy,
      }),
    [
      mode,
      inputMode,
      market,
      currency,
      priceUnit,
      accountType,
      currentQuantity,
      currentAvgCost,
      currentAvgFxRate,
      currentPrice,
      parsedQty,
      parsedBudget,
      parsedSimPrice,
      parsedSimFx,
      usdJpyRate,
      annualDividendPerShare,
      benefit,
      portfolioContext,
    ],
  );

  const qtyPresets = useMemo(() => {
    const base =
      market === "JP"
        ? [100, 200, 500]
        : market === "US"
          ? [1, 5, 10, 50]
          : [10_000, 50_000, 100_000];
    const items = base.map((value) => ({
      value,
      label:
        market === "FUND"
          ? `${value / 10_000}万口`
          : `${value.toLocaleString("ja-JP")}株`,
    }));
    if (
      market === "JP" &&
      benefit?.minShares &&
      benefit.minShares > 0 &&
      !base.includes(benefit.minShares)
    ) {
      items.push({
        value: benefit.minShares,
        label: `優待${benefit.minShares}株`,
      });
    }
    return items;
  }, [market, benefit]);

  const title =
    mode === "add" ? "買い増し・ナンピン試算" : "新規購入試算";

  const accountOptions: Array<{ value: AccountType; label: string }> =
    market === "FUND"
      ? [
          { value: "SPECIFIC", label: "特定" },
          { value: "NISA_GROWTH", label: "NISA成長" },
          { value: "NISA_TSUMITATE", label: "NISAつみたて" },
        ]
      : [
          { value: "SPECIFIC", label: "特定" },
          { value: "NISA_GROWTH", label: "NISA成長" },
        ];

  const applyPriceMultiplier = (mult: number) => {
    if (currentPrice <= 0) return;
    const raw = currentPrice * mult;
    const formatted =
      currency === "USD" ? raw.toFixed(2) : String(Math.round(raw));
    setSimPriceDraft(formatted);
  };

  return (
    <div
      className="mt-5 border-t border-hairline pt-4"
      data-testid={`buy-simulator-${symbolKey}`}
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 rounded-xl border border-hairline bg-subtle/40 px-3.5 py-2.5 text-left transition-colors hover:bg-subtle/70"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-ink">{title}</span>
          <span className="text-[11px] text-ink-muted">
            {mode === "add"
              ? "平均取得単価・配当・構成比・NISA残枠を試算"
              : "必要資金・想定配当・構成比・NISA残枠を試算"}
          </span>
        </div>
        <span className="shrink-0 text-xs font-semibold text-brand">
          {expanded ? "閉じる ▲" : "試算を開く ▼"}
        </span>
      </button>

      {expanded && (
        <div className="mt-3 space-y-3 rounded-xl border border-hairline bg-canvas/50 p-3.5 text-xs">
          {/* Mode + Account Row */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="group"
              aria-label="入力方式"
              className="inline-flex rounded-lg border border-hairline bg-subtle p-0.5 text-[11px]"
            >
              <button
                type="button"
                onClick={() => setInputMode("quantity")}
                className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                  inputMode === "quantity"
                    ? "bg-card text-brand shadow-2xs"
                    : "text-ink-secondary hover:text-ink"
                }`}
              >
                {market === "FUND" ? "口数指定" : "株数指定"}
              </button>
              <button
                type="button"
                onClick={() => setInputMode("budget")}
                className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                  inputMode === "budget"
                    ? "bg-card text-brand shadow-2xs"
                    : "text-ink-secondary hover:text-ink"
                }`}
              >
                予算（円）指定
              </button>
            </div>

            <div
              role="group"
              aria-label="購入予定口座"
              className="inline-flex rounded-lg border border-hairline bg-subtle p-0.5 text-[11px]"
            >
              {accountOptions.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setAccountType(opt.value)}
                  className={`rounded-md px-2 py-1 font-semibold transition-colors ${
                    accountType === opt.value
                      ? "bg-card text-ink shadow-2xs"
                      : "text-ink-secondary hover:text-ink"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Inputs */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-[11px] font-medium text-ink-secondary">
                {inputMode === "budget"
                  ? "追加投資予算（円）"
                  : market === "FUND"
                    ? "追加口数"
                    : "追加株数"}
              </label>
              <input
                type="number"
                min="0"
                step={inputMode === "budget" ? "1000" : market === "FUND" ? "1000" : "1"}
                value={inputMode === "budget" ? budgetDraft : qtyDraft}
                onChange={(e) =>
                  inputMode === "budget"
                    ? setBudgetDraft(e.target.value)
                    : setQtyDraft(e.target.value)
                }
                className="tabular-nums mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-sm font-semibold text-ink focus:border-brand focus:outline-none"
              />
              <div className="mt-1.5 flex flex-wrap gap-1">
                {inputMode === "budget"
                  ? BUDGET_PRESETS.map((p) => (
                      <button
                        key={p.value}
                        type="button"
                        onClick={() => setBudgetDraft(String(p.value))}
                        className="rounded border border-hairline bg-card px-2 py-0.5 text-[10px] font-semibold text-ink-secondary hover:border-brand hover:text-brand"
                      >
                        ¥{p.label}
                      </button>
                    ))
                  : qtyPresets.map((p) => (
                      <button
                        key={p.value}
                        type="button"
                        onClick={() => setQtyDraft(String(p.value))}
                        className="rounded border border-hairline bg-card px-2 py-0.5 text-[10px] font-semibold text-ink-secondary hover:border-brand hover:text-brand"
                      >
                        {p.label}
                      </button>
                    ))}
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-ink-secondary">
                想定買付単価（{currency}）
                {market === "FUND" && (priceUnit ?? 10000) === 10000 && "・1万口"}
              </label>
              <div className="mt-1 flex gap-2">
                <input
                  type="number"
                  min="0"
                  step={currency === "USD" ? "0.01" : "1"}
                  value={simPriceDraft}
                  onChange={(e) => setSimPriceDraft(e.target.value)}
                  className="tabular-nums w-full rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-sm font-semibold text-ink focus:border-brand focus:outline-none"
                />
                {currency === "USD" && (
                  <input
                    type="number"
                    min="1"
                    step="0.1"
                    aria-label="想定USD/JPYレート"
                    value={simFxDraft}
                    onChange={(e) => setSimFxDraft(e.target.value)}
                    title="想定 USD/JPY レート"
                    className="tabular-nums w-24 shrink-0 rounded-lg border border-hairline bg-card px-2 py-1.5 text-xs font-semibold text-ink focus:border-brand focus:outline-none"
                  />
                )}
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {currentPrice > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => applyPriceMultiplier(1)}
                      className="rounded border border-hairline bg-card px-2 py-0.5 text-[10px] font-semibold text-ink-secondary hover:border-brand hover:text-brand"
                    >
                      現在値
                    </button>
                    <button
                      type="button"
                      onClick={() => applyPriceMultiplier(0.95)}
                      className="rounded border border-hairline bg-card px-2 py-0.5 text-[10px] font-semibold text-ink-secondary hover:border-brand hover:text-brand"
                    >
                      -5%
                    </button>
                    <button
                      type="button"
                      onClick={() => applyPriceMultiplier(0.9)}
                      className="rounded border border-hairline bg-card px-2 py-0.5 text-[10px] font-semibold text-ink-secondary hover:border-brand hover:text-brand"
                    >
                      -10%
                    </button>
                  </>
                )}
                {typeof targetBuyPrice === "number" && targetBuyPrice > 0 && (
                  <button
                    type="button"
                    onClick={() => setSimPriceDraft(String(targetBuyPrice))}
                    className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 hover:brightness-95"
                  >
                    目標買値
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Unlock & Overflow Badges */}
          {(result.yutaiNewlyUnlocked || result.nisaOverflowJpy > 0) && (
            <div className="flex flex-wrap gap-1.5">
              {result.yutaiNewlyUnlocked && benefit?.minShares && (
                <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
                  株主優待条件（{benefit.minShares.toLocaleString("ja-JP")}株以上）を新たに達成！
                </span>
              )}
              {result.nisaOverflowJpy > 0 && (
                <span className="rounded-full border border-rose-200 bg-loss-bg px-2.5 py-0.5 text-[11px] font-bold text-loss">
                  {currentYear}年NISA残枠を{" "}
                  {formatJpyMasked(result.nisaOverflowJpy, privacyMode)} 超過
                </span>
              )}
            </div>
          )}

          {/* Results Grid */}
          <div className="tabular-nums grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <div className="rounded-lg bg-card p-2.5">
              <div className="text-[10px] text-ink-muted">必要資金（円換算）</div>
              <div className="mt-0.5 text-sm font-bold text-ink">
                {formatJpyMasked(result.purchaseCostJpy, privacyMode)}
              </div>
              <div className="mt-0.5 text-[10px] text-ink-muted">
                {formatQuantity(result.effectiveAddQuantity, market)}
                {currency === "USD" &&
                  ` / ${formatCurrencyMasked(result.purchaseCostNative, "USD", privacyMode)}`}
              </div>
            </div>

            {mode === "add" ? (
              <div className="rounded-lg bg-card p-2.5">
                <div className="text-[10px] text-ink-muted">平均取得単価</div>
                <div className="mt-0.5 text-sm font-bold text-ink">
                  {result.afterAvgCostNative > 0
                    ? formatCurrency(result.afterAvgCostNative, currency)
                    : "—"}
                </div>
                <div className="mt-0.5 text-[10px] text-ink-muted">
                  {formatCurrency(currentAvgCost, currency)} →{" "}
                  {result.avgCostChangeRatio !== null && (
                    <span
                      className={
                        result.avgCostChangeRatio <= 0 ? "text-gain" : "text-loss"
                      }
                    >
                      {formatPercent(result.avgCostChangeRatio)}
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <div className="rounded-lg bg-card p-2.5">
                <div className="text-[10px] text-ink-muted">購入後 数量</div>
                <div className="mt-0.5 text-sm font-bold text-ink">
                  {formatQuantity(result.afterQuantity, market)}
                </div>
                <div className="mt-0.5 text-[10px] text-ink-muted">
                  取得単価{" "}
                  {result.afterAvgCostNative > 0
                    ? formatCurrency(result.afterAvgCostNative, currency)
                    : "—"}
                </div>
              </div>
            )}

            {mode === "add" && (
              <div className="rounded-lg bg-card p-2.5">
                <div className="text-[10px] text-ink-muted">
                  損益率 / 損益分岐
                </div>
                <div className="mt-0.5 text-sm font-bold">
                  <span
                    className={
                      (result.afterPnlRatio ?? 0) >= 0 ? "text-gain" : "text-loss"
                    }
                  >
                    {result.afterPnlRatio !== null
                      ? formatPercent(result.afterPnlRatio)
                      : "—"}
                  </span>
                </div>
                <div className="mt-0.5 text-[10px] text-ink-muted">
                  {result.beforePnlRatio !== null &&
                    `現 ${formatPercent(result.beforePnlRatio)}`}
                  {result.breakevenGainNeededRatio !== null &&
                    result.breakevenGainNeededRatio > 0 &&
                    ` / 戻し+${(result.breakevenGainNeededRatio * 100).toFixed(1)}%`}
                </div>
              </div>
            )}

            <div className="rounded-lg bg-card p-2.5">
              <div className="text-[10px] text-ink-muted">
                年間予想配当（税引後）
              </div>
              <div className="mt-0.5 text-sm font-bold text-gain">
                {annualDividendPerShare > 0
                  ? formatJpyMasked(result.afterAnnualDividendNetJpy, privacyMode)
                  : "—"}
              </div>
              <div className="mt-0.5 text-[10px] text-ink-muted">
                {annualDividendPerShare > 0 ? (
                  <>
                    +{formatJpyMasked(result.addedAnnualDividendNetJpy, privacyMode)}
                    {result.afterYocNet !== null &&
                      ` (YOC ${formatPercent(result.afterYocNet, false)})`}
                  </>
                ) : (
                  "予想配当未設定"
                )}
              </div>
            </div>

            <div className="rounded-lg bg-card p-2.5">
              <div className="text-[10px] text-ink-muted">構成比の変化</div>
              <div className="mt-0.5 text-sm font-bold text-ink">
                {(result.afterWeight * 100).toFixed(1)}%
              </div>
              <div className="mt-0.5 text-[10px] text-ink-muted">
                {(result.beforeWeight * 100).toFixed(1)}% →{" "}
                {(result.afterWeight * 100).toFixed(1)}%
                {sector?.trim() && (
                  <>
                    {" "}
                    / {sector.trim()} {(result.afterSectorWeight * 100).toFixed(1)}%
                  </>
                )}
              </div>
            </div>

            <div className="rounded-lg bg-card p-2.5">
              <div className="text-[10px] text-ink-muted">
                {result.nisaRemainingAfterJpy !== null
                  ? `${currentYear}年NISA残枠`
                  : "ポートフォリオ総配当"}
              </div>
              <div
                className={`mt-0.5 text-sm font-bold ${
                  result.nisaOverflowJpy > 0 ? "text-loss" : "text-ink"
                }`}
              >
                {result.nisaRemainingAfterJpy !== null
                  ? formatJpyMasked(result.nisaRemainingAfterJpy, privacyMode)
                  : formatJpyMasked(
                      result.afterPortfolioAnnualDividendNetJpy,
                      privacyMode,
                    )}
              </div>
              <div className="mt-0.5 text-[10px] text-ink-muted">
                {result.nisaRemainingAfterJpy !== null
                  ? accountType === "NISA_GROWTH"
                    ? "成長投資枠（上限240万）"
                    : "つみたて枠（上限120万）"
                  : `試算前 ${formatJpyMasked(portfolioContext.totalAnnualDivNetJpy, privacyMode)}`}
              </div>
            </div>
          </div>

          <p className="text-[10px] text-ink-muted">
            ※ 手数料・税金・スプレッドは考慮しない概算シミュレーションです。実際の約定は保有・売買記録には反映されません。
          </p>
        </div>
      )}
    </div>
  );
}
