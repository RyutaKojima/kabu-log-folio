import { findFundPresetByCode, resolveFundCode } from "./fund-nav";
import type { Holding } from "./types";

export interface ExternalStockLink {
  id: string;
  label: string;
  badge: string;
  description: string;
  url: string;
}

export type ExternalLinkTarget = Pick<Holding, "market" | "symbol" | "name">;

/**
 * Normalizes a Japanese stock/ETF/REIT code (e.g. "７２０３", "7203.T", "130a").
 * Supports 4-character alphanumeric TSE codes introduced in 2024.
 * Returns null if the input does not match a valid 4-character code.
 */
export function normalizeJpStockCode(rawSymbol: string): string | null {
  const cleaned = rawSymbol
    .normalize("NFKC")
    .trim()
    .toUpperCase()
    .replace(/\.T$/i, "");
  if (!/^[0-9A-Z]{4}$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

/**
 * Normalizes a US stock/ETF ticker (e.g. "aapl", "ＢＲＫ.Ｂ").
 * Returns null if the input does not match a valid ticker format.
 */
export function normalizeUsTicker(rawSymbol: string): string | null {
  const cleaned = rawSymbol.normalize("NFKC").trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9.-]{0,9}$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

/**
 * Generates deterministic external site URLs for a stock or mutual fund
 * without requiring API keys or server-side scraping.
 */
export function getExternalStockLinks(
  target: ExternalLinkTarget,
): ExternalStockLink[] {
  if (target.market === "JP") {
    const code = normalizeJpStockCode(target.symbol);
    if (!code) return [];
    const encodedCode = encodeURIComponent(code);

    return [
      {
        id: "shikiho",
        label: "会社四季報",
        badge: "四季報",
        description: "東洋経済 会社四季報オンラインの銘柄ページ",
        url: `https://shikiho.toyokeizai.net/stocks/${encodedCode}`,
      },
      {
        id: "yahoo-jp-incentive",
        label: "Yahoo!優待",
        badge: "優待",
        description: "Yahoo!ファイナンスの株主優待情報ページ",
        url: `https://finance.yahoo.co.jp/quote/${encodedCode}.T/incentive`,
      },
      {
        id: "minkabu",
        label: "みんかぶ",
        badge: "銘柄評価",
        description: "みんかぶの株価診断・予想・目標株価ページ",
        url: `https://minkabu.jp/stock/${encodedCode}`,
      },
      {
        id: "kabutan",
        label: "株探",
        badge: "決算・業績",
        description: "株探（かぶたん）の決算速報・業績・ニュースページ",
        url: `https://kabutan.jp/stock/?code=${encodedCode}`,
      },
      {
        id: "yahoo-jp",
        label: "Yahoo!ファイナンス",
        badge: "総合",
        description: "Yahoo!ファイナンスの総合情報・掲示板ページ",
        url: `https://finance.yahoo.co.jp/quote/${encodedCode}.T`,
      },
      {
        id: "irbank",
        label: "IR BANK",
        badge: "財務・配当",
        description: "IR BANKの決算・配当履歴・財務推移ページ",
        url: `https://irbank.net/${encodedCode}`,
      },
    ];
  }

  if (target.market === "US") {
    const ticker = normalizeUsTicker(target.symbol);
    if (!ticker) return [];
    const encodedTicker = encodeURIComponent(ticker);
    const yahooUsTicker = ticker.replace(/\./g, "-");
    const encodedYahooUsTicker = encodeURIComponent(yahooUsTicker);

    return [
      {
        id: "yahoo-jp-us",
        label: "Yahoo!ファイナンス",
        badge: "日本語・総合",
        description: "Yahoo!ファイナンスの米国株情報ページ",
        url: `https://finance.yahoo.co.jp/quote/${encodedTicker}`,
      },
      {
        id: "kabutan-us",
        label: "株探 米国株",
        badge: "日本語・業績",
        description: "株探米国株の業績・チャート・ニュースページ",
        url: `https://us.kabutan.jp/stocks/${encodedTicker}`,
      },
      {
        id: "seeking-alpha",
        label: "Seeking Alpha",
        badge: "銘柄評価",
        description: "Seeking Alphaのアナリスト評価・配当指標ページ",
        url: `https://seekingalpha.com/symbol/${encodedTicker}`,
      },
      {
        id: "yahoo-us",
        label: "Yahoo Finance",
        badge: "英語・財務",
        description: "Yahoo Finance（米国版）の財務・指標ページ",
        url: `https://finance.yahoo.com/quote/${encodedYahooUsTicker}`,
      },
    ];
  }

  if (target.market === "FUND") {
    const fundCode = resolveFundCode(target);
    if (fundCode) {
      const encodedCode = encodeURIComponent(fundCode);
      const preset = findFundPresetByCode(fundCode);
      const links: ExternalStockLink[] = [
        {
          id: "yahoo-jp-fund",
          label: "Yahoo!ファイナンス",
          badge: "投信情報",
          description: "Yahoo!ファイナンスの投資信託情報ページ",
          url: `https://finance.yahoo.co.jp/quote/${encodedCode}`,
        },
        {
          id: "yahoo-jp-fund-holdings",
          label: "Yahoo! 組入銘柄",
          badge: "組入上位",
          description: "Yahoo!ファイナンスの組入上位銘柄ページ",
          url: `https://finance.yahoo.co.jp/quote/${encodedCode}/holdings`,
        },
      ];

      if (preset?.isinCd) {
        links.push({
          id: "toushin-lib",
          label: "投信ライブラリー",
          badge: "公式データ",
          description: "投資信託協会 投信総合検索ライブラリーの公式情報ページ",
          url: `https://toushin-lib.fwg.ne.jp/FdsWeb/FDST030000?isinCd=${encodeURIComponent(preset.isinCd)}`,
        });
      }

      return links;
    }

    const trimmedName = target.name.trim();
    if (trimmedName) {
      return [
        {
          id: "yahoo-jp-fund-search",
          label: "Yahoo!ファイナンス検索",
          badge: "ファンド検索",
          description: "Yahoo!ファイナンスで投資信託を検索",
          url: `https://finance.yahoo.co.jp/search/?query=${encodeURIComponent(trimmedName)}`,
        },
      ];
    }
  }

  return [];
}
