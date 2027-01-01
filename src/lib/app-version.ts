export type DeployEnv = "production" | "preview" | "development";

export interface AppVersionEnv {
  NEXT_PUBLIC_APP_VERSION?: string;
  NEXT_PUBLIC_GIT_COMMIT_SHA?: string;
  NEXT_PUBLIC_DEPLOY_ENV?: string;
  NEXT_PUBLIC_BUILD_TIME?: string;
}

export interface AppVersionInfo {
  version: string;
  versionLabel: string;
  commitSha: string;
  deployEnv: DeployEnv;
  deployEnvLabel: string;
  buildTimeIso: string;
  buildTimeLabel: string;
  displayLabel: string;
}

const COMMIT_SHA_RE = /^[0-9a-f]{7,40}$/i;

const DEPLOY_ENV_LABELS: Record<DeployEnv, string> = {
  production: "本番",
  preview: "プレビュー",
  development: "開発",
};

const JST_FORMATTER = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/**
 * Normalize a semver string by trimming whitespace and stripping a leading "v".
 */
export function normalizeVersion(raw?: string): string {
  const trimmed = raw?.trim().replace(/^v/i, "") ?? "";
  return trimmed || "0.0.0";
}

/**
 * Normalize a git commit SHA to its lowercase 7-character short form.
 */
export function normalizeShortSha(raw?: string): string {
  const trimmed = raw?.trim() ?? "";
  if (!COMMIT_SHA_RE.test(trimmed)) return "";
  return trimmed.slice(0, 7).toLowerCase();
}

/**
 * Resolve deployment environment and Japanese display label from Vercel/Node env vars.
 */
export function resolveDeployEnv(
  rawDeployEnv?: string,
  rawNodeEnv?: string
): { deployEnv: DeployEnv; deployEnvLabel: string } {
  const normalizedDeploy = rawDeployEnv?.trim().toLowerCase();
  if (
    normalizedDeploy === "production" ||
    normalizedDeploy === "preview" ||
    normalizedDeploy === "development"
  ) {
    return {
      deployEnv: normalizedDeploy,
      deployEnvLabel: DEPLOY_ENV_LABELS[normalizedDeploy],
    };
  }

  const normalizedNode = rawNodeEnv?.trim().toLowerCase();
  const deployEnv: DeployEnv =
    normalizedNode === "production" ? "production" : "development";
  return {
    deployEnv,
    deployEnvLabel: DEPLOY_ENV_LABELS[deployEnv],
  };
}

/**
 * Format an ISO build timestamp in fixed JST so SSR and client hydration always match.
 */
export function formatBuildTimeJst(iso?: string): string {
  const trimmed = iso?.trim() ?? "";
  if (!trimmed) return "";
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) return "";

  const parts = JST_FORMATTER.formatToParts(new Date(ms));
  const lookup = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";

  const year = lookup("year");
  const month = lookup("month");
  const day = lookup("day");
  const hour = lookup("hour");
  const minute = lookup("minute");
  if (!year || !month || !day || !hour || !minute) return "";

  return `${year}/${month}/${day} ${hour}:${minute} JST`;
}

/**
 * Read NEXT_PUBLIC_* build metadata via static property accesses so Turbopack inlines them.
 */
export function readBuildEnv(): AppVersionEnv {
  return {
    NEXT_PUBLIC_APP_VERSION: process.env.NEXT_PUBLIC_APP_VERSION,
    NEXT_PUBLIC_GIT_COMMIT_SHA: process.env.NEXT_PUBLIC_GIT_COMMIT_SHA,
    NEXT_PUBLIC_DEPLOY_ENV: process.env.NEXT_PUBLIC_DEPLOY_ENV,
    NEXT_PUBLIC_BUILD_TIME: process.env.NEXT_PUBLIC_BUILD_TIME,
  };
}

/**
 * Build normalized application version and deployment metadata for display in settings UI.
 */
export function getAppVersionInfo(env?: AppVersionEnv): AppVersionInfo {
  const source = env ?? readBuildEnv();
  const version = normalizeVersion(source.NEXT_PUBLIC_APP_VERSION);
  const versionLabel = `v${version}`;
  const commitSha = normalizeShortSha(source.NEXT_PUBLIC_GIT_COMMIT_SHA);
  const { deployEnv, deployEnvLabel } = resolveDeployEnv(
    source.NEXT_PUBLIC_DEPLOY_ENV,
    env ? undefined : process.env.NODE_ENV
  );
  const buildTimeIso = source.NEXT_PUBLIC_BUILD_TIME?.trim() ?? "";
  const buildTimeLabel = formatBuildTimeJst(buildTimeIso);
  const displayLabel = commitSha
    ? `${versionLabel} (${commitSha})`
    : versionLabel;

  return {
    version,
    versionLabel,
    commitSha,
    deployEnv,
    deployEnvLabel,
    buildTimeIso,
    buildTimeLabel,
    displayLabel,
  };
}
