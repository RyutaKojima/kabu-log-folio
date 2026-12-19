import { DriveSyncError } from "./google-auth";
import type { PortfolioBackupPayload } from "./types";

export const DRIVE_SYNC_FILENAME = "kabu-log-folio-data.json";
export const DRIVE_FILES_ENDPOINT = "https://www.googleapis.com/drive/v3/files";
export const DRIVE_UPLOAD_ENDPOINT =
  "https://www.googleapis.com/upload/drive/v3/files";

export interface DriveSyncFileMetadata {
  id: string;
  name: string;
  modifiedTime?: string;
}

export interface DriveSyncDocument {
  schemaVersion: number;
  updatedAt: number;
  app: "kabu-log-folio";
  payload: PortfolioBackupPayload;
}

export interface DriveClientAdapter {
  findSyncFile: (accessToken: string) => Promise<DriveSyncFileMetadata | null>;
  downloadSyncFile: (
    accessToken: string,
    fileId: string,
  ) => Promise<DriveSyncDocument>;
  createSyncFile: (
    accessToken: string,
    doc: DriveSyncDocument,
  ) => Promise<DriveSyncFileMetadata>;
  updateSyncFile: (
    accessToken: string,
    fileId: string,
    doc: DriveSyncDocument,
  ) => Promise<DriveSyncFileMetadata>;
}

interface GoogleApiErrorBody {
  error?: {
    code?: number;
    message?: string;
    errors?: Array<{ reason?: string; message?: string }>;
  };
}

function isQuotaErrorBody(body: GoogleApiErrorBody | null): boolean {
  const reasons = body?.error?.errors?.map((e) => e.reason ?? "") ?? [];
  if (
    reasons.some(
      (r) =>
        r === "storageQuotaExceeded" ||
        r === "quotaExceeded" ||
        r === "userRateLimitExceeded",
    )
  ) {
    return true;
  }
  const msg = body?.error?.message?.toLowerCase() ?? "";
  return msg.includes("quota");
}

async function mapHttpError(response: Response): Promise<DriveSyncError> {
  let body: GoogleApiErrorBody | null = null;
  try {
    body = (await response.json()) as GoogleApiErrorBody;
  } catch {
    body = null;
  }

  const serverMessage = body?.error?.message;
  if (response.status === 401) {
    return new DriveSyncError(
      "TOKEN_EXPIRED",
      "アクセストークンの有効期限が切れました。再認証してください。",
      401,
    );
  }
  if (response.status === 403 && isQuotaErrorBody(body)) {
    return new DriveSyncError(
      "QUOTA_EXCEEDED",
      "Googleドライブの容量上限に達しているか、APIリクエスト上限に達しました。",
      403,
    );
  }
  if (response.status === 404) {
    return new DriveSyncError(
      "FILE_NOT_FOUND",
      "Googleドライブ上の同期ファイルが見つかりませんでした。",
      404,
    );
  }
  return new DriveSyncError(
    "API_ERROR",
    serverMessage
      ? `GoogleドライブAPIエラー (${response.status}): ${serverMessage}`
      : `GoogleドライブAPIエラーが発生しました (HTTP ${response.status})。`,
    response.status,
  );
}

async function executeFetch(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
): Promise<Response> {
  try {
    return await fetchFn(url, init);
  } catch (error) {
    if (error instanceof DriveSyncError) {
      throw error;
    }
    throw new DriveSyncError(
      "NETWORK_ERROR",
      "Googleドライブとの通信に失敗しました。ネットワーク接続を確認してください。",
    );
  }
}

export function parseDriveSyncDocument(raw: unknown): DriveSyncDocument {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new DriveSyncError(
      "API_ERROR",
      "Googleドライブの同期データ形式が不正です。",
    );
  }

  const candidate = raw as Partial<DriveSyncDocument>;
  if (candidate.app !== "kabu-log-folio") {
    throw new DriveSyncError(
      "API_ERROR",
      "Googleドライブ上の同期ファイルは Kabu Log Folio 形式ではありません。",
    );
  }
  if (
    typeof candidate.schemaVersion !== "number" ||
    !Number.isFinite(candidate.schemaVersion) ||
    candidate.schemaVersion < 1
  ) {
    throw new DriveSyncError(
      "API_ERROR",
      "同期データの schemaVersion が不正です。",
    );
  }
  if (
    typeof candidate.updatedAt !== "number" ||
    !Number.isFinite(candidate.updatedAt) ||
    candidate.updatedAt < 0
  ) {
    throw new DriveSyncError(
      "API_ERROR",
      "同期データの updatedAt が不正です。",
    );
  }
  if (
    !candidate.payload ||
    typeof candidate.payload !== "object" ||
    candidate.payload.app !== "kabu-log-folio" ||
    !candidate.payload.data ||
    typeof candidate.payload.data !== "object"
  ) {
    throw new DriveSyncError(
      "API_ERROR",
      "同期データの payload が不正です。",
    );
  }

  return {
    schemaVersion: Math.floor(candidate.schemaVersion),
    updatedAt: Math.floor(candidate.updatedAt),
    app: "kabu-log-folio",
    payload: candidate.payload,
  };
}

export async function findSyncFile(
  accessToken: string,
  fetchFn: typeof fetch = fetch,
): Promise<DriveSyncFileMetadata | null> {
  const params = new URLSearchParams({
    spaces: "appDataFolder",
    q: `name='${DRIVE_SYNC_FILENAME}' and trashed=false`,
    fields: "files(id,name,modifiedTime)",
    orderBy: "modifiedTime desc",
    pageSize: "1",
  });

  const response = await executeFetch(
    fetchFn,
    `${DRIVE_FILES_ENDPOINT}?${params.toString()}`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );

  if (!response.ok) {
    throw await mapHttpError(response);
  }

  const data = (await response.json()) as {
    files?: Array<{ id?: string; name?: string; modifiedTime?: string }>;
  };
  const first = data.files?.[0];
  if (!first?.id) return null;
  return {
    id: first.id,
    name: first.name ?? DRIVE_SYNC_FILENAME,
    modifiedTime: first.modifiedTime,
  };
}

export async function downloadSyncFile(
  accessToken: string,
  fileId: string,
  fetchFn: typeof fetch = fetch,
): Promise<DriveSyncDocument> {
  const url = `${DRIVE_FILES_ENDPOINT}/${encodeURIComponent(fileId)}?alt=media`;
  const response = await executeFetch(fetchFn, url, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!response.ok) {
    throw await mapHttpError(response);
  }

  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    throw new DriveSyncError(
      "API_ERROR",
      "Googleドライブ上の同期JSONを解析できませんでした。",
    );
  }

  return parseDriveSyncDocument(parsed);
}

export async function createSyncFile(
  accessToken: string,
  doc: DriveSyncDocument,
  fetchFn: typeof fetch = fetch,
): Promise<DriveSyncFileMetadata> {
  const boundary = "kabu-log-folio-boundary-v1";
  const metadata = JSON.stringify({
    name: DRIVE_SYNC_FILENAME,
    parents: ["appDataFolder"],
    mimeType: "application/json",
  });
  const media = JSON.stringify(doc);
  const body = [
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    metadata,
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    media,
    `--${boundary}--`,
    "",
  ].join("\r\n");

  const url = `${DRIVE_UPLOAD_ENDPOINT}?uploadType=multipart&fields=id,name,modifiedTime`;
  const response = await executeFetch(fetchFn, url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": `multipart/related; boundary=${boundary}`,
    },
    body,
  });

  if (!response.ok) {
    throw await mapHttpError(response);
  }

  const data = (await response.json()) as {
    id?: string;
    name?: string;
    modifiedTime?: string;
  };
  if (!data.id) {
    throw new DriveSyncError(
      "API_ERROR",
      "同期ファイルの作成結果にファイルIDが含まれていませんでした。",
    );
  }
  return {
    id: data.id,
    name: data.name ?? DRIVE_SYNC_FILENAME,
    modifiedTime: data.modifiedTime,
  };
}

export async function updateSyncFile(
  accessToken: string,
  fileId: string,
  doc: DriveSyncDocument,
  fetchFn: typeof fetch = fetch,
): Promise<DriveSyncFileMetadata> {
  const url = `${DRIVE_UPLOAD_ENDPOINT}/${encodeURIComponent(fileId)}?uploadType=media&fields=id,name,modifiedTime`;
  const response = await executeFetch(fetchFn, url, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json; charset=UTF-8",
    },
    body: JSON.stringify(doc),
  });

  if (!response.ok) {
    throw await mapHttpError(response);
  }

  const data = (await response.json()) as {
    id?: string;
    name?: string;
    modifiedTime?: string;
  };
  return {
    id: data.id ?? fileId,
    name: data.name ?? DRIVE_SYNC_FILENAME,
    modifiedTime: data.modifiedTime,
  };
}

export const googleDriveClientAdapter: DriveClientAdapter = {
  findSyncFile,
  downloadSyncFile,
  createSyncFile,
  updateSyncFile,
};
