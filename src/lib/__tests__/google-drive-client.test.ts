import { describe, expect, it, vi } from "vitest";
import { DriveSyncError } from "@/lib/google-auth";
import {
  DRIVE_SYNC_FILENAME,
  createSyncFile,
  downloadSyncFile,
  findSyncFile,
  parseDriveSyncDocument,
  updateSyncFile,
  type DriveSyncDocument,
} from "@/lib/google-drive-client";

function createSampleDoc(updatedAt = 1_700_000_000_000): DriveSyncDocument {
  return {
    schemaVersion: 1,
    updatedAt,
    app: "kabu-log-folio",
    payload: {
      version: 1,
      app: "kabu-log-folio",
      exportedAt: "2026-04-01T00:00:00.000Z",
      data: {
        holdings: [],
        trades: [],
        dividends: [],
        dividendForecasts: {},
        symbolNotes: {},
        importHistory: [],
        usdJpyRate: 150,
        dataMode: "real",
      },
    },
  };
}

describe("google-drive-client", () => {
  it("validates sync documents and rejects invalid shapes", () => {
    const valid = createSampleDoc(123456);
    expect(parseDriveSyncDocument(valid)).toEqual(valid);

    expect(() => parseDriveSyncDocument(null)).toThrow(DriveSyncError);
    expect(() => parseDriveSyncDocument({ ...valid, app: "other" })).toThrow(
      DriveSyncError,
    );
    expect(() =>
      parseDriveSyncDocument({ ...valid, schemaVersion: 0 }),
    ).toThrow(DriveSyncError);
    expect(() =>
      parseDriveSyncDocument({ ...valid, updatedAt: -1 }),
    ).toThrow(DriveSyncError);
    expect(() =>
      parseDriveSyncDocument({ ...valid, payload: { bad: true } }),
    ).toThrow(DriveSyncError);
    expect(() =>
      parseDriveSyncDocument({
        ...valid,
        payload: {
          ...valid.payload,
          data: {
            ...valid.payload.data,
            holdings: [{ id: "bad-holding" }],
          },
        },
      }),
    ).toThrow(DriveSyncError);
  });

  it("queries appDataFolder in findSyncFile and handles empty results", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ files: [] }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            files: [
              {
                id: "drive-file-1",
                name: DRIVE_SYNC_FILENAME,
                modifiedTime: "2026-04-01T00:00:00.000Z",
              },
            ],
          }),
          { status: 200 },
        ),
      );

    expect(await findSyncFile("token", fetchMock)).toBeNull();
    const found = await findSyncFile("token", fetchMock);
    expect(found).toEqual({
      id: "drive-file-1",
      name: DRIVE_SYNC_FILENAME,
      modifiedTime: "2026-04-01T00:00:00.000Z",
    });

    const requestedUrl = String(fetchMock.mock.calls[0]?.[0]);
    expect(requestedUrl).toContain("spaces=appDataFolder");
    expect(requestedUrl).toContain(encodeURIComponent(DRIVE_SYNC_FILENAME));
  });

  it("downloads, creates (multipart), and updates (media) sync files", async () => {
    const doc = createSampleDoc(999);
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify(doc), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: "new-id", name: DRIVE_SYNC_FILENAME }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: "new-id", name: DRIVE_SYNC_FILENAME }),
          { status: 200 },
        ),
      );

    const downloaded = await downloadSyncFile("tok", "f1", fetchMock);
    expect(downloaded).toEqual(doc);

    const created = await createSyncFile("tok", doc, fetchMock);
    expect(created.id).toBe("new-id");
    const createInit = fetchMock.mock.calls[1]?.[1];
    expect(createInit?.method).toBe("POST");
    expect(String(createInit?.body)).toContain('"parents":["appDataFolder"]');

    const updated = await updateSyncFile("tok", "new-id", doc, fetchMock);
    expect(updated.id).toBe("new-id");
    const updateUrl = String(fetchMock.mock.calls[2]?.[0]);
    expect(updateUrl).toContain("uploadType=media");
    expect(fetchMock.mock.calls[2]?.[1]?.method).toBe("PATCH");
  });

  it("maps HTTP and network errors to typed DriveSyncError codes", async () => {
    const unauthorized = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({}), { status: 401 }));
    await expect(findSyncFile("tok", unauthorized)).rejects.toMatchObject({
      code: "TOKEN_EXPIRED",
      status: 401,
    });

    const quota = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            message: "The user's Drive storage quota has been exceeded.",
            errors: [{ reason: "storageQuotaExceeded" }],
          },
        }),
        { status: 403 },
      ),
    );
    await expect(
      createSyncFile("tok", createSampleDoc(), quota),
    ).rejects.toMatchObject({
      code: "QUOTA_EXCEEDED",
      status: 403,
    });

    const notFound = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({}), { status: 404 }));
    await expect(
      downloadSyncFile("tok", "missing", notFound),
    ).rejects.toMatchObject({
      code: "FILE_NOT_FOUND",
      status: 404,
    });

    const network = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(findSyncFile("tok", network)).rejects.toMatchObject({
      code: "NETWORK_ERROR",
    });

    const serverErr = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({ error: { message: "Backend error" } }),
        { status: 500 },
      ),
    );
    await expect(findSyncFile("tok", serverErr)).rejects.toMatchObject({
      code: "API_ERROR",
      status: 500,
    });
  });
});
