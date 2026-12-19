export type BackupReminderReason =
  | "unsaved_changes"
  | "never_backed_up"
  | "stale_backup";

export interface BackupReminderState {
  show: boolean;
  reason: BackupReminderReason | null;
  daysSinceBackup: number | null;
  unsavedChangeCount: number;
  unsavedChangeSummary: string | null;
}

const DISMISS_WINDOW_MS = 7 * 86_400_000;
const STALE_BACKUP_DAYS = 14;

function parseIsoMs(iso: string | null): number | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime();
  return Number.isFinite(ms) ? ms : null;
}

export function evaluateBackupReminder(params: {
  clientNowMs: number;
  hasRealData: boolean;
  lastJsonBackupAt: string | null;
  backupReminderDismissedAt: string | null;
  lastPortfolioMutationAt: string | null;
  unsavedChangeCount: number;
  unsavedChangeSummary: string | null;
}): BackupReminderState {
  const {
    clientNowMs,
    hasRealData,
    lastJsonBackupAt,
    backupReminderDismissedAt,
    lastPortfolioMutationAt,
    unsavedChangeCount,
    unsavedChangeSummary,
  } = params;

  if (clientNowMs <= 0) {
    return {
      show: false,
      reason: null,
      daysSinceBackup: null,
      unsavedChangeCount: 0,
      unsavedChangeSummary: null,
    };
  }

  const lastBackupMs = parseIsoMs(lastJsonBackupAt);
  const daysSinceBackup =
    lastBackupMs !== null
      ? Math.max(0, Math.floor((clientNowMs - lastBackupMs) / 86_400_000))
      : null;
  const dismissedMs = parseIsoMs(backupReminderDismissedAt);
  const mutationMs = parseIsoMs(lastPortfolioMutationAt);
  const safeCount = Math.max(0, Math.floor(unsavedChangeCount));

  if (safeCount > 0) {
    const dismissedAfterLatestMutation =
      dismissedMs !== null &&
      (mutationMs === null || dismissedMs >= mutationMs) &&
      clientNowMs - dismissedMs < DISMISS_WINDOW_MS;

    if (dismissedAfterLatestMutation) {
      return {
        show: false,
        reason: null,
        daysSinceBackup,
        unsavedChangeCount: safeCount,
        unsavedChangeSummary,
      };
    }

    return {
      show: true,
      reason: "unsaved_changes",
      daysSinceBackup,
      unsavedChangeCount: safeCount,
      unsavedChangeSummary,
    };
  }

  if (!hasRealData) {
    return {
      show: false,
      reason: null,
      daysSinceBackup,
      unsavedChangeCount: 0,
      unsavedChangeSummary: null,
    };
  }

  if (dismissedMs !== null && clientNowMs - dismissedMs < DISMISS_WINDOW_MS) {
    return {
      show: false,
      reason: null,
      daysSinceBackup,
      unsavedChangeCount: 0,
      unsavedChangeSummary: null,
    };
  }

  if (lastBackupMs === null) {
    return {
      show: true,
      reason: "never_backed_up",
      daysSinceBackup: null,
      unsavedChangeCount: 0,
      unsavedChangeSummary: null,
    };
  }

  if (daysSinceBackup !== null && daysSinceBackup >= STALE_BACKUP_DAYS) {
    return {
      show: true,
      reason: "stale_backup",
      daysSinceBackup,
      unsavedChangeCount: 0,
      unsavedChangeSummary: null,
    };
  }

  return {
    show: false,
    reason: null,
    daysSinceBackup,
    unsavedChangeCount: 0,
    unsavedChangeSummary: null,
  };
}
