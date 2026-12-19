import { describe, expect, it } from "vitest";
import {
  getExternalStockLinks,
  normalizeJpStockCode,
  normalizeUsTicker,
} from "@/lib/external-links";

function assertValidHttpsLinks(links: { url: string }[]) {
  for (const link of links) {
    expect(link.url.startsWith("https://")).toBe(true);
    expect(() => new URL(link.url)).not.toThrow();
  }
}

describe("normalizeJpStockCode", () => {
  it("normalizes 4-digit, full-width, .T suffixed, and alphanumeric TSE codes", () => {
    expect(normalizeJpStockCode("7203")).toBe("7203");
    expect(normalizeJpStockCode(" 7203.T ")).toBe("7203");
    expect(normalizeJpStockCode("7203.t")).toBe("7203");
    expect(normalizeJpStockCode("７２０３")).toBe("7203");
    expect(normalizeJpStockCode("130a")).toBe("130A");
    expect(normalizeJpStockCode("１３０ａ.Ｔ")).toBe("130A");
  });

  it("returns null for invalid JP stock codes", () => {
    expect(normalizeJpStockCode("")).toBeNull();
    expect(normalizeJpStockCode("   ")).toBeNull();
    expect(normalizeJpStockCode("123")).toBeNull();
    expect(normalizeJpStockCode("12345")).toBeNull();
    expect(normalizeJpStockCode("72-3")).toBeNull();
  });
});

describe("normalizeUsTicker", () => {
  it("normalizes standard, lowercase, full-width, and dotted US tickers", () => {
    expect(normalizeUsTicker("AAPL")).toBe("AAPL");
    expect(normalizeUsTicker(" voo ")).toBe("VOO");
    expect(normalizeUsTicker("ＢＲＫ.Ｂ")).toBe("BRK.B");
    expect(normalizeUsTicker("BRK-B")).toBe("BRK-B");
  });

  it("returns null for invalid US tickers", () => {
    expect(normalizeUsTicker("")).toBeNull();
    expect(normalizeUsTicker("   ")).toBeNull();
    expect(normalizeUsTicker("-AAPL")).toBeNull();
    expect(normalizeUsTicker("VERYLONGTICKER")).toBeNull();
    expect(normalizeUsTicker("AA/PL")).toBeNull();
  });
});

describe("getExternalStockLinks", () => {
  it("returns curated JP stock links with normalized code", () => {
    const links = getExternalStockLinks({
      market: "JP",
      symbol: "7203.T",
      name: "トヨタ自動車",
    });

    assertValidHttpsLinks(links);
    expect(links.map((l) => l.id)).toEqual([
      "shikiho",
      "yahoo-jp-incentive",
      "minkabu",
      "kabutan",
      "yahoo-jp",
      "irbank",
    ]);
    expect(links.find((l) => l.id === "shikiho")?.url).toBe(
      "https://shikiho.toyokeizai.net/stocks/7203",
    );
    expect(links.find((l) => l.id === "yahoo-jp-incentive")?.url).toBe(
      "https://finance.yahoo.co.jp/quote/7203.T/incentive",
    );
    expect(links.find((l) => l.id === "minkabu")?.url).toBe(
      "https://minkabu.jp/stock/7203",
    );
    expect(links.find((l) => l.id === "kabutan")?.url).toBe(
      "https://kabutan.jp/stock/?code=7203",
    );
    expect(links.find((l) => l.id === "yahoo-jp")?.url).toBe(
      "https://finance.yahoo.co.jp/quote/7203.T",
    );
    expect(links.find((l) => l.id === "irbank")?.url).toBe(
      "https://irbank.net/7203",
    );
  });

  it("supports alphanumeric TSE codes and returns empty array for invalid JP codes", () => {
    const alphaLinks = getExternalStockLinks({
      market: "JP",
      symbol: "130a",
      name: "Veritas In Silico",
    });
    assertValidHttpsLinks(alphaLinks);
    expect(alphaLinks.find((l) => l.id === "shikiho")?.url).toBe(
      "https://shikiho.toyokeizai.net/stocks/130A",
    );

    expect(
      getExternalStockLinks({ market: "JP", symbol: "", name: "空コード" }),
    ).toEqual([]);
    expect(
      getExternalStockLinks({ market: "JP", symbol: "12345", name: "不正" }),
    ).toEqual([]);
  });

  it("returns US stock links and converts dots to hyphens only for Yahoo Finance US", () => {
    const links = getExternalStockLinks({
      market: "US",
      symbol: "brk.b",
      name: "Berkshire Hathaway",
    });

    assertValidHttpsLinks(links);
    expect(links.map((l) => l.id)).toEqual([
      "yahoo-jp-us",
      "kabutan-us",
      "seeking-alpha",
      "yahoo-us",
    ]);
    expect(links.find((l) => l.id === "yahoo-jp-us")?.url).toBe(
      "https://finance.yahoo.co.jp/quote/BRK.B",
    );
    expect(links.find((l) => l.id === "kabutan-us")?.url).toBe(
      "https://us.kabutan.jp/stocks/BRK.B",
    );
    expect(links.find((l) => l.id === "seeking-alpha")?.url).toBe(
      "https://seekingalpha.com/symbol/BRK.B",
    );
    expect(links.find((l) => l.id === "yahoo-us")?.url).toBe(
      "https://finance.yahoo.com/quote/BRK-B",
    );

    expect(
      getExternalStockLinks({ market: "US", symbol: "voo", name: "VOO" }).find(
        (l) => l.id === "yahoo-us",
      )?.url,
    ).toBe("https://finance.yahoo.com/quote/VOO");
    expect(
      getExternalStockLinks({ market: "US", symbol: "", name: "Empty" }),
    ).toEqual([]);
  });

  it("resolves FUND links from explicit 8-char code including ISIN preset", () => {
    const links = getExternalStockLinks({
      market: "FUND",
      symbol: "0331418A",
      name: "オルカン",
    });

    assertValidHttpsLinks(links);
    expect(links.map((l) => l.id)).toEqual([
      "yahoo-jp-fund",
      "yahoo-jp-fund-holdings",
      "toushin-lib",
    ]);
    expect(links.find((l) => l.id === "yahoo-jp-fund")?.url).toBe(
      "https://finance.yahoo.co.jp/quote/0331418A",
    );
    expect(links.find((l) => l.id === "yahoo-jp-fund-holdings")?.url).toBe(
      "https://finance.yahoo.co.jp/quote/0331418A/holdings",
    );
    expect(links.find((l) => l.id === "toushin-lib")?.url).toBe(
      "https://toushin-lib.fwg.ne.jp/FdsWeb/FDST030000?isinCd=JP90C000H1T1",
    );
  });

  it("auto-resolves popular FUND links by name when symbol is empty", () => {
    const links = getExternalStockLinks({
      market: "FUND",
      symbol: "",
      name: "eMAXIS Slim 全世界株式（オール・カントリー）",
    });

    assertValidHttpsLinks(links);
    expect(links.map((l) => l.id)).toEqual([
      "yahoo-jp-fund",
      "yahoo-jp-fund-holdings",
      "toushin-lib",
    ]);
    expect(links.find((l) => l.id === "yahoo-jp-fund")?.url).toBe(
      "https://finance.yahoo.co.jp/quote/0331418A",
    );
  });

  it("omits toushin-lib link for valid 8-char FUND code without preset ISIN", () => {
    const links = getExternalStockLinks({
      market: "FUND",
      symbol: "9999999A",
      name: "カスタム投資信託",
    });

    assertValidHttpsLinks(links);
    expect(links.map((l) => l.id)).toEqual([
      "yahoo-jp-fund",
      "yahoo-jp-fund-holdings",
    ]);
  });

  it("falls back to Yahoo Finance search for unknown FUND names and returns empty when blank", () => {
    const searchLinks = getExternalStockLinks({
      market: "FUND",
      symbol: "",
      name: "未知のバランスファンド",
    });

    assertValidHttpsLinks(searchLinks);
    expect(searchLinks).toHaveLength(1);
    expect(searchLinks[0].id).toBe("yahoo-jp-fund-search");
    expect(searchLinks[0].url).toBe(
      `https://finance.yahoo.co.jp/search/?query=${encodeURIComponent("未知のバランスファンド")}`,
    );

    expect(
      getExternalStockLinks({ market: "FUND", symbol: "", name: "   " }),
    ).toEqual([]);
  });
});
