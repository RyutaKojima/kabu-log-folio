"use client";

import Link from "next/link";
import { useRef, useState, type DragEvent } from "react";
import {
  ACCOUNT_LABELS,
  MARKET_LABELS,
  SIDE_LABELS,
  formatCurrency,
  formatDateJP,
  formatDateTimeJP,
  formatJpy,
  formatQuantity,
} from "@/lib/format";
import { usePortfolio } from "@/lib/portfolio-context";
import {
  SAMPLE_SBI_HOLDINGS_CSV,
  SAMPLE_SBI_TRADES_CSV,
  decodeCsvFile,
  parseSbiHoldingsCsv,
  parseSbiTradesCsv,
} from "@/lib/sbi-csv-parser";
import type {
  CsvImportKind,
  Holding,
  ParsedCsvResult,
  Trade,
} from "@/lib/types";

type ActivePreview =
  | {
      kind: "SBI_TRADES";
      fileName: string;
      result: ParsedCsvResult<Trade>;
    }
  | {
      kind: "SBI_HOLDINGS";
      fileName: string;
      result: ParsedCsvResult<Holding>;
    };

export function ImportView() {
  const {
    trades,
    importHistory,
    usdJpyRate,
    importTrades,
    importHoldings,
  } = usePortfolio();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [kind, setKind] = useState<CsvImportKind>("SBI_TRADES");
  const [holdingsMode, setHoldingsMode] = useState<"merge" | "replace">(
    "merge",
  );
  const [isDragging, setIsDragging] = useState(false);
  const [preview, setPreview] = useState<ActivePreview | null>(null);
  const [completedBanner, setCompletedBanner] = useState<{
    kind: CsvImportKind;
    importedCount: number;
    skippedCount: number;
    fileName: string;
  } | null>(null);

  const handleKindChange = (nextKind: CsvImportKind) => {
    setKind(nextKind);
    setPreview(null);
    setCompletedBanner(null);
  };

  const processCsvText = (
    text: string,
    encoding: string,
    fileName: string,
    targetKind: CsvImportKind,
  ) => {
    setCompletedBanner(null);
    if (targetKind === "SBI_TRADES") {
      const result = parseSbiTradesCsv(
        text,
        encoding,
        fileName,
        trades,
        usdJpyRate,
      );
      setPreview({ kind: "SBI_TRADES", fileName, result });
    } else {
      const result = parseSbiHoldingsCsv(text, encoding, fileName);
      setPreview({ kind: "SBI_HOLDINGS", fileName, result });
    }
  };

  const handleFile = async (file: File) => {
    const { text, encoding } = await decodeCsvFile(file);
    processCsvText(text, encoding, file.name, kind);
  };

  const handleDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) {
      await handleFile(file);
    }
  };

  const handleLoadSample = () => {
    if (kind === "SBI_TRADES") {
      processCsvText(
        SAMPLE_SBI_TRADES_CSV,
        "UTF-8 (サンプル)",
        "sbi_yakujo_sample_202612.csv",
        "SBI_TRADES",
      );
    } else {
      processCsvText(
        SAMPLE_SBI_HOLDINGS_CSV,
        "UTF-8 (サンプル)",
        "sbi_holdings_sample_202612.csv",
        "SBI_HOLDINGS",
      );
    }
  };

  const handleDownloadSample = () => {
    const content =
      kind === "SBI_TRADES" ? SAMPLE_SBI_TRADES_CSV : SAMPLE_SBI_HOLDINGS_CSV;
    const fileName =
      kind === "SBI_TRADES"
        ? "sbi_yakujo_sample.csv"
        : "sbi_holdings_sample.csv";
    const blob = new Blob(["\uFEFF" + content], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCommitImport = () => {
    if (!preview) return;
    const now = new Date().toISOString();

    if (preview.kind === "SBI_TRADES") {
      const validTrades = preview.result.rows
        .filter((r): r is typeof r & { data: Trade } => r.status === "valid" && Boolean(r.data))
        .map((r) => r.data);

      if (validTrades.length === 0) return;

      importTrades(validTrades, {
        id: `imp-${Date.now()}`,
        importedAt: now,
        fileName: preview.fileName,
        kind: "SBI_TRADES",
        encoding: preview.result.encoding,
        importedCount: validTrades.length,
        skippedCount: preview.result.duplicateCount,
        errorCount: preview.result.errorCount,
      });

      setCompletedBanner({
        kind: "SBI_TRADES",
        importedCount: validTrades.length,
        skippedCount: preview.result.duplicateCount,
        fileName: preview.fileName,
      });
      setPreview(null);
    } else {
      const validHoldings = preview.result.rows
        .filter(
          (r): r is typeof r & { data: Holding } =>
            r.status === "valid" && Boolean(r.data),
        )
        .map((r) => r.data);

      if (validHoldings.length === 0) return;

      importHoldings(validHoldings, holdingsMode, {
        id: `imp-${Date.now()}`,
        importedAt: now,
        fileName: preview.fileName,
        kind: "SBI_HOLDINGS",
        encoding: preview.result.encoding,
        importedCount: validHoldings.length,
        skippedCount: 0,
        errorCount: preview.result.errorCount,
        mode: holdingsMode,
      });

      setCompletedBanner({
        kind: "SBI_HOLDINGS",
        importedCount: validHoldings.length,
        skippedCount: 0,
        fileName: preview.fileName,
      });
      setPreview(null);
    }

    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div>
        <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">
          CSVインポート
        </h1>
        <p className="mt-1 text-sm text-ink-secondary">
          SBI証券から出力した約定履歴CSV・保有証券CSVを取り込みます（Shift_JIS / UTF-8 自動判別・日本株／米国株対応）。
        </p>
      </div>

      {/* Completion Banner */}
      {completedBanner && (
        <div
          role="status"
          className="flex flex-col gap-3 rounded-xl border border-emerald-200 bg-gain-bg p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="text-sm text-gain">
            <div className="font-bold">
              インポートが完了しました（{completedBanner.importedCount}件反映
              {completedBanner.skippedCount > 0
                ? ` / 重複スキップ ${completedBanner.skippedCount}件`
                : ""}
              ）
            </div>
            <div className="mt-0.5 text-xs text-emerald-800">
              ファイル: {completedBanner.fileName}
            </div>
          </div>
          <Link
            href={completedBanner.kind === "SBI_TRADES" ? "/trades" : "/"}
            className="inline-flex shrink-0 items-center justify-center rounded-lg bg-gain px-3.5 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90"
          >
            {completedBanner.kind === "SBI_TRADES"
              ? "売買記録で確認する →"
              : "保有銘柄一覧で確認する →"}
          </Link>
        </div>
      )}

      {/* Step 1: Select Import Kind */}
      <section className="rounded-xl border border-hairline bg-card p-5 shadow-2xs">
        <div className="flex items-center gap-2 text-xs font-semibold text-ink-muted">
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand text-[11px] font-bold text-white">
            1
          </span>
          取り込む CSV の種別を選択
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            id="import-kind-trades"
            onClick={() => handleKindChange("SBI_TRADES")}
            className={`rounded-xl border p-4 text-left transition-all ${
              kind === "SBI_TRADES"
                ? "border-brand bg-brand-soft/60 ring-1 ring-brand"
                : "border-hairline bg-card hover:border-border-strong hover:bg-subtle/40"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-ink">
                SBI証券 約定履歴CSV
              </span>
              <span
                className={`h-4 w-4 rounded-full border-2 ${
                  kind === "SBI_TRADES"
                    ? "border-brand bg-brand shadow-[inset_0_0_0_2px_white]"
                    : "border-border-strong"
                }`}
                aria-hidden="true"
              />
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
              国内株式・米国株式の約定履歴を「売買記録」に追加します。既存データと一致する行は自動で重複判定されます。
            </p>
          </button>

          <button
            type="button"
            id="import-kind-holdings"
            onClick={() => handleKindChange("SBI_HOLDINGS")}
            className={`rounded-xl border p-4 text-left transition-all ${
              kind === "SBI_HOLDINGS"
                ? "border-brand bg-brand-soft/60 ring-1 ring-brand"
                : "border-hairline bg-card hover:border-border-strong hover:bg-subtle/40"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-ink">
                SBI証券 保有証券CSV
              </span>
              <span
                className={`h-4 w-4 rounded-full border-2 ${
                  kind === "SBI_HOLDINGS"
                    ? "border-brand bg-brand shadow-[inset_0_0_0_2px_white]"
                    : "border-border-strong"
                }`}
                aria-hidden="true"
              />
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
              ポートフォリオ一覧の CSV から「保有銘柄一覧」を更新します。既存銘柄へのマージまたは全件置換を選べます。
            </p>
          </button>
        </div>
      </section>

      {/* Step 2: File Dropzone & Quick Sample */}
      <section className="rounded-xl border border-hairline bg-card p-5 shadow-2xs">
        <div className="flex items-center gap-2 text-xs font-semibold text-ink-muted">
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand text-[11px] font-bold text-white">
            2
          </span>
          CSV ファイルを選択（またはサンプルで動作テスト）
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`mt-3 flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors ${
            isDragging
              ? "border-brand bg-brand-soft/70"
              : "border-border-strong bg-canvas/50"
          }`}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.6}
            className="h-9 w-9 text-brand"
            aria-hidden="true"
          >
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
            <line x1="12" y1="18" x2="12" y2="12" />
            <polyline points="9 15 12 12 15 15" />
          </svg>
          <p className="mt-3 text-sm font-semibold text-ink">
            CSVファイルをここにドロップ、または選択
          </p>
          <p className="mt-1 text-xs text-ink-muted">
            SBI証券の Shift_JIS / UTF-8 CSV に対応（先頭のメタ情報行は自動でスキップします）
          </p>

          <input
            ref={fileInputRef}
            id="csv-file-input"
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                void handleFile(file);
              }
            }}
          />

          <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              id="btn-select-csv"
              onClick={() => fileInputRef.current?.click()}
              className="rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand-hover"
            >
              ファイルを選択
            </button>
            <button
              type="button"
              id="btn-load-sample-csv"
              onClick={handleLoadSample}
              className="rounded-lg border border-brand/30 bg-card px-4 py-2 text-xs font-semibold text-brand transition-colors hover:bg-brand-soft"
            >
              サンプルCSVを読み込んで試す
            </button>
            <button
              type="button"
              id="btn-download-sample-csv"
              onClick={handleDownloadSample}
              className="rounded-lg border border-hairline bg-card px-3.5 py-2 text-xs font-medium text-ink-secondary transition-colors hover:bg-subtle"
            >
              サンプルCSVを保存
            </button>
          </div>
        </div>
      </section>

      {/* Step 3: Preview & Validation */}
      {preview && (
        <section
          aria-label="インポート内容のプレビュー"
          className="rounded-xl border border-hairline bg-card p-5 shadow-2xs"
        >
          <div className="flex flex-col gap-3 border-b border-hairline pb-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-ink-muted">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand text-[11px] font-bold text-white">
                  3
                </span>
                内容の確認・検証結果
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                <span className="font-mono font-semibold text-ink">
                  {preview.fileName}
                </span>
                <span className="rounded bg-subtle px-2 py-0.5 text-ink-secondary">
                  {preview.result.detectedFormat}
                </span>
                <span className="rounded bg-subtle px-2 py-0.5 text-ink-secondary">
                  文字コード: {preview.result.encoding}
                </span>
              </div>
            </div>

            <div className="tabular-nums flex flex-wrap gap-2 text-xs font-semibold">
              <span className="rounded-md bg-gain-bg px-2.5 py-1 text-gain">
                取込対象 {preview.result.validCount}件
              </span>
              {preview.result.duplicateCount > 0 && (
                <span className="rounded-md bg-amber-50 px-2.5 py-1 text-amber-800">
                  重複スキップ {preview.result.duplicateCount}件
                </span>
              )}
              {preview.result.errorCount > 0 && (
                <span className="rounded-md bg-loss-bg px-2.5 py-1 text-loss">
                  エラー {preview.result.errorCount}件
                </span>
              )}
            </div>
          </div>

          {/* Merge / Replace mode for Holdings CSV */}
          {preview.kind === "SBI_HOLDINGS" && (
            <div className="mt-4 flex flex-wrap items-center gap-4 rounded-lg bg-subtle/70 px-3.5 py-2.5 text-xs">
              <span className="font-semibold text-ink-secondary">反映方法:</span>
              <label className="flex cursor-pointer items-center gap-1.5 text-ink">
                <input
                  type="radio"
                  name="holdings-mode"
                  value="merge"
                  checked={holdingsMode === "merge"}
                  onChange={() => setHoldingsMode("merge")}
                  className="accent-brand"
                />
                既存データにマージ（同銘柄・同口座を更新）
              </label>
              <label className="flex cursor-pointer items-center gap-1.5 text-ink">
                <input
                  type="radio"
                  name="holdings-mode"
                  value="replace"
                  checked={holdingsMode === "replace"}
                  onChange={() => setHoldingsMode("replace")}
                  className="accent-brand"
                />
                保有銘柄をすべて置き換え
              </label>
            </div>
          )}

          {/* Preview Table */}
          <div className="mt-4 overflow-x-auto rounded-lg border border-hairline">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-hairline bg-subtle/60 whitespace-nowrap text-ink-secondary">
                  <th className="px-3 py-2.5">行</th>
                  <th className="px-3 py-2.5">判定</th>
                  {preview.kind === "SBI_TRADES" ? (
                    <>
                      <th className="px-3 py-2.5">約定日</th>
                      <th className="px-3 py-2.5">区分</th>
                      <th className="px-3 py-2.5">銘柄 / 口座</th>
                      <th className="px-3 py-2.5 text-right">数量 × 単価</th>
                      <th className="px-3 py-2.5 text-right">受渡金額(円)</th>
                    </>
                  ) : (
                    <>
                      <th className="px-3 py-2.5">銘柄 / 口座</th>
                      <th className="px-3 py-2.5 text-right">保有株数</th>
                      <th className="px-3 py-2.5 text-right">取得単価</th>
                      <th className="px-3 py-2.5 text-right">現在値</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {preview.kind === "SBI_TRADES"
                  ? preview.result.rows.map((row) => (
                      <tr
                        key={row.rowNumber}
                        className={
                          row.status === "duplicate"
                            ? "bg-amber-50/40 text-ink-muted"
                            : row.status === "error"
                              ? "bg-loss-bg/50"
                              : ""
                        }
                      >
                        <td className="tabular-nums whitespace-nowrap px-3 py-2.5 text-ink-muted">
                          {row.rowNumber}
                        </td>
                        <td className="px-3 py-2.5">
                          <StatusBadge status={row.status} />
                          {row.reason && (
                            <div className="mt-0.5 text-[11px] text-ink-muted">
                              {row.reason}
                            </div>
                          )}
                        </td>
                        {row.data ? (
                          <>
                            <td className="tabular-nums whitespace-nowrap px-3 py-2.5">
                              {formatDateJP(row.data.tradeDate)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5">
                              <span
                                className={`inline-flex whitespace-nowrap rounded px-1.5 py-0.5 font-semibold ${
                                  row.data.side === "BUY"
                                    ? "bg-brand-soft text-brand"
                                    : "bg-amber-50 text-amber-800"
                                }`}
                              >
                                {SIDE_LABELS[row.data.side]}
                              </span>
                            </td>
                            <td className="px-3 py-2.5">
                              <span className="font-mono font-semibold text-brand">
                                {row.data.symbol}
                              </span>{" "}
                              <span className="font-medium text-ink">
                                {row.data.name}
                              </span>
                              <span className="ml-1.5 inline-flex whitespace-nowrap rounded bg-subtle px-1.5 py-0.5 text-[10px] text-ink-secondary">
                                {MARKET_LABELS[row.data.market]} /{" "}
                                {ACCOUNT_LABELS[row.data.accountType]}
                              </span>
                            </td>
                            <td className="tabular-nums whitespace-nowrap px-3 py-2.5 text-right">
                              {formatQuantity(row.data.quantity)} ×{" "}
                              {formatCurrency(row.data.price, row.data.currency)}
                            </td>
                            <td className="tabular-nums whitespace-nowrap px-3 py-2.5 text-right font-semibold text-ink">
                              {formatJpy(row.data.settlementAmountJpy)}
                            </td>
                          </>
                        ) : (
                          <td colSpan={5} className="px-3 py-2.5 text-loss">
                            {row.rawSummary}
                          </td>
                        )}
                      </tr>
                    ))
                  : preview.result.rows.map((row) => (
                      <tr
                        key={row.rowNumber}
                        className={row.status === "error" ? "bg-loss-bg/50" : ""}
                      >
                        <td className="tabular-nums whitespace-nowrap px-3 py-2.5 text-ink-muted">
                          {row.rowNumber}
                        </td>
                        <td className="px-3 py-2.5">
                          <StatusBadge status={row.status} />
                          {row.reason && (
                            <div className="mt-0.5 text-[11px] text-loss">
                              {row.reason}
                            </div>
                          )}
                        </td>
                        {row.data ? (
                          <>
                            <td className="px-3 py-2.5">
                              <span className="font-mono font-semibold text-brand">
                                {row.data.symbol}
                              </span>{" "}
                              <span className="font-medium text-ink">
                                {row.data.name}
                              </span>
                              <span className="ml-1.5 inline-flex whitespace-nowrap rounded bg-subtle px-1.5 py-0.5 text-[10px] text-ink-secondary">
                                {MARKET_LABELS[row.data.market]} /{" "}
                                {ACCOUNT_LABELS[row.data.accountType]}
                              </span>
                            </td>
                            <td className="tabular-nums whitespace-nowrap px-3 py-2.5 text-right font-medium text-ink">
                              {formatQuantity(row.data.quantity)}
                            </td>
                            <td className="tabular-nums whitespace-nowrap px-3 py-2.5 text-right text-ink-secondary">
                              {formatCurrency(
                                row.data.avgCost,
                                row.data.currency,
                              )}
                            </td>
                            <td className="tabular-nums whitespace-nowrap px-3 py-2.5 text-right font-semibold text-ink">
                              {formatCurrency(
                                row.data.currentPrice,
                                row.data.currency,
                              )}
                            </td>
                          </>
                        ) : (
                          <td colSpan={4} className="px-3 py-2.5 text-loss">
                            {row.rawSummary}
                          </td>
                        )}
                      </tr>
                    ))}
              </tbody>
            </table>
          </div>

          <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              id="btn-cancel-import"
              onClick={() => setPreview(null)}
              className="rounded-lg border border-hairline bg-card px-4 py-2 text-sm font-medium text-ink-secondary hover:bg-subtle"
            >
              キャンセル
            </button>
            <button
              type="button"
              id="btn-commit-import"
              disabled={preview.result.validCount === 0}
              onClick={handleCommitImport}
              className="rounded-lg bg-brand px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              {preview.result.validCount}件を取り込む
            </button>
          </div>
        </section>
      )}

      {/* Step 4: Recent Import History */}
      <section className="rounded-xl border border-hairline bg-card p-5 shadow-2xs">
        <h2 className="text-sm font-bold text-ink">最近のインポート履歴</h2>
        {importHistory.length === 0 ? (
          <p className="mt-3 text-xs text-ink-muted">
            インポート履歴はまだありません。
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-hairline">
            {importHistory.map((item) => (
              <li
                key={item.id}
                className="flex flex-col gap-1.5 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold text-ink">
                      {item.fileName}
                    </span>
                    <span className="rounded bg-brand-soft px-1.5 py-0.5 text-[11px] font-medium text-brand">
                      {item.kind === "SBI_TRADES" ? "約定履歴" : "保有証券"}
                    </span>
                    <span className="rounded bg-subtle px-1.5 py-0.5 text-[11px] text-ink-muted">
                      {item.encoding}
                    </span>
                  </div>
                  <div className="tabular-nums mt-0.5 text-[11px] text-ink-muted">
                    {formatDateTimeJP(item.importedAt)}
                    {item.mode
                      ? ` ・ ${item.mode === "merge" ? "マージ更新" : "全件置換"}`
                      : ""}
                  </div>
                </div>
                <div className="tabular-nums flex shrink-0 items-center gap-2 font-semibold">
                  <span className="text-gain">+{item.importedCount}件</span>
                  {item.skippedCount > 0 && (
                    <span className="text-amber-700">
                      重複 {item.skippedCount}
                    </span>
                  )}
                  {item.errorCount > 0 && (
                    <span className="text-loss">エラー {item.errorCount}</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function StatusBadge({ status }: { status: "valid" | "duplicate" | "error" }) {
  if (status === "valid") {
    return (
      <span className="inline-flex rounded bg-gain-bg px-1.5 py-0.5 text-[11px] font-semibold text-gain">
        取込可
      </span>
    );
  }
  if (status === "duplicate") {
    return (
      <span className="inline-flex rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">
        重複スキップ
      </span>
    );
  }
  return (
    <span className="inline-flex rounded bg-loss-bg px-1.5 py-0.5 text-[11px] font-semibold text-loss">
      エラー
    </span>
  );
}
