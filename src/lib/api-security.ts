import { NextResponse, type NextRequest } from "next/server";
import type { Market } from "./types";

export const ALLOWED_UPSTREAM_HOSTS = new Set([
  "query1.finance.yahoo.com",
  "finance.yahoo.co.jp",
  "toushin-lib.fwg.ne.jp",
]);

const FORBIDDEN_RECORD_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_RATE_LIMIT_KEYS = 1000;
const rateLimitStore = new Map<string, number[]>();

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function isSafeRecordKey(key: string): boolean {
  if (!key || key.length > 120) return false;
  return !FORBIDDEN_RECORD_KEYS.has(key);
}

export function asTrimmedString(value: unknown, maxLen = 120): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLen);
}

export function toValidatedYahooTicker(
  symbol: string,
  market: Market,
): string | null {
  const clean = symbol.trim().normalize("NFKC").toUpperCase();
  if (
    !clean ||
    clean.length > 20 ||
    clean === "." ||
    clean === ".." ||
    clean.includes("..")
  ) {
    return null;
  }
  if (market === "FUND") return null;

  if (market === "JP") {
    if (/^[0-9][0-9A-Z]{3}$/.test(clean)) {
      return `${clean}.T`;
    }
    if (/^[0-9][0-9A-Z]{3}\.(T|S|F|N)$/.test(clean)) {
      return clean;
    }
    return null;
  }

  if (
    /^[A-Z0-9][A-Z0-9.-]{0,11}$/.test(clean) &&
    !clean.endsWith(".") &&
    !clean.endsWith("-") &&
    !clean.includes("..")
  ) {
    const normalized = clean.replace(/\./g, "-");
    if (/^[A-Z0-9][A-Z0-9-]{0,11}$/.test(normalized)) {
      return normalized;
    }
  }
  return null;
}

export type ParseJsonBodyResult =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; response: NextResponse };

class PayloadTooLargeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PayloadTooLargeError";
  }
}

async function readStreamBytesWithLimit(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
  errorMessage: string,
): Promise<Uint8Array> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new PayloadTooLargeError(errorMessage);
      }
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore release errors after cancellation
    }
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

export async function parseJsonObjectBody(
  request: NextRequest,
  maxBytes = 64 * 1024,
): Promise<ParseJsonBodyResult> {
  const contentLengthRaw = request.headers.get("content-length");
  if (contentLengthRaw !== null) {
    const contentLength = Number(contentLengthRaw);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      await request.body?.cancel().catch(() => {});
      return {
        ok: false,
        response: NextResponse.json(
          { error: "リクエストサイズが大きすぎます。" },
          { status: 413, headers: { "Cache-Control": "private, no-store" } },
        ),
      };
    }
  }

  if (!request.body) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "不正なリクエスト形式です。" },
        { status: 400, headers: { "Cache-Control": "private, no-store" } },
      ),
    };
  }

  let bytes: Uint8Array;
  try {
    if (typeof request.body.getReader === "function") {
      bytes = await readStreamBytesWithLimit(
        request.body,
        maxBytes,
        "リクエストサイズが大きすぎます。",
      );
    } else {
      const buffer = new Uint8Array(await request.arrayBuffer());
      if (buffer.byteLength > maxBytes) {
        throw new PayloadTooLargeError("リクエストサイズが大きすぎます。");
      }
      bytes = buffer;
    }
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "リクエストサイズが大きすぎます。" },
          { status: 413, headers: { "Cache-Control": "private, no-store" } },
        ),
      };
    }
    return {
      ok: false,
      response: NextResponse.json(
        { error: "不正なリクエスト形式です。" },
        { status: 400, headers: { "Cache-Control": "private, no-store" } },
      ),
    };
  }

  const rawText = new TextDecoder("utf-8").decode(bytes);

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "不正なリクエスト形式です。" },
        { status: 400, headers: { "Cache-Control": "private, no-store" } },
      ),
    };
  }

  if (!isPlainObject(parsed)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "不正なリクエスト形式です。" },
        { status: 400, headers: { "Cache-Control": "private, no-store" } },
      ),
    };
  }

  return { ok: true, body: parsed };
}

function getAllowedOrigins(request: NextRequest): Set<string> {
  const allowed = new Set<string>();
  let requestProto = "https:";
  try {
    const parsedUrl = new URL(request.url);
    allowed.add(parsedUrl.origin);
    if (parsedUrl.protocol === "http:" || parsedUrl.protocol === "https:") {
      requestProto = parsedUrl.protocol;
    }
  } catch {
    // Ignore malformed request URL
  }

  const forwardedProtoRaw = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  const forwardedProto =
    forwardedProtoRaw === "http" || forwardedProtoRaw === "https"
      ? `${forwardedProtoRaw}:`
      : null;

  const hostCandidates = [
    request.headers.get("host")?.trim() ?? "",
    request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ?? "",
  ].filter(Boolean);

  for (const host of hostCandidates) {
    try {
      allowed.add(new URL(`${requestProto}//${host}`).origin);
    } catch {
      // Ignore malformed host header
    }
    if (forwardedProto) {
      try {
        allowed.add(new URL(`${forwardedProto}//${host}`).origin);
      } catch {
        // Ignore malformed forwarded host header
      }
    }
  }

  return allowed;
}

function getClientIp(request: NextRequest): string {
  if (process.env.VERCEL === "1") {
    const vercelFwd = request.headers
      .get("x-vercel-forwarded-for")
      ?.split(",")[0]
      ?.trim();
    if (vercelFwd) return vercelFwd;

    const realIp = request.headers.get("x-real-ip")?.trim();
    if (realIp) return realIp;

    const forwardedFor = request.headers
      .get("x-forwarded-for")
      ?.split(",")[0]
      ?.trim();
    if (forwardedFor) return forwardedFor;

    return "direct";
  }

  if (
    process.env.TRUST_PROXY_HEADERS === "true" ||
    process.env.TRUST_PROXY_HEADERS === "1"
  ) {
    const realIp = request.headers.get("x-real-ip")?.trim();
    if (realIp) return realIp;

    const forwardedFor = request.headers
      .get("x-forwarded-for")
      ?.split(",")[0]
      ?.trim();
    if (forwardedFor) return forwardedFor;

    return "direct";
  }

  return "direct";
}

function pruneRateLimitStore(now: number, windowMs: number): void {
  const cutoff = now - windowMs;
  for (const [key, timestamps] of rateLimitStore.entries()) {
    const active = timestamps.filter((ts) => ts > cutoff);
    if (active.length === 0) {
      rateLimitStore.delete(key);
    } else if (active.length !== timestamps.length) {
      rateLimitStore.set(key, active);
    }
  }
  while (rateLimitStore.size > MAX_RATE_LIMIT_KEYS) {
    const oldestKey = rateLimitStore.keys().next().value;
    if (oldestKey === undefined) break;
    rateLimitStore.delete(oldestKey);
  }
}

export function resetRateLimiterForTests(): void {
  rateLimitStore.clear();
}

export function guardApiRequest(
  request: NextRequest,
  options: {
    routeKey: string;
    maxRequests: number;
    windowMs?: number;
    requireJsonContentType?: boolean;
  },
): NextResponse | null {
  const secFetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (secFetchSite === "cross-site") {
    return NextResponse.json(
      { error: "クロスサイトからのリクエストは許可されていません。" },
      { status: 403, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const originHeader = request.headers.get("origin")?.trim();
  if (originHeader) {
    let normalizedOrigin: string | null = null;
    try {
      const parsedOrigin = new URL(originHeader);
      if (parsedOrigin.origin !== "null") {
        normalizedOrigin = parsedOrigin.origin;
      }
    } catch {
      normalizedOrigin = null;
    }

    const allowedOrigins = getAllowedOrigins(request);
    if (!normalizedOrigin || !allowedOrigins.has(normalizedOrigin)) {
      return NextResponse.json(
        { error: "許可されていないオリジンからのリクエストです。" },
        { status: 403, headers: { "Cache-Control": "private, no-store" } },
      );
    }
  }

  if (options.requireJsonContentType) {
    const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
    if (!contentType.includes("application/json")) {
      return NextResponse.json(
        { error: "Content-Type は application/json を指定してください。" },
        { status: 415, headers: { "Cache-Control": "private, no-store" } },
      );
    }
  }

  const windowMs = options.windowMs ?? 60_000;
  const now = Date.now();
  const cutoff = now - windowMs;
  const bucketKey = `${options.routeKey}:${getClientIp(request)}`;

  const existing = rateLimitStore.get(bucketKey) ?? [];
  const recent = existing.filter((ts) => ts > cutoff);

  if (recent.length >= options.maxRequests) {
    rateLimitStore.delete(bucketKey);
    rateLimitStore.set(bucketKey, recent);
    const retryAfterSec = Math.max(
      1,
      Math.ceil((recent[0] + windowMs - now) / 1000),
    );
    return NextResponse.json(
      { error: "リクエストが多すぎます。しばらくしてから再度お試しください。" },
      {
        status: 429,
        headers: {
          "Retry-After": String(retryAfterSec),
          "Cache-Control": "private, no-store",
        },
      },
    );
  }

  recent.push(now);
  rateLimitStore.delete(bucketKey);
  rateLimitStore.set(bucketKey, recent);
  if (rateLimitStore.size > MAX_RATE_LIMIT_KEYS) {
    pruneRateLimitStore(now, windowMs);
  }

  return null;
}

function assertAllowedUpstreamUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "https:" || !ALLOWED_UPSTREAM_HOSTS.has(parsed.hostname)) {
    throw new Error("許可されていない上流URLです。");
  }
  return parsed;
}

export async function safeUpstreamFetch(
  url: string,
  options: {
    timeoutMs?: number;
    headers?: Record<string, string>;
    revalidate?: number;
    maxRedirects?: number;
  } = {},
): Promise<Response> {
  const timeoutMs = options.timeoutMs ?? 6000;
  const maxRedirects = options.maxRedirects ?? 2;
  let currentUrl = assertAllowedUpstreamUrl(url).toString();
  let redirects = 0;

  while (true) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = await fetch(currentUrl, {
        signal: controller.signal,
        headers: options.headers,
        redirect: "manual",
        ...(typeof options.revalidate === "number"
          ? { next: { revalidate: options.revalidate } }
          : {}),
      });
    } finally {
      clearTimeout(timer);
    }

    if (!REDIRECT_STATUSES.has(response.status)) {
      return response;
    }

    const location = response.headers.get("location");
    if (!location) {
      return response;
    }

    await response.body?.cancel().catch(() => {});

    if (redirects >= maxRedirects) {
      throw new Error("上流APIのリダイレクト回数が上限を超えました。");
    }

    const nextParsed = new URL(location, currentUrl);
    currentUrl = assertAllowedUpstreamUrl(nextParsed.toString()).toString();
    redirects += 1;
  }
}

export async function readResponseBytesWithLimit(
  res: Response,
  maxBytes: number,
): Promise<Uint8Array> {
  const contentLengthRaw = res.headers.get("content-length");
  if (contentLengthRaw !== null) {
    const contentLength = Number(contentLengthRaw);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      await res.body?.cancel().catch(() => {});
      throw new Error("レスポンスサイズが上限を超えています。");
    }
  }

  if (res.body && typeof res.body.getReader === "function") {
    return readStreamBytesWithLimit(
      res.body,
      maxBytes,
      "レスポンスサイズが上限を超えています。",
    );
  }

  const buffer = new Uint8Array(await res.arrayBuffer());
  if (buffer.byteLength > maxBytes) {
    throw new Error("レスポンスサイズが上限を超えています。");
  }
  return buffer;
}

export async function readResponseTextWithLimit(
  res: Response,
  maxBytes: number,
): Promise<string> {
  const bytes = await readResponseBytesWithLimit(res, maxBytes);
  return new TextDecoder("utf-8").decode(bytes);
}

export async function readResponseJsonWithLimit<T>(
  res: Response,
  maxBytes = 1024 * 1024,
): Promise<T> {
  const text = await readResponseTextWithLimit(res, maxBytes);
  return JSON.parse(text) as T;
}
