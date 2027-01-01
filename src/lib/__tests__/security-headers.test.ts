import { describe, expect, it } from "vitest";
import {
  buildContentSecurityPolicy,
  buildSecurityHeaders,
} from "@/lib/security-headers";

describe("security-headers", () => {
  it("builds production CSP without unsafe-eval and with required Google/frame directives", () => {
    const csp = buildContentSecurityPolicy({ isProd: true });
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/client");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain("connect-src 'self' https://www.googleapis.com https://accounts.google.com https://oauth2.googleapis.com");
    expect(csp).toContain("frame-src https://accounts.google.com");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain("upgrade-insecure-requests");
  });

  it("includes unsafe-eval only in non-production CSP and omits HSTS/upgrade-insecure-requests", () => {
    const csp = buildContentSecurityPolicy({ isProd: false });
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).not.toContain("upgrade-insecure-requests");

    const devHeaders = buildSecurityHeaders({ isProd: false });
    expect(devHeaders.some((h) => h.key === "Strict-Transport-Security")).toBe(
      false,
    );
  });

  it("emits HSTS, Permissions-Policy, and GIS-compatible COOP in production", () => {
    const headers = buildSecurityHeaders({ isProd: true });
    const byKey = new Map(headers.map((h) => [h.key, h.value]));

    expect(byKey.get("Strict-Transport-Security")).toBe(
      "max-age=63072000; includeSubDomains",
    );
    expect(byKey.get("Cross-Origin-Opener-Policy")).toBe(
      "same-origin-allow-popups",
    );
    expect(byKey.get("X-Content-Type-Options")).toBe("nosniff");
    expect(byKey.get("X-Frame-Options")).toBe("DENY");
    expect(byKey.get("Referrer-Policy")).toBe(
      "strict-origin-when-cross-origin",
    );
    expect(byKey.get("Permissions-Policy")).toContain("camera=()");
    expect(byKey.get("Content-Security-Policy")).toBeDefined();
  });
});
