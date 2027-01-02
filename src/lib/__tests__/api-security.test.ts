import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  guardApiRequest,
  parseJsonObjectBody,
  readResponseTextWithLimit,
  resetRateLimiterForTests,
  safeUpstreamFetch,
  toValidatedYahooTicker,
} from "@/lib/api-security";

describe("api-security", () => {
  afterEach(() => {
    resetRateLimiterForTests();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  describe("toValidatedYahooTicker", () => {
    it("normalizes valid JP and US tickers", () => {
      expect(toValidatedYahooTicker("7203", "JP")).toBe("7203.T");
      expect(toValidatedYahooTicker("141a", "JP")).toBe("141A.T");
      expect(toValidatedYahooTicker("7203.T", "JP")).toBe("7203.T");
      expect(toValidatedYahooTicker("7203.S", "JP")).toBe("7203.S");
      expect(toValidatedYahooTicker("aapl", "US")).toBe("AAPL");
      expect(toValidatedYahooTicker("BRK.B", "US")).toBe("BRK-B");
      expect(toValidatedYahooTicker("ＢＲＫ.Ｂ", "US")).toBe("BRK-B");
    });

    it("rejects traversal, special characters, oversized inputs, and FUND", () => {
      expect(toValidatedYahooTicker("..", "JP")).toBeNull();
      expect(toValidatedYahooTicker("..", "US")).toBeNull();
      expect(toValidatedYahooTicker(".", "US")).toBeNull();
      expect(toValidatedYahooTicker("AA..BB", "US")).toBeNull();
      expect(toValidatedYahooTicker("7203/foo", "JP")).toBeNull();
      expect(toValidatedYahooTicker("7203?x=1", "JP")).toBeNull();
      expect(toValidatedYahooTicker("7203#hash", "JP")).toBeNull();
      expect(toValidatedYahooTicker("7203.X", "JP")).toBeNull();
      expect(toValidatedYahooTicker("AAPL-", "US")).toBeNull();
      expect(toValidatedYahooTicker("A".repeat(25), "US")).toBeNull();
      expect(toValidatedYahooTicker("0331418A", "FUND")).toBeNull();
      expect(toValidatedYahooTicker("", "JP")).toBeNull();
    });
  });

  describe("parseJsonObjectBody", () => {
    it("parses valid JSON objects", async () => {
      const req = new NextRequest("https://example.com/api/quotes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ items: [{ symbol: "7203", market: "JP" }] }),
      });
      const res = await parseJsonObjectBody(req);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.body.items).toEqual([{ symbol: "7203", market: "JP" }]);
      }
    });

    it("returns 400 for null, arrays, primitives, and malformed JSON", async () => {
      for (const raw of ["null", "[]", '"str"', "123", "{bad"]) {
        const req = new NextRequest("https://example.com/api/quotes", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: raw,
        });
        const res = await parseJsonObjectBody(req);
        expect(res.ok).toBe(false);
        if (!res.ok) {
          expect(res.response.status).toBe(400);
        }
      }
    });

    it("returns 413 when payload exceeds maxBytes", async () => {
      const req = new NextRequest("https://example.com/api/quotes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ data: "x".repeat(200) }),
      });
      const res = await parseJsonObjectBody(req, 100);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.response.status).toBe(413);
      }
    });

    it("cancels chunked ReadableStream without Content-Length as soon as maxBytes is exceeded", async () => {
      const encoder = new TextEncoder();
      let pulls = 0;
      let cancelled = false;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          pulls += 1;
          controller.enqueue(encoder.encode("a".repeat(60)));
          if (pulls >= 10) {
            controller.close();
          }
        },
        cancel() {
          cancelled = true;
        },
      });

      const req = new NextRequest("https://example.com/api/quotes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: stream,
        duplex: "half",
      } as ConstructorParameters<typeof NextRequest>[1]);

      const res = await parseJsonObjectBody(req, 100);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.response.status).toBe(413);
      }
      expect(cancelled).toBe(true);
      expect(pulls).toBeLessThan(10);
    });
  });

  describe("guardApiRequest", () => {
    it("blocks cross-site Sec-Fetch-Site and mismatched Origin", () => {
      const crossSite = new NextRequest("https://app.example/api/quotes", {
        method: "POST",
        headers: {
          "sec-fetch-site": "cross-site",
          "content-type": "application/json",
        },
      });
      expect(
        guardApiRequest(crossSite, {
          routeKey: "test:cross-site",
          maxRequests: 10,
          requireJsonContentType: true,
        })?.status,
      ).toBe(403);

      const badOrigin = new NextRequest("https://app.example/api/quotes", {
        method: "POST",
        headers: {
          origin: "https://evil.example",
          "content-type": "application/json",
        },
      });
      expect(
        guardApiRequest(badOrigin, {
          routeKey: "test:origin",
          maxRequests: 10,
          requireJsonContentType: true,
        })?.status,
      ).toBe(403);
    });

    it("allows matching host / x-forwarded-host Origin and enforces JSON content-type", () => {
      const sameOrigin = new NextRequest("http://127.0.0.1:3000/api/quotes", {
        method: "POST",
        headers: {
          origin: "https://my-app.vercel.app",
          "x-forwarded-host": "my-app.vercel.app",
          "x-forwarded-proto": "https",
          "content-type": "application/json",
        },
      });
      expect(
        guardApiRequest(sameOrigin, {
          routeKey: "test:same-origin",
          maxRequests: 10,
          requireJsonContentType: true,
        }),
      ).toBeNull();

      const badContentType = new NextRequest("https://my-app.vercel.app/api/quotes", {
        method: "POST",
        headers: {
          origin: "https://my-app.vercel.app",
          "content-type": "text/plain",
        },
      });
      expect(
        guardApiRequest(badContentType, {
          routeKey: "test:ct",
          maxRequests: 10,
          requireJsonContentType: true,
        })?.status,
      ).toBe(415);
    });

    it("enforces sliding-window rate limit with Retry-After header", () => {
      const makeReq = () =>
        new NextRequest("https://app.example/api/quotes", {
          method: "POST",
          headers: {
            "x-real-ip": "203.0.113.10",
            "content-type": "application/json",
          },
        });

      expect(
        guardApiRequest(makeReq(), {
          routeKey: "test:rl",
          maxRequests: 2,
          windowMs: 60_000,
          requireJsonContentType: true,
        }),
      ).toBeNull();
      expect(
        guardApiRequest(makeReq(), {
          routeKey: "test:rl",
          maxRequests: 2,
          windowMs: 60_000,
          requireJsonContentType: true,
        }),
      ).toBeNull();

      const blocked = guardApiRequest(makeReq(), {
        routeKey: "test:rl",
        maxRequests: 2,
        windowMs: 60_000,
        requireJsonContentType: true,
      });
      expect(blocked?.status).toBe(429);
      expect(Number(blocked?.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    });

    it("ignores spoofed proxy IP headers by default to prevent rate-limit bypass", () => {
      vi.stubEnv("VERCEL", "");
      vi.stubEnv("TRUST_PROXY_HEADERS", "");
      const makeSpoofedReq = (headers: Record<string, string>) =>
        new NextRequest("https://app.example/api/quotes", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...headers,
          },
        });

      expect(
        guardApiRequest(makeSpoofedReq({ "x-real-ip": "198.51.100.1" }), {
          routeKey: "test:spoof",
          maxRequests: 2,
          requireJsonContentType: true,
        }),
      ).toBeNull();
      expect(
        guardApiRequest(
          makeSpoofedReq({ "x-forwarded-for": "198.51.100.2" }),
          {
            routeKey: "test:spoof",
            maxRequests: 2,
            requireJsonContentType: true,
          },
        ),
      ).toBeNull();
      expect(
        guardApiRequest(
          makeSpoofedReq({ "x-vercel-forwarded-for": "198.51.100.3" }),
          {
            routeKey: "test:spoof",
            maxRequests: 2,
            requireJsonContentType: true,
          },
        )?.status,
      ).toBe(429);
    });

    it("uses x-vercel-forwarded-for per client IP when VERCEL=1", () => {
      vi.stubEnv("VERCEL", "1");
      const makeReq = (ip: string) =>
        new NextRequest("https://app.example/api/quotes", {
          method: "POST",
          headers: {
            "x-vercel-forwarded-for": ip,
            "content-type": "application/json",
          },
        });

      expect(
        guardApiRequest(makeReq("203.0.113.1"), {
          routeKey: "test:vercel",
          maxRequests: 1,
          requireJsonContentType: true,
        }),
      ).toBeNull();
      expect(
        guardApiRequest(makeReq("203.0.113.1"), {
          routeKey: "test:vercel",
          maxRequests: 1,
          requireJsonContentType: true,
        })?.status,
      ).toBe(429);
      expect(
        guardApiRequest(makeReq("203.0.113.2"), {
          routeKey: "test:vercel",
          maxRequests: 1,
          requireJsonContentType: true,
        }),
      ).toBeNull();
    });
  });

  describe("safeUpstreamFetch & readResponseTextWithLimit", () => {
    it("rejects disallowed hosts and cross-host redirects", async () => {
      await expect(
        safeUpstreamFetch("https://evil.example/data"),
      ).rejects.toThrow();
      await expect(
        safeUpstreamFetch("http://query1.finance.yahoo.com/v8/finance/chart/AAPL"),
      ).rejects.toThrow();

      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          new Response(null, {
            status: 302,
            headers: { location: "https://evil.example/steal" },
          }),
        );
      vi.stubGlobal("fetch", fetchMock);

      await expect(
        safeUpstreamFetch("https://query1.finance.yahoo.com/v8/finance/chart/AAPL"),
      ).rejects.toThrow();
    });

    it("follows redirects within allowlisted hosts and enforces response byte limit", async () => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          new Response(null, {
            status: 302,
            headers: {
              location: "https://finance.yahoo.co.jp/quote/7203.T",
            },
          }),
        )
        .mockResolvedValueOnce(
          new Response("ok-body", { status: 200 }),
        );
      vi.stubGlobal("fetch", fetchMock);

      const res = await safeUpstreamFetch(
        "https://query1.finance.yahoo.com/v8/finance/chart/7203.T",
      );
      expect(res.ok).toBe(true);
      expect(await readResponseTextWithLimit(res, 100)).toBe("ok-body");

      const hugeRes = new Response("a".repeat(200), { status: 200 });
      await expect(readResponseTextWithLimit(hugeRes, 100)).rejects.toThrow();
    });
  });
});
