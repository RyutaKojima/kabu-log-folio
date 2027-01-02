import { describe, expect, it } from "vitest";
import {
  cleanJpStockName,
  extractJpStockNameFromYahooHtml,
} from "@/lib/jp-stock-name";

describe("cleanJpStockName", () => {
  it("strips leading/trailing (株) and normalizes full-width characters and HTML entities", () => {
    expect(cleanJpStockName("トヨタ自動車(株)")).toBe("トヨタ自動車");
    expect(cleanJpStockName("（株）キーエンス")).toBe("キーエンス");
    expect(cleanJpStockName("三菱ＵＦＪ　フィナンシャル・グループ(株)")).toBe(
      "三菱UFJ フィナンシャル・グループ",
    );
    expect(cleanJpStockName("Ａ＆Ｂホールディングス&amp;Co.(株)")).toBe(
      "A&Bホールディングス&Co.",
    );
  });

  it("decodes HTML entities in a single pass without double-unescaping", () => {
    expect(cleanJpStockName("A&amp;lt;B&amp;amp;C&amp;quot;D")).toBe(
      "A&lt;B&amp;C&quot;D",
    );
    expect(
      cleanJpStockName("&lt;X&gt; &quot;Y&quot; &#39;Z&#39; &apos;W&apos;&nbsp;Co."),
    ).toBe(`<X> "Y" 'Z' 'W' Co.`);
  });

  it("rejects empty strings and generic Yahoo! Finance error/site titles", () => {
    expect(cleanJpStockName("   ")).toBe("");
    expect(cleanJpStockName("Yahoo!ファイナンス - 株価・株式情報")).toBe("");
    expect(cleanJpStockName("お探しのページが見つかりません")).toBe("");
  });
});

describe("extractJpStockNameFromYahooHtml", () => {
  it("extracts stock name from window.__PRELOADED_STATE__ mainStocksPriceBoard", () => {
    const html = `
      <html><head><title>fallback</title></head><body>
      <script>window.__PRELOADED_STATE__ = {"mainStocksPriceBoard":{"priceBoard":{"name":"トヨタ自動車(株)"}}};</script>
      </body></html>
    `;
    expect(extractJpStockNameFromYahooHtml(html)).toBe("トヨタ自動車");
  });

  it("extracts ETF name from window.__PRELOADED_STATE__ mainEtfPriceBoard", () => {
    const html = `
      <html><body>
      <script>window.__PRELOADED_STATE__ = {"mainEtfPriceBoard":{"priceBoard":{"name":"ＮＥＸＴ　ＦＵＮＤＳ　日経平均連動型上場投信"}}};</script>
      </body></html>
    `;
    expect(extractJpStockNameFromYahooHtml(html)).toBe(
      "NEXT FUNDS 日経平均連動型上場投信",
    );
  });

  it("falls back to meta og:title before bracket", () => {
    const html = `
      <html><head>
        <meta property="og:title" content="トヨタ自動車(株)【7203】：株価・株式情報 - Yahoo!ファイナンス" />
      </head><body></body></html>
    `;
    expect(extractJpStockNameFromYahooHtml(html)).toBe("トヨタ自動車");

    const reversedHtml = `
      <html><head>
        <meta content="ソニーグループ(株)【6758】：株価・株式情報 - Yahoo!ファイナンス" property="og:title" />
      </head><body></body></html>
    `;
    expect(extractJpStockNameFromYahooHtml(reversedHtml)).toBe("ソニーグループ");
  });

  it("falls back to <title> before bracket", () => {
    const html = `
      <html><head>
        <title>ＮＥＸＴ　ＦＵＮＤＳ　ＴＯＰＩＸ連動型上場投信【1306】：株価・株式情報 - Yahoo!ファイナンス</title>
      </head><body></body></html>
    `;
    expect(extractJpStockNameFromYahooHtml(html)).toBe(
      "NEXT FUNDS TOPIX連動型上場投信",
    );
  });

  it("returns null on unrelated or 404 HTML", () => {
    const html = `
      <html><head>
        <title>ページが見つかりません - Yahoo!ファイナンス</title>
      </head><body><p>Not found</p></body></html>
    `;
    expect(extractJpStockNameFromYahooHtml(html)).toBeNull();
    expect(extractJpStockNameFromYahooHtml("")).toBeNull();
  });
});
