"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { BellRing, Loader2, Send } from "lucide-react";
import { Notice } from "./ui";
import {
  getPushSettings,
  sendTestPush,
  updatePushSettings,
  type ReminderSettings,
} from "../lib/api";
import { useI18n } from "../lib/app-i18n";
import {
  currentPushPermission,
  disablePushNotifications,
  enablePushNotifications,
  getPushErrorMessage,
  isPushConfigured,
  isPushSupported,
  isSecurePushContext,
  onForegroundPush,
  storedPushToken,
} from "@/src/lib/firebase/messaging";

/**
 * Device-notification settings: permission state, enable/disable, and a test
 * send. The status shown is the actual browser permission — never optimistic —
 * because a person can revoke it from browser settings at any moment.
 */
const PUSH_CHANGE_EVENT = "ss-push-change";

/**
 * Browser capability, permission and stored-token state are external systems,
 * not React state. useSyncExternalStore keeps them accurate without setting
 * state from an effect (which the React compiler lint rejects) and gives the
 * server a safe snapshot.
 */
function subscribePushState(onChange: () => void) {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener("focus", onChange);
  window.addEventListener(PUSH_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("focus", onChange);
    window.removeEventListener(PUSH_CHANGE_EVENT, onChange);
  };
}

function notifyPushStateChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PUSH_CHANGE_EVENT));
}

export default function PushSettings({ onToast }: { onToast: (message: string) => void }) {
  const { t, tag, locale } = useI18n();
  const secureContext = useSyncExternalStore(subscribePushState, isSecurePushContext, () => false);
  const supported = useSyncExternalStore(subscribePushState, isPushSupported, () => false);
  const configured = useSyncExternalStore(subscribePushState, isPushConfigured, () => false);
  const permission = useSyncExternalStore(
    subscribePushState,
    currentPushPermission,
    () => "unsupported" as NotificationPermission | "unsupported",
  );
  const registered = useSyncExternalStore(
    subscribePushState,
    () => storedPushToken() !== null && currentPushPermission() === "granted",
    () => false,
  );
  const [busy, setBusy] = useState<"enable" | "disable" | "test" | null>(null);
  const [enableError, setEnableError] = useState<string | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [reminder, setReminder] = useState<ReminderSettings | null>(null);
  const [savingSchedule, setSavingSchedule] = useState(false);

  // The reminder schedule is church-wide. Loading it is asynchronous, so the
  // editor appears only after we know whether this user may change it.
  useEffect(() => {
    let cancelled = false;
    getPushSettings()
      .then((response) => {
        if (cancelled) return;
        setCanManage(response.canManage);
        setReminder(response.settings);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let unsubscribe: (() => void) | null = null;
    let cancelled = false;
    void onForegroundPush((payload) => {
      onToast(`${payload.title} — ${payload.body}`);
    })
      .then((fn) => {
        if (cancelled) fn();
        else unsubscribe = fn;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [onToast]);

  const enabled = permission === "granted" && registered;

  const statusLabel = !secureContext
    ? t("notifications.pushStatusHttpsRequired")
    : !supported
      ? t("notifications.pushStatusUnsupported")
      : !configured
        ? t("notifications.pushStatusNotConfigured")
        : permission === "denied"
          ? t("notifications.pushStatusDenied")
          : enabled
            ? t("notifications.pushStatusEnabled")
            : t("notifications.pushStatusOff");

  const enable = useCallback(async () => {
    setBusy("enable");
    try {
      const result = await enablePushNotifications({ requestPermission: true });
      notifyPushStateChanged();
      if (result.ok) {
        setEnableError(null);
        onToast(t("notifications.pushStatusEnabled"));
      } else if (result.reason === "denied") {
        setEnableError(null);
        onToast(t("notifications.pushDeniedHint"));
      } else {
        const message = getPushErrorMessage(result.reason, locale === "en" ? "en" : "ar");
        setEnableError(message);
        onToast(message);
      }
    } finally {
      setBusy(null);
    }
  }, [locale, onToast, t]);

  const disable = useCallback(async () => {
    setBusy("disable");
    try {
      const ok = await disablePushNotifications();
      notifyPushStateChanged();
      if (ok) {
        setEnableError(null);
        onToast(t("notifications.pushStatusOff"));
      } else {
        onToast(t("notifications.pushDisableFailed"));
      }
    } finally {
      setBusy(null);
    }
  }, [onToast, t]);

  const saveSchedule = useCallback(async () => {
    if (!reminder) return;
    setSavingSchedule(true);
    try {
      // The scheduler runs hourly at minute 0, so the reminder starts at the
      // beginning of the chosen hour; saving minute 0 keeps the UI honest.
      const response = await updatePushSettings({ ...reminder, minute: 0 });
      setReminder(response.settings);
      onToast(t("notifications.pushScheduleSaved"));
    } catch (error) {
      onToast(error instanceof Error ? error.message : t("notifications.pushScheduleFailed"));
    } finally {
      setSavingSchedule(false);
    }
  }, [onToast, reminder, t]);

  const weekdayLabel = (day: number) =>
    new Intl.DateTimeFormat(tag, { weekday: "long", timeZone: "UTC" }).format(
      new Date(Date.UTC(2024, 0, 7 + day)),
    );

  const test = useCallback(async () => {
    setBusy("test");
    try {
      const result = await sendTestPush();
      if (result.ok) onToast(t("notifications.pushTestSent"));
      else onToast(result.message || t("notifications.pushTestFailed"));
    } catch (error) {
      onToast(error instanceof Error ? error.message : t("notifications.pushTestFailed"));
    } finally {
      setBusy(null);
    }
  }, [onToast, t]);

  return (
    <section
      className="surface surface-pad"
      aria-label={t("notifications.pushTitle")}
      style={{ marginBottom: 16 }}
    >
      <div className="surface-head">
        <div>
          <h2>
            <BellRing className="mr-1 inline h-4 w-4" aria-hidden="true" /> {t("notifications.pushTitle")}
          </h2>
          <p>{t("notifications.pushDesc")}</p>
        </div>
      </div>

      <div className="stack-sm">
        <div className="grow-wrap" style={{ justifyContent: "space-between", gap: 12 }}>
          <span className={`chip ${enabled ? "on" : ""}`} aria-live="polite">
            {statusLabel}
          </span>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {secureContext && supported && configured && !enabled && permission !== "denied" ? (
              <button type="button" className="btn sm" onClick={enable} disabled={busy !== null}>
                {busy === "enable" ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <BellRing className="h-4 w-4" aria-hidden="true" />
                )}
                {t("notifications.pushEnable")}
              </button>
            ) : null}
            {enabled ? (
              <>
                <button type="button" className="btn ghost sm" onClick={test} disabled={busy !== null}>
                  {busy === "test" ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Send className="h-4 w-4" aria-hidden="true" />
                  )}
                  {t("notifications.pushTest")}
                </button>
                <button type="button" className="btn ghost sm" onClick={disable} disabled={busy !== null}>
                  {t("notifications.pushDisable")}
                </button>
              </>
            ) : null}
          </div>
        </div>

        <p style={{ color: "var(--mute)", fontSize: ".8rem" }}>{t("notifications.pushDeviceScope")}</p>
        <p style={{ color: "var(--mute)", fontSize: ".8rem" }}>{t("notifications.pushSoundNote")}</p>
        <p style={{ color: "var(--mute)", fontSize: ".8rem" }}>{t("notifications.pushIosNote")}</p>
        <p style={{ color: "var(--mute)", fontSize: ".8rem" }}>{t("notifications.pushFrequencyNote")}</p>

        {canManage && reminder ? (
          <div style={{ borderTop: "1px solid var(--line)", marginTop: 4, paddingTop: 12 }}>
            <b style={{ display: "block", fontSize: ".9rem" }}>
              {t("notifications.pushReminderTitle")}
            </b>
            <p style={{ color: "var(--mute)", fontSize: ".8rem" }}>
              {t("notifications.pushReminderHint")}
            </p>
            <label className="grow-wrap" style={{ alignItems: "center", gap: 8, fontSize: ".85rem" }}>
              <input
                type="checkbox"
                checked={reminder.enabled}
                onChange={(event) =>
                  setReminder({ ...reminder, enabled: event.target.checked })
                }
              />
              <span>{t("notifications.pushReminderEnabled")}</span>
            </label>
            <div className="filters" style={{ marginTop: 10 }}>
              <label className="fld">
                <span>{t("notifications.pushDay")}</span>
                <select
                  value={reminder.dayOfWeek}
                  onChange={(event) =>
                    setReminder({ ...reminder, dayOfWeek: Number(event.target.value) })
                  }
                >
                  {[0, 1, 2, 3, 4, 5, 6].map((day) => (
                    <option key={day} value={day}>
                      {weekdayLabel(day)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="fld">
                <span>{t("notifications.pushHour")}</span>
                <select
                  value={reminder.hour}
                  onChange={(event) =>
                    setReminder({ ...reminder, hour: Number(event.target.value) })
                  }
                >
                  {Array.from({ length: 24 }, (_, hour) => hour).map((hour) => (
                    <option key={hour} value={hour}>
                      {String(hour).padStart(2, "0")}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="grow-wrap" style={{ alignItems: "center", gap: 10, marginTop: 10 }}>
              <button
                type="button"
                className="btn sm"
                onClick={saveSchedule}
                disabled={savingSchedule}
              >
                {savingSchedule ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : null}
                {t("notifications.pushSaveSchedule")}
              </button>
              <small style={{ color: "var(--mute)" }}>
                {t("notifications.pushTimezoneNote", { timezone: reminder.timezone })}
              </small>
            </div>
          </div>
        ) : null}

        {!secureContext ? <Notice tone="warn">{t("notifications.pushStatusHttpsRequired")}</Notice> : null}
        {permission === "denied" ? <Notice tone="warn">{t("notifications.pushDeniedHint")}</Notice> : null}
        {secureContext && supported && !configured ? <Notice tone="warn">{t("notifications.pushStatusNotConfigured")}</Notice> : null}
        {enableError ? <Notice tone="warn">{enableError}</Notice> : null}
      </div>
    </section>
  );
}
