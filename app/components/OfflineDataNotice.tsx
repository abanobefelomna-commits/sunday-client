"use client";

/**
 * Quiet stale-data banner used when a page renders cached content because the
 * device is offline or the last refresh failed. Renders nothing in the normal
 * online/fresh path so the visual identity is unchanged.
 */

import { CloudOff, RefreshCw } from "lucide-react";
import { useI18n } from "../lib/app-i18n";
import { useOnlineStatus } from "../lib/use-online-status";

interface OfflineDataNoticeProps {
  visible: boolean;
  /** Data came from cache; shown automatically while offline. */
  cached?: boolean;
  /** At least one required query has no offline copy. */
  unavailable?: boolean;
  /** Network failure when no saved copy can be rendered. */
  error?: string | null;
  updatedAt?: number | null;
  onRetry?: () => void;
}

export default function OfflineDataNotice({
  visible,
  cached = false,
  unavailable = false,
  error = null,
  updatedAt,
  onRetry,
}: OfflineDataNoticeProps) {
  const { t, locale } = useI18n();
  const isOnline = useOnlineStatus();

  const showUnavailable = unavailable && !isOnline;
  const showError = Boolean(error && isOnline);
  if (!visible && !(cached && !isOnline) && !showUnavailable && !showError) return null;

  const time = updatedAt
    ? new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-US", {
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(updatedAt))
    : null;

  return (
    <div
      role="status"
      data-testid="offline-data-notice"
      className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-amber-300/70 bg-amber-50/80 px-4 py-3 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-100"
    >
      <CloudOff className="h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <b className="block">
          {showUnavailable
            ? t("offline.cacheMiss.title")
            : showError
              ? t("offline.cacheMiss.errorTitle")
              : t("offline.cached.title")}
        </b>
        <span>
          {showUnavailable
            ? t("offline.cacheMiss.body")
            : showError
              ? error
              : isOnline
                ? t("offline.cached.online")
                : t("offline.cached.offline")}
          {!showUnavailable && time ? ` ${t("offline.cached.time", { time })}` : ""}
        </span>
      </div>
      {onRetry && isOnline ? (
        <button type="button" className="btn ghost sm" onClick={onRetry}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          {t("offline.cached.retry")}
        </button>
      ) : null}
    </div>
  );
}
