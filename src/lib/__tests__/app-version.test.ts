import { describe, expect, it } from "vitest";
import {
  formatBuildTimeJst,
  getAppVersionInfo,
  normalizeShortSha,
  normalizeVersion,
  resolveDeployEnv,
} from "../app-version";

describe("normalizeVersion", () => {
  it("normalizes semver strings and strips leading v/V", () => {
    expect(normalizeVersion("0.1.0")).toBe("0.1.0");
    expect(normalizeVersion("v1.2.3")).toBe("1.2.3");
    expect(normalizeVersion("  V2.0.1-beta.1  ")).toBe("2.0.1-beta.1");
  });

  it("falls back to 0.0.0 when empty or undefined", () => {
    expect(normalizeVersion("")).toBe("0.0.0");
    expect(normalizeVersion("   ")).toBe("0.0.0");
    expect(normalizeVersion("v")).toBe("0.0.0");
    expect(normalizeVersion(undefined)).toBe("0.0.0");
  });
});

describe("normalizeShortSha", () => {
  it("normalizes 7 to 40 hex character SHAs to 7-char lowercase", () => {
    expect(
      normalizeShortSha("9A811A8F0123456789ABCDEF0123456789ABCDEF")
    ).toBe("9a811a8");
    expect(normalizeShortSha("abcdef1")).toBe("abcdef1");
    expect(normalizeShortSha("  ABCDEF1234  ")).toBe("abcdef1");
  });

  it("returns empty string for invalid, too short, or empty values", () => {
    expect(normalizeShortSha("")).toBe("");
    expect(normalizeShortSha("abc123")).toBe("");
    expect(normalizeShortSha("not-a-sha")).toBe("");
    expect(normalizeShortSha(undefined)).toBe("");
    expect(normalizeShortSha("a".repeat(41))).toBe("");
  });
});

describe("resolveDeployEnv", () => {
  it("resolves explicit Vercel/deploy environment values case-insensitively", () => {
    expect(resolveDeployEnv("production", "development")).toEqual({
      deployEnv: "production",
      deployEnvLabel: "本番",
    });
    expect(resolveDeployEnv("PREVIEW", "production")).toEqual({
      deployEnv: "preview",
      deployEnvLabel: "プレビュー",
    });
    expect(resolveDeployEnv("  Development ", "production")).toEqual({
      deployEnv: "development",
      deployEnvLabel: "開発",
    });
  });

  it("falls back to NODE_ENV when deploy env is unset or unrecognized", () => {
    expect(resolveDeployEnv(undefined, "production")).toEqual({
      deployEnv: "production",
      deployEnvLabel: "本番",
    });
    expect(resolveDeployEnv("", "test")).toEqual({
      deployEnv: "development",
      deployEnvLabel: "開発",
    });
    expect(resolveDeployEnv("staging", undefined)).toEqual({
      deployEnv: "development",
      deployEnvLabel: "開発",
    });
  });
});

describe("formatBuildTimeJst", () => {
  it("formats UTC ISO timestamps in fixed JST using 00-23 hour cycle", () => {
    expect(formatBuildTimeJst("2027-01-01T15:30:00.000Z")).toBe(
      "2027/01/02 00:30 JST"
    );
    expect(formatBuildTimeJst("2026-12-31T01:05:00Z")).toBe(
      "2026/12/31 10:05 JST"
    );
  });

  it("returns empty string for empty or invalid timestamps", () => {
    expect(formatBuildTimeJst("")).toBe("");
    expect(formatBuildTimeJst("   ")).toBe("");
    expect(formatBuildTimeJst("invalid-date")).toBe("");
    expect(formatBuildTimeJst(undefined)).toBe("");
  });
});

describe("getAppVersionInfo", () => {
  it("builds full metadata when all build env values are provided", () => {
    expect(
      getAppVersionInfo({
        NEXT_PUBLIC_APP_VERSION: "0.1.0",
        NEXT_PUBLIC_GIT_COMMIT_SHA: "9A811A81234567890",
        NEXT_PUBLIC_DEPLOY_ENV: "preview",
        NEXT_PUBLIC_BUILD_TIME: "2027-01-01T15:30:00.000Z",
      })
    ).toEqual({
      version: "0.1.0",
      versionLabel: "v0.1.0",
      commitSha: "9a811a8",
      deployEnv: "preview",
      deployEnvLabel: "プレビュー",
      buildTimeIso: "2027-01-01T15:30:00.000Z",
      buildTimeLabel: "2027/01/02 00:30 JST",
      displayLabel: "v0.1.0 (9a811a8)",
    });
  });

  it("handles missing commit SHA and build time gracefully", () => {
    expect(
      getAppVersionInfo({
        NEXT_PUBLIC_APP_VERSION: "v0.1.0",
        NEXT_PUBLIC_DEPLOY_ENV: "production",
      })
    ).toEqual({
      version: "0.1.0",
      versionLabel: "v0.1.0",
      commitSha: "",
      deployEnv: "production",
      deployEnvLabel: "本番",
      buildTimeIso: "",
      buildTimeLabel: "",
      displayLabel: "v0.1.0",
    });
  });

  it("returns safe defaults for an empty env object", () => {
    expect(getAppVersionInfo({})).toEqual({
      version: "0.0.0",
      versionLabel: "v0.0.0",
      commitSha: "",
      deployEnv: "development",
      deployEnvLabel: "開発",
      buildTimeIso: "",
      buildTimeLabel: "",
      displayLabel: "v0.0.0",
    });
  });
});
