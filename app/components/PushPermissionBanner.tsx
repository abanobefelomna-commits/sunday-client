"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { BellRing, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import {
  currentPushPermission,
  enablePushNotifications,
  getPushErrorMessage,
  isPushConfigured,
  isPushSupported,
  isSecurePushContext,
  onForegroundPush,
  storedPushToken,
} from "@/src/lib/firebase/messaging";

const PUSH_CHANGE_EVENT = "ss-push-change";
const DISMISS_STORAGE_KEY = "ss_push_banner_dismissed";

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

export default function PushPermissionBanner() {
  const router = useRouter();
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

  const [dismissed, setDismissed] = useState(() => {
    if (typeof window === "undefined") return false;
    try {
      return window.sessionStorage.getItem(DISMISS_STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [busy, setBusy] = useState(false);
  const [errorHint, setErrorHint] = useState<string | null>(null);
  const autoSyncedRef = useRef(false);

  // If the browser already granted notification permission (e.g. from a prior
  // session or after logging in with a different account), silently ensure
  // this device's FCM token is registered for the current user without ever
  // prompting again.
  useEffect(() => {
    if (
      !secureContext ||
      !supported ||
      !configured ||
      permission !== "granted" ||
      registered ||
      autoSyncedRef.current
    ) {
      return;
    }
    autoSyncedRef.current = true;
    void enablePushNotifications({ requestPermission: false }).then((result) => {
      if (result.ok) {
        setErrorHint(null);
        notifyPushStateChanged();
      }
    });
  }, [secureContext, supported, configured, permission, registered]);

  // Foreground push listener so users inside the app immediately see incoming
  // news announcements and attendance reminders.
  useEffect(() => {
    if (!secureContext || !supported || !configured) return;
    let unsubscribe: (() => void) | null = null;
    let cancelled = false;

    void onForegroundPush((payload) => {
      toast.info(payload.title, {
        description: payload.body,
        action: payload.url
          ? {
              label: "فتح",
              onClick: () => router.push(payload.url),
            }
          : undefined,
      });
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
  }, [secureContext, supported, configured, router]);

  const handleEnable = useCallback(async () => {
    setBusy(true);
    try {
      const result = await enablePushNotifications({ requestPermission: true });
      notifyPushStateChanged();
      if (result.ok) {
        setErrorHint(null);
        toast.success("تم تفعيل إشعارات المتصفح بنجاح! ستصلك تنبيهات المنشورات وتذكير التحضير.");
      } else {
        const message = getPushErrorMessage(result.reason, "ar");
        setErrorHint(result.reason === "denied" ? null : message);
        toast.error(message);
      }
    } finally {
      setBusy(false);
    }
  }, []);

  const handleDismiss = () => {
    setDismissed(true);
    try {
      window.sessionStorage.setItem(DISMISS_STORAGE_KEY, "1");
    } catch {
      // ignore storage errors
    }
  };

  if (dismissed || !secureContext || !supported || !configured) return null;
  if (permission === "granted" && registered) return null;

  return (
    <div
      dir="rtl"
      className="sticky top-16 z-30 mx-auto mt-3 w-full max-w-6xl px-4"
      role="region"
      aria-label="تفعيل إشعارات المتصفح"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-blue-400 bg-blue-50/95 px-4 py-3.5 shadow-lg backdrop-blur-md dark:border-blue-700 dark:bg-slate-900/95">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm">
            <BellRing className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
              {permission === "denied"
                ? "إشعارات المتصفح محظورة من إعدادات المتصفح"
                : "فعّل إشعارات المتصفح الآن"}
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {permission === "denied"
                ? "اسمح بالإشعارات من أيقونة القفل بجانب عنوان الموقع لتصلك تنبيهات المنشورات وتذكير التحضير."
                : errorHint || "اسمح بالإشعارات لتصلك تنبيهات المنشورات الجديدة وتذكير تحضير الخدام والحضور فورًا."}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {permission !== "denied" && (
            <button
              type="button"
              onClick={handleEnable}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-blue-700 disabled:opacity-60"
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <BellRing className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {busy
                  ? "جارٍ التفعيل..."
                  : errorHint
                    ? "إعادة المحاولة"
                    : "السماح بالإشعارات"}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={handleDismiss}
            className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            aria-label="إخفاء مؤقتًا"
            title="لاحقًا"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
