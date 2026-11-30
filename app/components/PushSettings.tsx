"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { BellRing, Loader2, Send } from "lucide-react";
import { Notice } from "./ui";
import { sendTestPush } from "../lib/api";
import { useI18n } from "../lib/app-i18n";
import {
  currentPushPermission,
  disablePushNotifications,
  enablePushNotifications,
  isPushConfigured,
  isPushSupported,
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
  const { t } = useI18n();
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

  const statusLabel = !supported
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
      const result = await enablePushNotifications();
      notifyPushStateChanged();
      if (result.ok) {
        onToast(t("notifications.pushStatusEnabled"));
      } else if (result.reason === "denied") {
        onToast(t("notifications.pushDeniedHint"));
      } else if (result.reason === "not_configured") {
        onToast(t("notifications.pushStatusNotConfigured"));
      } else if (result.reason === "unsupported") {
        onToast(t("notifications.pushStatusUnsupported"));
      } else {
        onToast(t("notifications.pushTestFailed"));
      }
    } finally {
      setBusy(null);
    }
  }, [onToast, t]);

  const disable = useCallback(async () => {
    setBusy("disable");
    try {
      const ok = await disablePushNotifications();
      notifyPushStateChanged();
      if (ok) {
        onToast(t("notifications.pushStatusOff"));
      } else {
        onToast(t("notifications.pushTestFailed"));
      }
    } finally {
      setBusy(null);
    }
  }, [onToast, t]);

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
            {supported && configured && !enabled ? (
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

        {permission === "denied" ? <Notice tone="warn">{t("notifications.pushDeniedHint")}</Notice> : null}
        {supported && !configured ? <Notice tone="warn">{t("notifications.pushStatusNotConfigured")}</Notice> : null}
      </div>
    </section>
  );
}
