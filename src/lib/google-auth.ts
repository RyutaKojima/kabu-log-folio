export const GIS_SCRIPT_SRC = "https://accounts.google.com/gsi/client";
export const GOOGLE_DRIVE_APPDATA_SCOPE =
  "https://www.googleapis.com/auth/drive.appdata";

const TOKEN_EXPIRY_MARGIN_MS = 60_000;

export type DriveSyncErrorCode =
  | "NOT_CONFIGURED"
  | "OFFLINE"
  | "AUTH_REQUIRED"
  | "AUTH_CANCELLED"
  | "TOKEN_EXPIRED"
  | "QUOTA_EXCEEDED"
  | "FILE_NOT_FOUND"
  | "NETWORK_ERROR"
  | "API_ERROR"
  | "SCRIPT_LOAD_ERROR";

export class DriveSyncError extends Error {
  readonly code: DriveSyncErrorCode;
  readonly status?: number;

  constructor(code: DriveSyncErrorCode, message: string, status?: number) {
    super(message);
    this.name = "DriveSyncError";
    this.code = code;
    this.status = status;
  }
}

export interface RequestTokenOptions {
  prompt?: "" | "consent" | "select_account";
  forceRefresh?: boolean;
}

export interface DriveAuthAdapter {
  isConfigured: () => boolean;
  getClientId: () => string;
  requestAccessToken: (options?: RequestTokenOptions) => Promise<string>;
  clearAccessToken: () => void;
  revokeAccessToken: () => Promise<void>;
}

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number | string;
  error?: string;
  error_description?: string;
}

interface GisErrorResponse {
  type?: string;
  message?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

interface GisOAuth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    callback: (response: GisTokenResponse) => void;
    error_callback?: (error: GisErrorResponse) => void;
  }) => GisTokenClient;
  revoke: (token: string, done?: () => void) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: GisOAuth2;
      };
    };
  }
}

let gisLoadPromise: Promise<void> | null = null;
let cachedAccessToken: string | null = null;
let cachedTokenExpiresAt = 0;

export function getGoogleClientId(): string {
  return process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID?.trim() ?? "";
}

export function isGoogleClientIdConfigured(): boolean {
  return getGoogleClientId().length > 0;
}

export function loadGisScript(): Promise<void> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.reject(
      new DriveSyncError(
        "SCRIPT_LOAD_ERROR",
        "ブラウザ環境外では Google 認証スクリプトを読み込めません。",
      ),
    );
  }

  if (window.google?.accounts?.oauth2) {
    return Promise.resolve();
  }

  if (gisLoadPromise) {
    return gisLoadPromise;
  }

  gisLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GIS_SCRIPT_SRC}"]`,
    );

    const handleLoad = () => {
      if (window.google?.accounts?.oauth2) {
        resolve();
      } else {
        gisLoadPromise = null;
        reject(
          new DriveSyncError(
            "SCRIPT_LOAD_ERROR",
            "Google 認証ライブラリの初期化に失敗しました。",
          ),
        );
      }
    };

    const handleError = () => {
      gisLoadPromise = null;
      if (existing && !window.google?.accounts?.oauth2) {
        existing.remove();
      }
      reject(
        new DriveSyncError(
          "SCRIPT_LOAD_ERROR",
          "Google 認証スクリプトの読み込みに失敗しました。ネットワーク接続や広告ブロッカーを確認してください。",
        ),
      );
    };

    if (existing) {
      existing.addEventListener("load", handleLoad, { once: true });
      existing.addEventListener("error", handleError, { once: true });
      return;
    }

    const script = document.createElement("script");
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.addEventListener("load", handleLoad, { once: true });
    script.addEventListener("error", handleError, { once: true });
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

function getValidCachedToken(): string | null {
  if (!cachedAccessToken) return null;
  if (Date.now() + TOKEN_EXPIRY_MARGIN_MS >= cachedTokenExpiresAt) {
    return null;
  }
  return cachedAccessToken;
}

export function clearAccessToken(): void {
  cachedAccessToken = null;
  cachedTokenExpiresAt = 0;
}

export async function requestAccessToken(
  options?: RequestTokenOptions,
): Promise<string> {
  const clientId = getGoogleClientId();
  if (!clientId) {
    throw new DriveSyncError(
      "NOT_CONFIGURED",
      "NEXT_PUBLIC_GOOGLE_CLIENT_ID が設定されていません。",
    );
  }

  if (!options?.forceRefresh) {
    const cached = getValidCachedToken();
    if (cached) return cached;
  }

  await loadGisScript();

  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    throw new DriveSyncError(
      "SCRIPT_LOAD_ERROR",
      "Google 認証ライブラリを利用できません。",
    );
  }

  return new Promise<string>((resolve, reject) => {
    let settled = false;
    const finishResolve = (token: string) => {
      if (settled) return;
      settled = true;
      resolve(token);
    };
    const finishReject = (err: DriveSyncError) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    try {
      const client = oauth2.initTokenClient({
        client_id: clientId,
        scope: GOOGLE_DRIVE_APPDATA_SCOPE,
        callback: (response) => {
          if (response.error) {
            if (response.error === "access_denied") {
              finishReject(
                new DriveSyncError(
                  "AUTH_CANCELLED",
                  "Google アカウントへのアクセス許可がキャンセルされました。",
                ),
              );
              return;
            }
            if (
              response.error === "interaction_required" ||
              response.error === "login_required" ||
              response.error === "consent_required"
            ) {
              finishReject(
                new DriveSyncError(
                  "AUTH_REQUIRED",
                  "Google ドライブ同期を続けるには再認証が必要です。",
                ),
              );
              return;
            }
            finishReject(
              new DriveSyncError(
                "AUTH_REQUIRED",
                response.error_description ||
                  `Google 認証エラーが発生しました (${response.error})。`,
              ),
            );
            return;
          }

          if (!response.access_token) {
            finishReject(
              new DriveSyncError(
                "AUTH_REQUIRED",
                "アクセストークンを取得できませんでした。",
              ),
            );
            return;
          }

          const expiresInSec = Number(response.expires_in ?? 3600);
          const ttlMs =
            Number.isFinite(expiresInSec) && expiresInSec > 0
              ? expiresInSec * 1000
              : 3600 * 1000;
          cachedAccessToken = response.access_token;
          cachedTokenExpiresAt = Date.now() + ttlMs;
          finishResolve(response.access_token);
        },
        error_callback: (error) => {
          const errType = error?.type ?? "";
          if (errType === "popup_closed") {
            finishReject(
              new DriveSyncError(
                "AUTH_CANCELLED",
                "Google 認証ウィンドウが閉じられました。",
              ),
            );
            return;
          }
          if (errType === "popup_failed_to_open") {
            finishReject(
              new DriveSyncError(
                "AUTH_REQUIRED",
                "ポップアップがブロックされました。ブラウザのポップアップ許可を確認して再試行してください。",
              ),
            );
            return;
          }
          finishReject(
            new DriveSyncError(
              "AUTH_REQUIRED",
              error?.message || "Google 認証を開始できませんでした。",
            ),
          );
        },
      });

      client.requestAccessToken({ prompt: options?.prompt ?? "" });
    } catch (error) {
      finishReject(
        new DriveSyncError(
          "AUTH_REQUIRED",
          error instanceof Error
            ? error.message
            : "Google 認証の初期化に失敗しました。",
        ),
      );
    }
  });
}

export async function revokeAccessToken(): Promise<void> {
  const token = cachedAccessToken;
  clearAccessToken();

  if (!token) return;
  if (typeof window === "undefined") return;
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2?.revoke) return;

  await new Promise<void>((resolve) => {
    try {
      oauth2.revoke(token, () => resolve());
    } catch {
      resolve();
    }
  });
}

export const googleAuthAdapter: DriveAuthAdapter = {
  isConfigured: isGoogleClientIdConfigured,
  getClientId: getGoogleClientId,
  requestAccessToken,
  clearAccessToken,
  revokeAccessToken,
};
