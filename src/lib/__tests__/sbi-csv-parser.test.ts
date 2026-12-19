import { describe, expect, it } from "vitest";
import {
  SAMPLE_SBI_DIVIDENDS_CSV,
  SAMPLE_SBI_HOLDINGS_CSV,
  SAMPLE_SBI_TRADES_CSV,
  decodeCsvBytes,
  detectSbiCsvKind,
  parseSbiDividendsCsv,
  parseSbiHoldingsCsv,
  parseSbiTradesCsv,
} from "../sbi-csv-parser";

describe("sbi-csv-parser", () => {
  it("decodes UTF-8 with BOM cleanly", () => {
    const bom = new Uint8Array([0xef, 0xbb, 0xbf]);
    const body = new TextEncoder().encode("銘柄コード,銘柄名称\n7203,トヨタ自動車");
    const combined = new Uint8Array(bom.length + body.length);
    combined.set(bom, 0);
    combined.set(body, bom.length);

    const decoded = decodeCsvBytes(combined);
    expect(decoded.encoding).toBe("UTF-8 (BOM)");
    expect(decoded.text).toContain("トヨタ自動車");
  });

  it("auto-detects SBI CSV kinds accurately", () => {
    expect(detectSbiCsvKind(SAMPLE_SBI_HOLDINGS_CSV)).toBe("SBI_HOLDINGS");
    expect(detectSbiCsvKind(SAMPLE_SBI_TRADES_CSV)).toBe("SBI_TRADES");
    expect(detectSbiCsvKind(SAMPLE_SBI_DIVIDENDS_CSV)).toBe("SBI_DIVIDENDS");
  });

  it("parses sample SBI holdings CSV including alphanumeric code and mutual funds", () => {
    const res = parseSbiHoldingsCsv(
      SAMPLE_SBI_HOLDINGS_CSV,
      "UTF-8",
      "sample_holdings.csv",
    );
    expect(res.kind).toBe("SBI_HOLDINGS");
    expect(res.errorCount).toBe(0);
    expect(res.validCount).toBe(7);

    const trial = res.rows.find((r) => r.data?.symbol === "141A")?.data;
    expect(trial?.accountType).toBe("SPECIFIC");
    expect(trial?.quantity).toBe(100);

    const orcan = res.rows.find((r) =>
      r.data?.name.includes("オール・カントリー"),
    )?.data;
    expect(orcan?.market).toBe("FUND");
    expect(orcan?.accountType).toBe("NISA_TSUMITATE");
    expect(orcan?.quantity).toBe(120_000);
  });

  it("parses sample SBI trades CSV and detects duplicates", () => {
    const first = parseSbiTradesCsv(
      SAMPLE_SBI_TRADES_CSV,
      "UTF-8",
      "sample_trades.csv",
      [],
      154.5,
    );
    expect(first.kind).toBe("SBI_TRADES");
    expect(first.errorCount).toBe(0);
    expect(first.validCount).toBe(5);

    const existing = first.rows
      .filter((r) => r.status === "valid" && r.data)
      .map((r) => r.data!);
    const second = parseSbiTradesCsv(
      SAMPLE_SBI_TRADES_CSV,
      "UTF-8",
      "sample_trades.csv",
      existing,
      154.5,
    );
    expect(second.validCount).toBe(0);
    expect(second.duplicateCount).toBe(5);
  });

  it("parses sample SBI dividends CSV", () => {
    const res = parseSbiDividendsCsv(
      SAMPLE_SBI_DIVIDENDS_CSV,
      "UTF-8",
      [],
      154.5,
    );
    expect(res.kind).toBe("SBI_DIVIDENDS");
    expect(res.errorCount).toBe(0);
    expect(res.validCount).toBe(3);
  });
});
