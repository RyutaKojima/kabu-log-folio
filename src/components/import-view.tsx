"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type DragEvent } from "react";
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
import { MAX_BACKUP_FILE_BYTES } from "@/lib/backup-validation";
import { usePortfolio } from "@/lib/portfolio-context";
import { usePersistentState } from "@/lib/use-persistent-state";
import {
  SAMPLE_SBI_DIVIDENDS_CSV,
  SAMPLE_SBI_HOLDINGS_CSV,
  SAMPLE_SBI_TRADES_CSV,
  buildMaskedCsvStructureSummary,
  decodeCsvFile,
  detectSbiCsvKind,
  parseCsvMatrix,
  parseHoldingsWithManualMapping,
  parseSbiDividendsCsv,
  parseSbiHoldingsCsv,
  parseSbiTradesCsv,
} from "@/lib/sbi-csv-parser";
import type {
  CsvImportKind,
  DividendRecord,
  Holding,
  HoldingsColumnMapping,
  ParsedCsvResult,
  Trade,
} from "@/lib/types";
import { GenerationSnapshotList } from "./generation-snapshot-list";

const CSV_KIND_LABELS: Record<CsvImportKind, string> = {
  SBI_HOLDINGS: "SBI証券 保有証券CSV（SaveFile）",
  SBI_TRADES: "SBI証券 約定履歴CSV",
  SBI_DIVIDENDS: "SBI証券 配当金・分配金履歴CSV",
};

type ActivePreview =
  | {
      kind: "SBI_TRADES";
      fileName: string;
      rawText: string;
      encoding: string;
      result: ParsedCsvResult<Trade>;
    }
  | {
      kind: "SBI_HOLDINGS";
      fileName: string;
      rawText: string;
      encoding: string;
      result: ParsedCsvResult<Holding>;
    }
  | {
      kind: "SBI_DIVIDENDS";
      fileName: string;
      rawText: string;
      encoding: string;
      result: ParsedCsvResult<DividendRecord>;
    };

function buildDefaultMapping(text: string): HoldingsColumnMapping {
  const matrix = parseCsvMatrix(text);
  const candidateRow = matrix.findIndex((cols) => cols.filter(Boolean).length >= 4);
  const headerRowIndex = candidateRow >= 0 ? candidateRow : 0;
  return {
    headerRowIndex,
    symbolCol: 0,
    nameCol: -1,
    quantityCol: 2,
    avgCostCol: 3,
    currentPriceCol: 4,
    accountCol: -1,
    marketCol: -1,
    currencyCol: -1,
  };
}

export function ImportView() {
  const searchParams = useSearchParams();
  const initialKindParam = searchParams.get("kind");
  const initialKind: CsvImportKind =
    initialKindParam === "SBI_TRADES" ||
    initialKindParam === "SBI_HOLDINGS" ||
    initialKindParam === "SBI_DIVIDENDS"
      ? initialKindParam
      : "SBI_HOLDINGS";

  const {
    trades,
    dividends,
    importHistory,
    lastImportUndo,
    usdJpyRate,
    dataMode,
    importTrades,
    importHoldings,
    importDividends,
    undoLastImport,
    exportBackupJson,
    importBackupJson,
    clearAllData,
  } = usePortfolio();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const [backupNotice, setBackupNotice] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);
  const [kind, setKind] = usePersistentState<CsvImportKind>(
    "import.kind",
    initialKind,
  );
  const [holdingsMode, setHoldingsMode] = usePersistentState<
    "merge" | "replace"
  >(
    "import.holdingsMode",
    "replace",
  );

  useEffect(() => {
    if (initialKindParam === "SBI_TRADES" ||
        initialKindParam === "SBI_HOLDINGS" ||
        initialKindParam === "SBI_DIVIDENDS") {
      setKind(initialKindParam);
    }
  }, [initialKindParam, setKind]);
  const [isDragging, setIsDragging] = useState(false);
  const [preview, setPreview] = useState<ActivePreview | null>(null);
  const [showMapping, setShowMapping] = useState(false);
  const [mapping, setMapping] = useState<HoldingsColumnMapping | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [autoDetectedNotice, setAutoDetectedNotice] = useState<string | null>(
    null,
  );
  const [undoBanner, setUndoBanner] = useState<string | null>(null);
  const [showStructureText, setShowStructureText] = usePersistentState(
    "import.showStructureText",
    false,
  );
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "fallback">(
    "idle",
  );
  const [completedBanner, setCompletedBanner] = useState<{
    historyItemId: string;
    kind: CsvImportKind;
    importedCount: number;
    skippedCount: number;
    fileName: string;
  } | null>(null);

  const handleKindChange = (nextKind: CsvImportKind) => {
    setKind(nextKind);
    setPreview(null);
    setShowMapping(false);
    setMapping(null);
    setFileError(null);
    setAutoDetectedNotice(null);
    setUndoBanner(null);
    setShowStructureText(false);
    setCopyStatus("idle");
    setCompletedBanner(null);
  };

  const processCsvText = (
    text: string,
    encoding: string,
    fileName: string,
    targetKind: CsvImportKind,
  ) => {
    setFileError(null);
    setCompletedBanner(null);
    setUndoBanner(null);
    setShowStructureText(false);
    setCopyStatus("idle");
    if (targetKind === "SBI_TRADES") {
      const result = parseSbiTradesCsv(
        text,
        encoding,
        fileName,
        dataMode === "sample" ? [] : trades,
        usdJpyRate,
      );
      setPreview({
        kind: "SBI_TRADES",
        fileName,
        rawText: text,
        encoding,
        result,
      });
      setShowMapping(false);
      setMapping(null);
    } else if (targetKind === "SBI_DIVIDENDS") {
      const result = parseSbiDividendsCsv(
        text,
        encoding,
        dataMode === "sample" ? [] : dividends,
        usdJpyRate,
        `SBI証券 CSV (${fileName})`,
      );
      setPreview({
        kind: "SBI_DIVIDENDS",
        fileName,
        rawText: text,
        encoding,
        result,
      });
      setShowMapping(false);
      setMapping(null);
    } else {
      const result = parseSbiHoldingsCsv(text, encoding, fileName);
      setPreview({
        kind: "SBI_HOLDINGS",
        fileName,
        rawText: text,
        encoding,
        result,
      });
      setMapping(buildDefaultMapping(text));
      setShowMapping(result.validCount === 0);
    }
  };

  const handleFile = async (file: File) => {
    setFileError(null);
    setAutoDetectedNotice(null);
    const lowerName = file.name.toLowerCase();
    if (
      /\.(png|jpe?g|gif|webp|heic|pdf|zip|docx?|xlsx?|pptx?)$/.test(lowerName)
    ) {
      setPreview(null);
      setFileError(
        `「${file.name}」はCSVファイルではありません。SBI証券からダウンロードした .csv ファイルを選択してください。`,
      );
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setPreview(null);
      setFileError(
        "ファイルサイズが10MBを超えています。期間を区切ったCSVファイルを選択してください。",
      );
      return;
    }
    try {
      const { text, encoding } = await decodeCsvFile(file);
      const detected = detectSbiCsvKind(text);
      let effectiveKind = kind;
      if (detected && detected !== kind) {
        effectiveKind = detected;
        setKind(detected);
        setAutoDetectedNotice(
          `CSVの内容から「${CSV_KIND_LABELS[detected]}」と自動判別して切り替えました。`,
        );
      }
      processCsvText(text, encoding, file.name, effectiveKind);
    } catch {
      setPreview(null);
      setFileError(
        "ファイルの読み込みに失敗しました。CSVファイルが破損していないか確認してください。",
      );
    }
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
    if (kind === "SBI_HOLDINGS") {
      processCsvText(
        SAMPLE_SBI_HOLDINGS_CSV,
        "UTF-8 (SaveFile形式サンプル)",
        "SaveFile_20261211_sample.csv",
        "SBI_HOLDINGS",
      );
    } else if (kind === "SBI_DIVIDENDS") {
      processCsvText(
        SAMPLE_SBI_DIVIDENDS_CSV,
        "UTF-8 (配当履歴サンプル)",
        "dividends_2026_sample.csv",
        "SBI_DIVIDENDS",
      );
    } else {
      processCsvText(
        SAMPLE_SBI_TRADES_CSV,
        "UTF-8 (サンプル)",
        "yakujo_202612_sample.csv",
        "SBI_TRADES",
      );
    }
  };

  const handleDownloadSample = () => {
    const content =
      kind === "SBI_HOLDINGS"
        ? SAMPLE_SBI_HOLDINGS_CSV
        : kind === "SBI_DIVIDENDS"
          ? SAMPLE_SBI_DIVIDENDS_CSV
          : SAMPLE_SBI_TRADES_CSV;
    const fileName =
      kind === "SBI_HOLDINGS"
        ? "SaveFile_sbi_holdings_sample.csv"
        : kind === "SBI_DIVIDENDS"
          ? "sbi_dividends_sample.csv"
          : "sbi_yakujo_sample.csv";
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

  const handleApplyManualMapping = () => {
    if (!preview || preview.kind !== "SBI_HOLDINGS" || !mapping) return;
    const result = parseHoldingsWithManualMapping(
      preview.rawText,
      preview.encoding,
      mapping,
    );
    setPreview({
      ...preview,
      result,
    });
  };

  const maskedStructureSummary = preview
    ? buildMaskedCsvStructureSummary({
        rawText: preview.rawText,
        encoding: preview.result.encoding,
        detectedFormat: preview.result.detectedFormat,
        validCount: preview.result.validCount,
        errorCount: preview.result.errorCount,
        skippedSections: preview.result.skippedSections,
      })
    : "";

  const handleCopyMaskedStructure = async () => {
    if (!maskedStructureSummary) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(maskedStructureSummary);
        setCopyStatus("copied");
        window.setTimeout(() => setCopyStatus("idle"), 2500);
        return;
      }
    } catch {
      // Fall through to legacy execCommand / manual select fallback
    }

    try {
      const textarea = document.createElement("textarea");
      textarea.value = maskedStructureSummary;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(textarea);
      if (ok) {
        setCopyStatus("copied");
        window.setTimeout(() => setCopyStatus("idle"), 2500);
        return;
      }
    } catch {
      // Fall through to showing text area
    }

    setShowStructureText(true);
    setCopyStatus("fallback");
  };

  const handleUndoImport = () => {
    const fileName = lastImportUndo?.fileName ?? completedBanner?.fileName;
    const ok = undoLastImport();
    if (ok) {
      setCompletedBanner(null);
      setUndoBanner(
        fileName
          ? `直前のインポート（${fileName}）を取り消し、取込前の状態に戻しました。`
          : "直前のインポートを取り消し、取込前の状態に戻しました。",
      );
    }
  };

  const handleCommitImport = () => {
    if (!preview) return;
    const now = new Date().toISOString();
    const historyItemId = `imp-${Date.now()}`;

    if (preview.kind === "SBI_TRADES") {
      const validTrades = preview.result.rows
        .filter(
          (r): r is typeof r & { data: Trade } =>
            r.status === "valid" && Boolean(r.data),
        )
        .map((r) => r.data);

      if (validTrades.length === 0) return;

      importTrades(validTrades, {
        id: historyItemId,
        importedAt: now,
        fileName: preview.fileName,
        kind: "SBI_TRADES",
        encoding: preview.result.encoding,
        importedCount: validTrades.length,
        skippedCount: preview.result.duplicateCount,
        errorCount: preview.result.errorCount,
      });

      setCompletedBanner({
        historyItemId,
        kind: "SBI_TRADES",
        importedCount: validTrades.length,
        skippedCount: preview.result.duplicateCount,
        fileName: preview.fileName,
      });
      setPreview(null);
      setShowMapping(false);
    } else if (preview.kind === "SBI_DIVIDENDS") {
      const validDividends = preview.result.rows
        .filter(
          (r): r is typeof r & { data: DividendRecord } =>
            r.status === "valid" && Boolean(r.data),
        )
        .map((r) => r.data);

      if (validDividends.length === 0) return;

      importDividends(validDividends, {
        id: historyItemId,
        importedAt: now,
        fileName: preview.fileName,
        kind: "SBI_DIVIDENDS",
        encoding: preview.result.encoding,
        importedCount: validDividends.length,
        skippedCount: preview.result.duplicateCount,
        errorCount: preview.result.errorCount,
      });

      setCompletedBanner({
        historyItemId,
        kind: "SBI_DIVIDENDS",
        importedCount: validDividends.length,
        skippedCount: preview.result.duplicateCount,
        fileName: preview.fileName,
      });
      setPreview(null);
      setShowMapping(false);
    } else {
      const validHoldings = preview.result.rows
        .filter(
          (r): r is typeof r & { data: Holding } =>
            r.status === "valid" && Boolean(r.data),
        )
        .map((r) => r.data);

      if (validHoldings.length === 0) return;

      importHoldings(validHoldings, holdingsMode, {
        id: historyItemId,
        importedAt: now,
        fileName: preview.fileName,
        kind: "SBI_HOLDINGS",
        encoding: preview.result.encoding,
        importedCount: validHoldings.length,
        skippedCount: preview.result.skippedSummaryRows ?? 0,
        errorCount: preview.result.errorCount,
        mode: holdingsMode,
      });

      setCompletedBanner({
        historyItemId,
        kind: "SBI_HOLDINGS",
        importedCount: validHoldings.length,
        skippedCount: 0,
        fileName: preview.fileName,
      });
      setPreview(null);
      setShowMapping(false);
    }

    setAutoDetectedNotice(null);
    setUndoBanner(null);

    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const rawMatrixForMapping =
    preview && preview.kind === "SBI_HOLDINGS"
      ? parseCsvMatrix(preview.rawText)
      : [];
  const selectedHeaderCols =
    mapping && rawMatrixForMapping[mapping.headerRowIndex]
      ? rawMatrixForMapping[mapping.headerRowIndex]
      : [];

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">
            CSVインポート
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            SBI証券の保有証券CSV（SaveFile）、約定履歴CSV、配当金・分配金履歴CSVを取り込めます（種別・文字コードを自動判別）。
          </p>
        </div>

        {dataMode === "sample" && (
          <button
            type="button"
            id="import-clear-sample-btn"
            onClick={() => clearAllData({ clearSnapshots: false })}
            className="inline-flex shrink-0 items-center justify-center self-start whitespace-nowrap rounded-lg border border-hairline bg-card px-3.5 py-2 text-xs font-semibold text-ink-secondary shadow-2xs transition-colors hover:border-border-strong hover:bg-subtle hover:text-ink sm:self-auto"
          >
            サンプルを消して空から始める
          </button>
        )}
      </div>

      {/* Local-Only Privacy Notice */}
      <div className="flex items-start gap-2.5 rounded-xl border border-hairline bg-brand-soft/55 px-4 py-3 text-xs text-ink-secondary">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          className="mt-0.5 h-4 w-4 shrink-0 text-brand"
          aria-hidden="true"
        >
          <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
          <path d="M7 11V7a5 5 0 0 1 10 0v4" />
        </svg>
        <p className="leading-relaxed">
          <strong className="font-semibold text-ink">
            ブラウザ内処理（外部送信なし）:
          </strong>{" "}
          読み込んだ実CSVデータはお使いのブラウザ内（localStorage）にのみ保存され、外部サーバーへは一切送信されません。
        </p>
      </div>

      {/* Undo Confirmation Banner */}
      {undoBanner && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-brand/25 bg-brand-soft/60 px-4 py-3 text-xs font-medium text-brand"
        >
          <span>{undoBanner}</span>
          <button
            type="button"
            onClick={() => setUndoBanner(null)}
            className="rounded px-2 py-0.5 text-[11px] font-semibold hover:bg-card"
          >
            閉じる
          </button>
        </div>
      )}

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
          <div className="flex flex-wrap items-center gap-2">
            {lastImportUndo?.historyItemId === completedBanner.historyItemId && (
              <button
                type="button"
                id="btn-undo-last-import-banner"
                onClick={handleUndoImport}
                className="inline-flex shrink-0 items-center justify-center rounded-lg border border-emerald-300 bg-card px-3 py-2 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-50"
              >
                取り消す
              </button>
            )}
            <Link
              href={
                completedBanner.kind === "SBI_TRADES"
                  ? "/trades"
                  : completedBanner.kind === "SBI_DIVIDENDS"
                    ? "/dividends"
                    : "/"
              }
              className="inline-flex shrink-0 items-center justify-center rounded-lg bg-gain px-3.5 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90"
            >
              {completedBanner.kind === "SBI_TRADES"
                ? "売買記録で確認する →"
                : completedBanner.kind === "SBI_DIVIDENDS"
                  ? "配当管理で確認する →"
                  : "保有銘柄一覧で確認する →"}
            </Link>
          </div>
        </div>
      )}

      {/* Step 1: Select Import Kind */}
      <section className="rounded-xl border border-hairline bg-card p-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-ink-muted">
          <div className="flex items-center gap-2">
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand text-[11px] font-bold text-white">
              1
            </span>
            取り込む CSV の種別を選択
          </div>
          <span className="rounded bg-subtle px-2 py-0.5 text-[11px] font-medium text-ink-secondary">
            ファイル選択時に種別を自動判別します
          </span>
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-3">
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
                SBI証券 保有証券CSV（SaveFile）
              </span>
              <span
                className={`h-4 w-4 shrink-0 rounded-full border-2 ${
                  kind === "SBI_HOLDINGS"
                    ? "border-brand bg-brand shadow-[inset_0_0_0_2px_white]"
                    : "border-border-strong"
                }`}
                aria-hidden="true"
              />
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
              株式（特定・NISA成長）と投資信託（特定・新NISA・旧つみたてNISA）が混在する保有証券CSVをまとめて取り込みます。
            </p>
          </button>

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
                className={`h-4 w-4 shrink-0 rounded-full border-2 ${
                  kind === "SBI_TRADES"
                    ? "border-brand bg-brand shadow-[inset_0_0_0_2px_white]"
                    : "border-border-strong"
                }`}
                aria-hidden="true"
              />
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
              国内株式・米国株式・投資信託の約定履歴CSVを「売買記録」に追加します。既存データと一致する行は自動で重複判定します。
            </p>
          </button>

          <button
            type="button"
            id="import-kind-dividends"
            onClick={() => handleKindChange("SBI_DIVIDENDS")}
            className={`rounded-xl border p-4 text-left transition-all ${
              kind === "SBI_DIVIDENDS"
                ? "border-brand bg-brand-soft/60 ring-1 ring-brand"
                : "border-hairline bg-card hover:border-border-strong hover:bg-subtle/40"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-ink">
                SBI証券 配当金・分配金履歴CSV
              </span>
              <span
                className={`h-4 w-4 shrink-0 rounded-full border-2 ${
                  kind === "SBI_DIVIDENDS"
                    ? "border-brand bg-brand shadow-[inset_0_0_0_2px_white]"
                    : "border-border-strong"
                }`}
                aria-hidden="true"
              />
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
              国内株・米国株・投資信託の配当金・分配金の受取履歴を取り込み、「配当管理」に反映します。重複行は自動スキップします。
            </p>
          </button>
        </div>

        {/* Collapsible SBI Download Guide */}
        <details className="mt-4 rounded-lg border border-hairline bg-canvas/50 px-3.5 py-2.5 text-xs text-ink-secondary">
          <summary className="cursor-pointer font-semibold text-ink">
            SBI証券でのCSVダウンロード場所（手順ガイド）
          </summary>
          <ul className="mt-2 list-disc space-y-1.5 pl-4 leading-relaxed">
            <li>
              <strong className="text-ink">国内株式 保有証券CSV:</strong>{" "}
              SBI証券PCサイトにログイン →「ポートフォリオ」または「口座管理」→「保有証券」画面の{" "}
              <strong>「CSVダウンロード」</strong>（ファイル名例:{" "}
              <code className="rounded bg-subtle px-1 py-0.5 font-mono text-[11px]">
                SaveFile_YYYYMMDD.csv
              </code>
              ）
            </li>
            <li>
              <strong className="text-ink">国内株式 約定履歴CSV:</strong>{" "}
              「口座管理」→「取引履歴」→「約定履歴」で期間を指定して照会 →{" "}
              <strong>「CSVダウンロード」</strong>
            </li>
            <li>
              <strong className="text-ink">米国株式 約定履歴CSV:</strong>{" "}
              外貨建商品取引サイト →「口座管理」→「取引履歴」→「約定履歴」→{" "}
              <strong>「CSVダウンロード」</strong>
            </li>
            <li>
              <strong className="text-ink">配当金・分配金履歴CSV:</strong>{" "}
              「My資産」→「配当金・分配金履歴」で期間を指定して照会 →{" "}
              <strong>「CSVダウンロード」</strong>
            </li>
          </ul>
        </details>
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
            Shift_JIS / UTF-8 を自動判別・英字入り証券コード（141A等）や複数預りセクションに対応
          </p>

          <input
            ref={fileInputRef}
            id="csv-file-input"
            type="file"
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.currentTarget.value = "";
              if (file) {
                void handleFile(file);
              }
            }}
          />

          <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
            <label
              htmlFor="csv-file-input"
              id="btn-select-csv"
              className="cursor-pointer rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand-hover"
            >
              ファイルを選択
            </label>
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

        {fileError && (
          <div
            role="alert"
            className="mt-3 rounded-lg border border-rose-200 bg-loss-bg px-3.5 py-2.5 text-xs font-medium text-loss"
          >
            {fileError}
          </div>
        )}

        {autoDetectedNotice && (
          <div
            role="status"
            className="mt-3 rounded-lg border border-brand/25 bg-brand-soft/60 px-3.5 py-2.5 text-xs font-medium text-brand"
          >
            {autoDetectedNotice}
          </div>
        )}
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

            <div className="tabular-nums flex shrink-0 flex-wrap gap-2 text-xs font-semibold">
              <span className="whitespace-nowrap rounded-md bg-gain-bg px-2.5 py-1 text-gain">
                取込対象 {preview.result.validCount}件
              </span>
              {preview.result.duplicateCount > 0 && (
                <span className="whitespace-nowrap rounded-md bg-amber-50 px-2.5 py-1 text-amber-800">
                  重複スキップ {preview.result.duplicateCount}件
                </span>
              )}
              {preview.result.errorCount > 0 && (
                <span className="whitespace-nowrap rounded-md bg-loss-bg px-2.5 py-1 text-loss">
                  エラー {preview.result.errorCount}件
                </span>
              )}
            </div>
          </div>

          {dataMode === "sample" && (
            <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-900">
              現在サンプル表示中です。取り込みを実行すると、サンプルデータ（保有・売買・配当）は自動的にクリアされ、取り込んだ実データのみへ切り替わります（サンプルと混在しません）。
            </div>
          )}

          {/* Diagnostic Notes (Skipped sections / summary rows / lot aggregation) */}
          {((preview.result.skippedSections &&
            preview.result.skippedSections.length > 0) ||
            (preview.result.skippedSummaryRows ?? 0) > 0 ||
            (preview.result.aggregatedCount ?? 0) > 0 ||
            (preview.result.warnings && preview.result.warnings.length > 0)) && (
            <div className="mt-4 space-y-1.5 rounded-lg border border-hairline bg-canvas/70 p-3 text-xs text-ink-secondary">
              {preview.result.skippedSections &&
                preview.result.skippedSections.length > 0 && (
                  <div>
                    <span className="font-semibold text-ink">
                      対象外セクションを自動除外:
                    </span>{" "}
                    {preview.result.skippedSections.join(" / ")}
                  </div>
                )}
              {(preview.result.skippedSummaryRows ?? 0) > 0 && (
                <div>
                  <span className="font-semibold text-ink">合計行を自動スキップ:</span>{" "}
                  {preview.result.skippedSummaryRows}行
                </div>
              )}
              {(preview.result.aggregatedCount ?? 0) > 0 && (
                <div>
                  <span className="font-semibold text-ink">複数行を加重平均で合算:</span>{" "}
                  同一銘柄・同一口座の重複 {preview.result.aggregatedCount}行をまとめました
                </div>
              )}
              {preview.result.warnings?.map((warn) => (
                <div key={warn} className="text-amber-800">
                  ※ {warn}
                </div>
              ))}
            </div>
          )}

          {/* Verification Helper: Copy Privacy-Masked CSV Structure */}
          <div className="mt-4 rounded-lg border border-hairline bg-canvas/50 p-3 text-xs">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-ink-secondary">
                <span className="font-semibold text-ink">
                  フォーマット検証用:
                </span>{" "}
                銘柄名・金額・株数・口座番号をすべて自動マスクし、見出し構造だけをコピーできます。
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <button
                  type="button"
                  id="btn-copy-masked-structure"
                  onClick={() => void handleCopyMaskedStructure()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-card px-3 py-1.5 font-semibold text-brand ring-1 ring-inset ring-brand/30 transition-colors hover:bg-brand-soft"
                >
                  {copyStatus === "copied"
                    ? "コピーしました ✓"
                    : "CSV構造をコピー（マスク済）"}
                </button>
                <button
                  type="button"
                  id="btn-toggle-masked-structure"
                  onClick={() => setShowStructureText((prev) => !prev)}
                  className="rounded-md px-2 py-1.5 font-medium text-ink-secondary hover:bg-subtle hover:text-ink"
                >
                  {showStructureText ? "閉じる" : "中身を確認"}
                </button>
              </div>
            </div>

            {copyStatus === "fallback" && (
              <p className="mt-2 text-[11px] text-amber-800">
                自動コピーがブロックされたため、下のテキストを長押しして「すべて選択 → コピー」してください。
              </p>
            )}

            {showStructureText && (
              <textarea
                id="masked-structure-textarea"
                readOnly
                value={maskedStructureSummary}
                rows={10}
                onFocus={(e) => e.currentTarget.select()}
                className="mt-2.5 w-full rounded-lg border border-hairline bg-card p-2.5 font-mono text-[11px] leading-relaxed text-ink focus:border-brand focus:outline-none"
              />
            )}
          </div>

          {/* Merge / Replace mode for Holdings CSV */}
          {preview.kind === "SBI_HOLDINGS" && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-subtle/70 px-3.5 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-4">
                <span className="font-semibold text-ink-secondary">
                  反映方法:
                </span>
                <label className="flex cursor-pointer items-center gap-1.5 text-ink">
                  <input
                    type="radio"
                    name="holdings-mode"
                    value="replace"
                    checked={holdingsMode === "replace"}
                    onChange={() => setHoldingsMode("replace")}
                    className="accent-brand"
                  />
                  保有銘柄をすべて置き換え（実データ確認におすすめ）
                </label>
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
              </div>

              <button
                type="button"
                id="btn-toggle-column-mapping"
                onClick={() => setShowMapping((prev) => !prev)}
                className="font-semibold text-brand underline-offset-2 hover:underline"
              >
                {showMapping
                  ? "列マッピング調整を閉じる"
                  : "列がずれる場合：手動マッピング"}
              </button>
            </div>
          )}

          {/* Manual Column Mapping Fallback Panel */}
          {preview.kind === "SBI_HOLDINGS" && showMapping && mapping && (
            <div className="mt-4 rounded-xl border border-brand/25 bg-brand-soft/35 p-4 text-xs">
              <div className="font-bold text-ink">
                列マッピングの手動調整（自動認識が合わない場合）
              </div>
              <p className="mt-1 text-ink-secondary">
                先頭行から見出し行と各列を選んで「この列指定で再解析」を押してください。
              </p>

              <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="flex flex-col gap-1">
                  <span className="font-medium text-ink-secondary">
                    ヘッダー行
                  </span>
                  <select
                    value={mapping.headerRowIndex}
                    onChange={(e) =>
                      setMapping({
                        ...mapping,
                        headerRowIndex: Number(e.target.value),
                      })
                    }
                    className="rounded-md border border-hairline bg-card px-2 py-1.5 text-ink"
                  >
                    {rawMatrixForMapping.slice(0, 20).map((cols, idx) => (
                      <option key={idx} value={idx}>
                        {idx + 1}行目:{" "}
                        {cols.filter(Boolean).slice(0, 3).join(", ") || "(空行)"}
                      </option>
                    ))}
                  </select>
                </label>

                <ColumnSelect
                  label="銘柄コード列（必須）"
                  value={mapping.symbolCol}
                  cols={selectedHeaderCols}
                  onChange={(v) => setMapping({ ...mapping, symbolCol: v })}
                />
                <ColumnSelect
                  label="銘柄名列（任意）"
                  value={mapping.nameCol}
                  cols={selectedHeaderCols}
                  allowNone="コード列から自動抽出"
                  onChange={(v) => setMapping({ ...mapping, nameCol: v })}
                />
                <ColumnSelect
                  label="保有株数・数量列（必須）"
                  value={mapping.quantityCol}
                  cols={selectedHeaderCols}
                  onChange={(v) => setMapping({ ...mapping, quantityCol: v })}
                />
                <ColumnSelect
                  label="取得単価列（必須）"
                  value={mapping.avgCostCol}
                  cols={selectedHeaderCols}
                  onChange={(v) => setMapping({ ...mapping, avgCostCol: v })}
                />
                <ColumnSelect
                  label="現在値列（任意）"
                  value={mapping.currentPriceCol}
                  cols={selectedHeaderCols}
                  allowNone="なし（取得単価で補完）"
                  onChange={(v) =>
                    setMapping({ ...mapping, currentPriceCol: v })
                  }
                />
                <ColumnSelect
                  label="預り区分列（任意）"
                  value={mapping.accountCol}
                  cols={selectedHeaderCols}
                  allowNone="なし（特定口座扱い）"
                  onChange={(v) => setMapping({ ...mapping, accountCol: v })}
                />
                <div className="flex items-end">
                  <button
                    type="button"
                    id="btn-apply-manual-mapping"
                    onClick={handleApplyManualMapping}
                    className="w-full rounded-md bg-brand px-3 py-1.5 font-semibold text-white hover:bg-brand-hover"
                  >
                    この列指定で再解析
                  </button>
                </div>
              </div>

              {preview.result.rawMatrixPreview &&
                preview.result.rawMatrixPreview.length > 0 && (
                  <div className="mt-3 overflow-x-auto rounded-lg border border-hairline bg-card p-2">
                    <div className="mb-1 text-[11px] font-semibold text-ink-muted">
                      CSV 先頭プレビュー（確認用）
                    </div>
                    <table className="w-full border-collapse font-mono text-[11px]">
                      <tbody>
                        {preview.result.rawMatrixPreview
                          .slice(0, 8)
                          .map((r, rIdx) => (
                            <tr
                              key={rIdx}
                              className="border-b border-hairline/60 last:border-b-0"
                            >
                              {r.slice(0, 8).map((cell, cIdx) => (
                                <td
                                  key={cIdx}
                                  className="whitespace-nowrap px-2 py-1 text-ink-secondary"
                                >
                                  {cell}
                                </td>
                              ))}
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                )}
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
                      <th className="px-3 py-2.5 text-right">実現損益(円)</th>
                    </>
                  ) : preview.kind === "SBI_DIVIDENDS" ? (
                    <>
                      <th className="px-3 py-2.5">入金日</th>
                      <th className="px-3 py-2.5">銘柄 / 口座</th>
                      <th className="px-3 py-2.5 text-right">税引前</th>
                      <th className="px-3 py-2.5 text-right">税額</th>
                      <th className="px-3 py-2.5 text-right">受取額(円換算)</th>
                    </>
                  ) : (
                    <>
                      <th className="px-3 py-2.5">銘柄・ファンド / 口座</th>
                      <th className="px-3 py-2.5 text-right">保有数量</th>
                      <th className="px-3 py-2.5 text-right">取得単価</th>
                      <th className="px-3 py-2.5 text-right">現在値 / 基準価額</th>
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
                          {row.note && (
                            <div className="mt-0.5 text-[11px] text-ink-muted">
                              {row.note}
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
                              {row.data.market !== "FUND" && (
                                <span className="mr-1.5 font-mono font-semibold text-brand">
                                  {row.data.symbol}
                                </span>
                              )}
                              <span className="font-medium text-ink">
                                {row.data.name}
                              </span>
                              <span
                                className={`ml-1.5 inline-flex whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] ${
                                  row.data.market === "FUND"
                                    ? "bg-teal-50 text-teal-800"
                                    : "bg-subtle text-ink-secondary"
                                }`}
                              >
                                {MARKET_LABELS[row.data.market]} /{" "}
                                {ACCOUNT_LABELS[row.data.accountType]}
                              </span>
                            </td>
                            <td className="tabular-nums whitespace-nowrap px-3 py-2.5 text-right">
                              {formatQuantity(row.data.quantity, row.data.market)} ×{" "}
                              {formatCurrency(row.data.price, row.data.currency)}
                            </td>
                            <td className="tabular-nums whitespace-nowrap px-3 py-2.5 text-right font-semibold text-ink">
                              {formatJpy(row.data.settlementAmountJpy)}
                            </td>
                            <td className="tabular-nums whitespace-nowrap px-3 py-2.5 text-right font-semibold text-ink">
                              {typeof row.data.realizedPnlJpy === "number"
                                ? formatJpy(row.data.realizedPnlJpy)
                                : "—"}
                            </td>
                          </>
                        ) : (
                          <td colSpan={6} className="px-3 py-2.5 text-loss">
                            {row.rawSummary}
                          </td>
                        )}
                      </tr>
                    ))
                  : preview.kind === "SBI_DIVIDENDS"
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
                                {formatDateJP(row.data.paymentDate)}
                              </td>
                              <td className="px-3 py-2.5">
                                {row.data.market !== "FUND" &&
                                  row.data.symbol && (
                                    <span className="mr-1.5 font-mono font-semibold text-brand">
                                      {row.data.symbol}
                                    </span>
                                  )}
                                <span className="font-medium text-ink">
                                  {row.data.name}
                                </span>
                                <span className="ml-1.5 inline-flex whitespace-nowrap rounded bg-subtle px-1.5 py-0.5 text-[10px] text-ink-secondary">
                                  {MARKET_LABELS[row.data.market]} /{" "}
                                  {ACCOUNT_LABELS[row.data.accountType]}
                                </span>
                              </td>
                              <td className="tabular-nums whitespace-nowrap px-3 py-2.5 text-right">
                                {formatCurrency(
                                  row.data.grossAmount,
                                  row.data.currency,
                                )}
                              </td>
                              <td className="tabular-nums whitespace-nowrap px-3 py-2.5 text-right text-ink-muted">
                                {formatCurrency(row.data.tax, row.data.currency)}
                              </td>
                              <td className="tabular-nums whitespace-nowrap px-3 py-2.5 text-right font-semibold text-gain">
                                {formatJpy(row.data.netAmountJpy)}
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
                          {row.note && (
                            <div className="mt-0.5 text-[11px] text-ink-muted">
                              {row.note}
                            </div>
                          )}
                        </td>
                        {row.data ? (
                          <>
                            <td className="px-3 py-2.5">
                              {row.data.market !== "FUND" && (
                                <span className="mr-1.5 font-mono font-semibold text-brand">
                                  {row.data.symbol}
                                </span>
                              )}
                              <span className="font-medium text-ink">
                                {row.data.name}
                              </span>
                              <span
                                className={`ml-1.5 inline-flex whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] ${
                                  row.data.market === "FUND"
                                    ? "bg-teal-50 text-teal-800"
                                    : "bg-subtle text-ink-secondary"
                                }`}
                              >
                                {MARKET_LABELS[row.data.market]} /{" "}
                                {ACCOUNT_LABELS[row.data.accountType]}
                              </span>
                            </td>
                            <td className="tabular-nums whitespace-nowrap px-3 py-2.5 text-right font-medium text-ink">
                              {formatQuantity(row.data.quantity, row.data.market)}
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
              onClick={() => {
                setPreview(null);
                setShowMapping(false);
              }}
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
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-ink">最近のインポート履歴</h2>
          {lastImportUndo && (
            <button
              type="button"
              id="btn-undo-last-import-history"
              onClick={handleUndoImport}
              className="rounded-lg border border-hairline bg-card px-3 py-1.5 text-xs font-semibold text-ink-secondary transition-colors hover:border-brand hover:bg-brand-soft hover:text-brand"
            >
              直前のインポートを取り消す
            </button>
          )}
        </div>
        {importHistory.length === 0 ? (
          <p className="mt-3 text-xs text-ink-muted">
            インポート履歴はまだありません。
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-hairline">
            {importHistory.map((item) => {
              const canUndo = lastImportUndo?.historyItemId === item.id;
              return (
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
                        {item.kind === "SBI_TRADES"
                          ? "約定履歴"
                          : item.kind === "SBI_DIVIDENDS"
                            ? "配当履歴"
                            : "保有証券"}
                      </span>
                      <span className="rounded bg-subtle px-1.5 py-0.5 text-[11px] text-ink-secondary">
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
                        スキップ {item.skippedCount}
                      </span>
                    )}
                    {item.errorCount > 0 && (
                      <span className="text-loss">エラー {item.errorCount}</span>
                    )}
                    {canUndo && (
                      <button
                        type="button"
                        onClick={handleUndoImport}
                        className="ml-1 rounded border border-hairline px-2 py-0.5 text-[11px] font-semibold text-ink-secondary hover:border-brand hover:bg-brand-soft hover:text-brand"
                      >
                        元に戻す
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* JSON Backup & Restore Card */}
      <section className="rounded-xl border border-hairline bg-card p-5 shadow-2xs">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-bold text-ink">
              全データのバックアップ / 復元（JSON ＆ ローカル世代履歴）
            </h2>
            <p className="mt-1 text-xs text-ink-secondary">
              保有銘柄・ウォッチリスト・売買記録・配当実績・投資ノート・NISA枠設定に加え、各種設定（テーマ/プライバシー等）や画面表示設定（フィルタ/並び順/試算条件等）を1つのJSONファイルに書き出し、復元できます。
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              id="import-export-backup-btn"
              onClick={() => {
                const json = exportBackupJson();
                const blob = new Blob([json], { type: "application/json" });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                const stamp = new Date().toISOString().slice(0, 10);
                a.href = url;
                a.download = `kabu-log-folio-backup-${stamp}.json`;
                a.click();
                URL.revokeObjectURL(url);
                setBackupNotice({
                  tone: "ok",
                  text: `バックアップファイル（kabu-log-folio-backup-${stamp}.json）を保存しました。`,
                });
              }}
              className="rounded-lg border border-hairline bg-card px-3.5 py-2 text-xs font-semibold text-ink transition-colors hover:bg-subtle"
            >
              JSONを書き出す
            </button>
            <input
              ref={backupInputRef}
              type="file"
              accept="application/json,.json"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.currentTarget.value = "";
                if (!file) return;
                if (file.size > MAX_BACKUP_FILE_BYTES) {
                  setBackupNotice({
                    tone: "error",
                    text: "バックアップファイルサイズが10MBの上限を超えています。",
                  });
                  return;
                }
                void file
                  .text()
                  .then((text) => {
                    const res = importBackupJson(text);
                    if (res.ok) {
                      const extras: string[] = [];
                      if (res.counts.restoredSettings) extras.push("設定含む");
                      if (res.counts.viewStateCount > 0) {
                        extras.push(`表示設定 ${res.counts.viewStateCount}件`);
                      }
                      const suffix =
                        extras.length > 0 ? `・${extras.join("・")}` : "";
                      setBackupNotice({
                        tone: "ok",
                        text: `復元しました（保有 ${res.counts.holdings}件・ウォッチ ${res.counts.watchlist}件・売買 ${res.counts.trades}件・配当 ${res.counts.dividends}件・ノート ${res.counts.symbolNotes}件${suffix}）。`,
                      });
                    } else {
                      setBackupNotice({ tone: "error", text: res.error });
                    }
                  })
                  .catch(() => {
                    setBackupNotice({
                      tone: "error",
                      text: "ファイルの読み込みに失敗しました。",
                    });
                  });
              }}
            />
            <button
              type="button"
              id="import-restore-backup-btn"
              onClick={() => backupInputRef.current?.click()}
              className="rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand-hover"
            >
              JSONから復元
            </button>
          </div>
        </div>
        {backupNotice && (
          <div
            role="status"
            className={`mt-3 rounded-lg border px-3.5 py-2 text-xs font-medium ${
              backupNotice.tone === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-rose-200 bg-loss-bg text-loss"
            }`}
          >
            {backupNotice.text}
          </div>
        )}
        <div className="mt-4">
          <GenerationSnapshotList
            onRestored={(msg) => setBackupNotice({ tone: "ok", text: msg })}
          />
        </div>
      </section>
    </div>
  );
}

function ColumnSelect({
  label,
  value,
  cols,
  allowNone,
  onChange,
}: {
  label: string;
  value: number;
  cols: string[];
  allowNone?: string;
  onChange: (idx: number) => void;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="font-medium text-ink-secondary">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="rounded-md border border-hairline bg-card px-2 py-1.5 text-ink"
      >
        {allowNone && <option value={-1}>{allowNone}</option>}
        {cols.map((col, idx) => (
          <option key={idx} value={idx}>
            列{idx + 1}: {col || "(空)"}
          </option>
        ))}
      </select>
    </label>
  );
}

function StatusBadge({ status }: { status: "valid" | "duplicate" | "error" }) {
  if (status === "valid") {
    return (
      <span className="inline-flex whitespace-nowrap rounded bg-gain-bg px-1.5 py-0.5 text-[11px] font-semibold text-gain">
        取込可
      </span>
    );
  }
  if (status === "duplicate") {
    return (
      <span className="inline-flex whitespace-nowrap rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">
        重複スキップ
      </span>
    );
  }
  return (
    <span className="inline-flex whitespace-nowrap rounded bg-loss-bg px-1.5 py-0.5 text-[11px] font-semibold text-loss">
      エラー
    </span>
  );
}
