import { describe, expect, it } from "vitest";
import {
  MAX_VIEW_STATE_ENTRIES,
  MAX_VIEW_STATE_VALUE_BYTES,
  getOwnRecordValue,
  isSafeRecordKey,
  sanitizeViewStates,
  validateAndSanitizeBackupPayload,
} from "@/lib/backup-validation";
import {
  INITIAL_DAILY_SNAPSHOTS,
  INITIAL_DIVIDENDS,
  INITIAL_DIVIDEND_FORECASTS,
  INITIAL_HOLDINGS,
  INITIAL_IMPORT_HISTORY,
  INITIAL_SHAREHOLDER_BENEFITS,
  INITIAL_SYMBOL_NOTES,
  INITIAL_TRADES,
  INITIAL_WATCHLIST,
} from "@/lib/mock-data";

describe("backup-validation", () => {
  it("accepts a full backup built from initial mock data", () => {
    const full = {
      version: 1,
      app: "kabu-log-folio",
      exportedAt: "2026-12-01T00:00:00.000Z",
      data: {
        holdings: INITIAL_HOLDINGS,
        trades: INITIAL_TRADES,
        dividends: INITIAL_DIVIDENDS,
        dividendForecasts: INITIAL_DIVIDEND_FORECASTS,
        symbolNotes: INITIAL_SYMBOL_NOTES,
        shareholderBenefits: INITIAL_SHAREHOLDER_BENEFITS,
        watchlist: INITIAL_WATCHLIST,
        dailySnapshots: INITIAL_DAILY_SNAPSHOTS,
        importHistory: INITIAL_IMPORT_HISTORY,
        usdJpyRate: 154.5,
        dataMode: "sample",
        settings: {
          themeMode: "dark",
          colorMode: "jp",
          privacyMode: true,
          dividendIncludeFunds: false,
        },
        viewState: {
          "holdings.sortField": "value",
        },
      },
    };

    const result = validateAndSanitizeBackupPayload(full);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.payload.data.holdings.length).toBe(INITIAL_HOLDINGS.length);
      expect(result.payload.data.settings?.colorMode).toBe("jp");
      expect(result.payload.data.viewState).toEqual({
        "holdings.sortField": "value",
      });
    }
  });

  it("rejects invalid holdings, trades, and dividends elements", () => {
    const base = {
      version: 1,
      app: "kabu-log-folio",
      exportedAt: "2026-12-01T00:00:00.000Z",
      data: {
        holdings: [],
        trades: [],
        dividends: [],
        dividendForecasts: {},
        symbolNotes: {},
        importHistory: [],
        usdJpyRate: 150,
        dataMode: "real",
      },
    };

    expect(
      validateAndSanitizeBackupPayload({
        ...base,
        data: { ...base.data, holdings: [null] },
      }).ok,
    ).toBe(false);

    expect(
      validateAndSanitizeBackupPayload({
        ...base,
        data: {
          ...base.data,
          holdings: [{ id: "h1", symbol: "7203", quantity: Number.NaN }],
        },
      }).ok,
    ).toBe(false);

    expect(
      validateAndSanitizeBackupPayload({
        ...base,
        data: {
          ...base.data,
          holdings: [
            {
              ...INITIAL_HOLDINGS[0],
              market: "INVALID",
            },
          ],
        },
      }).ok,
    ).toBe(false);

    expect(
      validateAndSanitizeBackupPayload({
        ...base,
        data: {
          ...base.data,
          trades: [{ ...INITIAL_TRADES[0], side: "SHORT" }],
        },
      }).ok,
    ).toBe(false);

    expect(
      validateAndSanitizeBackupPayload({
        ...base,
        data: {
          ...base.data,
          dividends: [{ ...INITIAL_DIVIDENDS[0], netAmountJpy: Number.POSITIVE_INFINITY }],
        },
      }).ok,
    ).toBe(false);
  });

  it("strips forbidden keys and protects lookups from prototype properties", () => {
    expect(isSafeRecordKey("__proto__")).toBe(false);
    expect(isSafeRecordKey("constructor")).toBe(false);
    expect(isSafeRecordKey("prototype")).toBe(false);
    expect(isSafeRecordKey("7203")).toBe(true);

    const record = { "7203": { value: 100 } };
    expect(getOwnRecordValue(record, "7203")).toEqual({ value: 100 });
    expect(getOwnRecordValue(record, "toString")).toBeUndefined();
    expect(getOwnRecordValue(record, "constructor")).toBeUndefined();

    const parsed = JSON.parse(
      JSON.stringify({
        version: 1,
        app: "kabu-log-folio",
        exportedAt: "2026-12-01T00:00:00.000Z",
        data: {
          holdings: [],
          trades: [],
          dividends: [],
          dividendForecasts: {},
          symbolNotes: {},
          importHistory: [],
          usdJpyRate: 150,
          dataMode: "real",
        },
      }).replace(
        '"symbolNotes":{}',
        '"symbolNotes":{"__proto__":{"symbolKey":"__proto__","updatedAt":"2026-01-01"},"constructor":{"symbolKey":"constructor","updatedAt":"2026-01-01"},"7203":{"symbolKey":"7203","updatedAt":"2026-01-01"}}',
      ),
    ) as unknown;

    const result = validateAndSanitizeBackupPayload(parsed);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(Object.keys(result.payload.data.symbolNotes)).toEqual(["7203"]);
    }
  });

  it("sanitizes viewState keys, strips nested forbidden keys, and enforces limits", () => {
    const rawViewState = JSON.parse(
      '{"valid.key":{"ok":true,"__proto__":{"polluted":true}},"bad key!":1,"__proto__":{"x":1},"huge":"' +
        "a".repeat(MAX_VIEW_STATE_VALUE_BYTES + 10) +
        '"}',
    ) as Record<string, unknown>;

    const cleaned = sanitizeViewStates(rawViewState);
    expect(Object.keys(cleaned)).toEqual(["valid.key"]);
    expect(cleaned["valid.key"]).toEqual({ ok: true });
    expect(Object.hasOwn(cleaned["valid.key"] as object, "__proto__")).toBe(
      false,
    );

    const many: Record<string, unknown> = {};
    for (let i = 0; i < MAX_VIEW_STATE_ENTRIES + 25; i += 1) {
      many[`key.${i}`] = i;
    }
    expect(Object.keys(sanitizeViewStates(many)).length).toBe(
      MAX_VIEW_STATE_ENTRIES,
    );
  });
});
