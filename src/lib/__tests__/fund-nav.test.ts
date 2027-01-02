import { describe, expect, it } from "vitest";
import {
  guessFundPresetByName,
  isValidJpFundCode,
  parseToushinCsvNavPoints,
  resolveFundCode,
} from "@/lib/fund-nav";

describe("fund-nav", () => {
  it("validates 8-character Japanese mutual fund association codes", () => {
    expect(isValidJpFundCode("0331418A")).toBe(true);
    expect(isValidJpFundCode("89311199")).toBe(true);
    expect(isValidJpFundCode(" 0331418a ")).toBe(true);
    expect(isValidJpFundCode("０３３１４１８Ａ")).toBe(true);
    expect(isValidJpFundCode("7203")).toBe(false);
    expect(isValidJpFundCode("0331418AB")).toBe(false);
    expect(isValidJpFundCode("0331-18A")).toBe(false);
    expect(isValidJpFundCode("")).toBe(false);
  });

  it("matches popular fund presets by normalized Japanese name", () => {
    const orukan = guessFundPresetByName(
      "ｅＭＡＸＩＳ　Ｓｌｉｍ　全世界株式（オール・カントリー）",
    );
    expect(orukan?.code).toBe("0331418A");

    const sp500 = guessFundPresetByName("SBI・V・S&P500インデックス・ファンド");
    expect(sp500?.code).toBe("89311199");

    const sp500HalfWidthDot = guessFundPresetByName(
      "SBI･V･S&P500インデックス･ファンド",
    );
    expect(sp500HalfWidthDot?.code).toBe("89311199");

    const unknown = guessFundPresetByName("未知のアクティブファンド");
    expect(unknown).toBeNull();
  });

  it("resolves fund code preferring explicit valid symbol over name guess", () => {
    expect(
      resolveFundCode({
        market: "FUND",
        symbol: "03311187",
        name: "オルカン",
      }),
    ).toBe("03311187");

    expect(
      resolveFundCode({
        market: "FUND",
        symbol: "",
        name: "eMAXIS Slim 全世界株式（オール・カントリー）",
      }),
    ).toBe("0331418A");

    expect(
      resolveFundCode({
        market: "JP",
        symbol: "0331418A",
        name: "オルカン",
      }),
    ).toBeNull();

    expect(
      resolveFundCode({
        market: "FUND",
        symbol: "",
        name: "未登録ファンド",
      }),
    ).toBeNull();
  });

  it("parses Toushin Association CSV rows into sorted ascending PricePoints", () => {
    const csv = [
      "年月日,基準価額(円),純資産総額(百万円),分配金",
      "2026年04月03日,\"26,500\",100000,0",
      "2026/04/01,\"26,100\",99500,0",
      "2026/04/02,26300,99800,0",
      "2026/04/02,26350,99850,0", // duplicate date overwrites previous
      "invalid,row,ignored,0",
    ].join("\n");

    const points = parseToushinCsvNavPoints(csv);
    expect(points).toEqual([
      { date: "2026-04-01", close: 26100 },
      { date: "2026-04-02", close: 26350 },
      { date: "2026-04-03", close: 26500 },
    ]);
  });
});
