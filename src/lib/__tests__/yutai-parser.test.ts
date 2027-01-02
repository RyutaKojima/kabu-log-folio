import { describe, expect, it } from "vitest";
import {
  extractYenValueFromText,
  parseYahooJpIncentiveHtml,
  resolveYutaiForShares,
} from "@/lib/yutai-parser";

describe("extractYenValueFromText", () => {
  it("extracts JPY and point amounts and ignores percentage-only discounts", () => {
    expect(extractYenValueFromText("2,000円分")).toBe(2000);
    expect(extractYenValueFromText("2年以上3年未満 1,500ポイント 5年以上6年未満 3,000ポイント")).toBe(1500);
    expect(extractYenValueFromText("自社カタログギフト 1万円相当")).toBe(10000);
    expect(extractYenValueFromText("QUOカード 3,000円")).toBe(3000);
    expect(extractYenValueFromText("買い物20%割引券")).toBeUndefined();
    expect(extractYenValueFromText("自社製品詰め合わせ")).toBeUndefined();
  });
});

describe("parseYahooJpIncentiveHtml", () => {
  it("parses NTT (9432) benefit with long-term condition while ignoring sidebar rankings", () => {
    const html = `
      <html><body>
        <h1>ＮＴＴ(株)の株主優待</h1>
        <section>
          <h2>株主優待の概要</h2>
          <table>
            <tr><th>権利付き最終日</th><td>2027年3月29日</td></tr>
            <tr><th>単元株数</th><td>100株</td></tr>
            <tr><th>優待の種類</th><td>その他</td></tr>
          </table>
        </section>
        <section>
          <h2>株主優待の内容</h2>
          <p>dポイントの贈呈</p>
          <table>
            <tr><th>100株以上</th><td>2年以上3年未満 1,500ポイント 5年以上6年未満 3,000ポイント</td></tr>
          </table>
          <p>※保有期間は2年以上継続保有が必要。</p>
        </section>
        <section>
          <h2>投資金額</h2>
          <table><tr><td>100株</td><td>17,620円</td></tr></table>
        </section>
        <aside>
          <h2>12月権利確定の全カテゴリーの人気ランキング</h2>
          <p>権利確定日 12月末日・6月末日</p>
        </aside>
      </body></html>
    `;

    const res = parseYahooJpIncentiveHtml(html, {
      symbolCode: "9432",
      holdingShares: 100,
    });
    expect(res.hasBenefit).toBe(true);
    expect(res.rightsMonths).toEqual([3]);
    expect(res.minShares).toBe(100);
    expect(res.estimatedAnnualValueJpy).toBe(1500);
    expect(res.category).toBe("その他");
    expect(res.description).toContain("dポイントの贈呈");
    expect(res.longTermCondition).toContain("2年以上");
    expect(res.sourceUrl).toBe("https://finance.yahoo.co.jp/quote/9432.T/incentive");
  });

  it("parses Skylark (3197) semi-annual benefit and matches tier by holdingShares", () => {
    const html = `
      <html><body>
        <h2>株主優待の概要</h2>
        <table>
          <tr><th>権利付き最終日</th><td>2026年12月28日、2027年6月28日</td></tr>
          <tr><th>単元株数</th><td>100株</td></tr>
          <tr><th>優待の種類</th><td>食事（割引）券</td></tr>
        </table>
        <h2>株主優待の内容</h2>
        <p>株主様ご優待券（電子チケット） 継続保有半年以上</p>
        <table>
          <tr><th>100株以上</th><td>2,000円分</td></tr>
          <tr><th>300株以上</th><td>5,000円分</td></tr>
          <tr><th>500株以上</th><td>8,000円分</td></tr>
        </table>
        <table>
          <tr><th>100株以上</th><td>継続保有半年以上：5倍</td></tr>
          <tr><th>300株以上</th><td>継続保有半年以上：6倍</td></tr>
        </table>
        <h2>投資金額</h2>
        <p>100株 370,400円</p>
        <h2>人気ランキング</h2>
        <p>権利確定日 3月末日</p>
      </body></html>
    `;

    const res100 = parseYahooJpIncentiveHtml(html, {
      symbolCode: "3197",
      holdingShares: 100,
    });
    expect(res100.hasBenefit).toBe(true);
    expect(res100.rightsMonths).toEqual([6, 12]);
    expect(res100.estimatedAnnualValueJpy).toBe(4000);
    expect(res100.longTermCondition).toContain("継続保有半年以上");

    const res300 = parseYahooJpIncentiveHtml(html, {
      symbolCode: "3197",
      holdingShares: 300,
    });
    expect(res300.estimatedAnnualValueJpy).toBe(10000);
    expect(res300.description).toContain("300株以上");
  });

  it("returns hasBenefit=false for stocks with no yutai (e.g. 8306)", () => {
    const html = `
      <html><body>
        <h2>(株)三菱ＵＦＪフィナンシャル・グループの株主優待</h2>
        <p>株主優待情報はありません</p>
        <aside>
          <h2>12月権利確定の全カテゴリーの人気ランキング</h2>
          <p>権利確定日 12月末日</p>
        </aside>
      </body></html>
    `;

    const res = parseYahooJpIncentiveHtml(html, { symbolCode: "8306" });
    expect(res.hasBenefit).toBe(false);
    expect(res.rightsMonths).toEqual([]);
    expect(res.estimatedAnnualValueJpy).toBe(0);
    expect(res.sourceUrl).toBe("https://finance.yahoo.co.jp/quote/8306.T/incentive");
  });

  it("safely strips script/style with whitespace end tags, nested script payloads, and avoids double-unescaping", () => {
    const html = `
      <html><body>
        <script>const bad = "10,000円分";</script >
        <style>.hidden { color: red; }</style >
        <h2>株主優待の概要</h2>
        <table>
          <tr><th>権利付き最終日</th><td>2027年3月29日</td></tr>
          <tr><th>単元株数</th><td>100株</td></tr>
          <tr><th>優待の種類</th><td>金券</td></tr>
        </table>
        <h2>株主優待の内容</h2>
        <p>優待券 &amp;lt;script&amp;gt;alert(1)&amp;lt;/script&amp;gt;<script>window.__BAD__=1</script ><style>.x{}</style ></p>
        <table>
          <tr><th>100株以上</th><td>QUOカード 1,000円分<scr<script>ipt>alert(2)</script></td></tr>
        </table>
      </body></html>
    `;

    const res = parseYahooJpIncentiveHtml(html, {
      symbolCode: "9999",
      holdingShares: 100,
    });
    expect(res.hasBenefit).toBe(true);
    expect(res.estimatedAnnualValueJpy).toBe(1000);
    expect(res.description).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(res.description).not.toContain("<script>");
    expect(res.description).not.toContain("window.__BAD__");
    expect(res.description).not.toContain(".x{}");
    expect(res.description).not.toContain("alert(2)");
  });
});

describe("resolveYutaiForShares", () => {
  it("matches benefit tiers client-side and encodes sourceUrl safely", () => {
    const html = `
      <html><body>
        <h2>株主優待の概要</h2>
        <table>
          <tr><th>権利付き最終日</th><td>2026年12月28日、2027年6月28日</td></tr>
          <tr><th>単元株数</th><td>100株</td></tr>
          <tr><th>優待の種類</th><td>食事（割引）券</td></tr>
        </table>
        <h2>株主優待の内容</h2>
        <p>株主様ご優待券（電子チケット）</p>
        <table>
          <tr><th>100株以上</th><td>2,000円分</td></tr>
          <tr><th>300株以上</th><td>5,000円分</td></tr>
          <tr><th>500株以上</th><td>8,000円分</td></tr>
        </table>
      </body></html>
    `;

    const parsed = parseYahooJpIncentiveHtml(html, { symbolCode: "3197" });
    const item = {
      annualValueJpy: parsed.estimatedAnnualValueJpy,
      rightsMonths: parsed.rightsMonths,
      description: parsed.description,
      minShares: parsed.minShares,
      longTermCondition: parsed.longTermCondition,
      category: parsed.category,
      tiers: parsed.tiers,
      intro: parsed.intro,
      isAnnualMentioned: parsed.isAnnualMentioned,
    };

    const at100 = resolveYutaiForShares(item, 100);
    expect(at100.annualValueJpy).toBe(4000);
    expect(at100.description).toContain("100株以上");

    const at300 = resolveYutaiForShares(item, 300);
    expect(at300.annualValueJpy).toBe(10000);
    expect(at300.description).toContain("300株以上");

    const at50 = resolveYutaiForShares(item, 50);
    expect(at50.annualValueJpy).toBe(4000);
    expect(at50.minShares).toBe(100);

    const encoded = parseYahooJpIncentiveHtml("<html></html>", {
      symbolCode: "3197/x",
    });
    expect(encoded.sourceUrl).toBe(
      "https://finance.yahoo.co.jp/quote/3197%2FX.T/incentive",
    );
  });
});
