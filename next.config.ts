import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { NextConfig } from "next";
import {
  normalizeShortSha,
  normalizeVersion,
  resolveDeployEnv,
} from "./src/lib/app-version";
import { buildSecurityHeaders } from "./src/lib/security-headers";

function readPackageVersion(): string {
  try {
    const raw = readFileSync(join(process.cwd(), "package.json"), "utf8");
    const parsed = JSON.parse(raw) as { version?: unknown };
    return typeof parsed.version === "string"
      ? normalizeVersion(parsed.version)
      : "0.0.0";
  } catch {
    return "0.0.0";
  }
}

function resolveBuildCommitSha(): string {
  const fromEnv = normalizeShortSha(
    process.env.VERCEL_GIT_COMMIT_SHA || process.env.GITHUB_SHA
  );
  if (fromEnv) return fromEnv;

  try {
    const fromGit = execSync("git rev-parse --short=7 HEAD", {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return normalizeShortSha(fromGit);
  } catch {
    return "";
  }
}

const { deployEnv } = resolveDeployEnv(
  process.env.VERCEL_ENV,
  process.env.NODE_ENV
);
const buildTimeIso = new Date().toISOString();

const nextConfig: NextConfig = {
  /* config options here */
  poweredByHeader: false,
  cacheComponents: true,
  partialPrefetching: true,
  env: {
    NEXT_PUBLIC_APP_VERSION: readPackageVersion(),
    NEXT_PUBLIC_GIT_COMMIT_SHA: resolveBuildCommitSha(),
    NEXT_PUBLIC_DEPLOY_ENV: deployEnv,
    NEXT_PUBLIC_BUILD_TIME: buildTimeIso,
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: buildSecurityHeaders({
          isProd: process.env.NODE_ENV === "production",
        }),
      },
    ];
  },
};

export default nextConfig;
