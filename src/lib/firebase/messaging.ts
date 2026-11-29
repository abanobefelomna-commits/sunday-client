"use client";

import { getMessaging, getToken, deleteToken, isSupported } from "firebase/messaging";
import { getFirebaseClientApp } from "./client";
import { readFirebaseWebConfig } from "./config";
import { getStoredToken } from "@/app/lib/api";

function readVapidKey(): string {
  const value = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY;
  return typeof value === "string" ? value.trim() : "";
}

export async function isFcmWebSupported(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (!("Notification" in window) || !("serviceWorker" in navigator)) return false;
  if (!readFirebaseWebConfig() || !readVapidKey()) return false;
  try {
    return await isSupported();
  } catch {
    return false;
  }
}

export async function requestAndRegisterFcmToken(
  deviceId?: string,
): Promise<{ ok: boolean; reason?: string }> {
  if (!(await isFcmWebSupported())) {
    return { ok: false, reason: "unsupported_or_unconfigured" };
  }

  const permission =
    Notification.permission === "granted"
      ? "granted"
      : await Notification.requestPermission();
  if (permission !== "granted") {
    return { ok: false, reason: "permission_denied" };
  }

  const registration = await navigator.serviceWorker.ready;
  const messaging = getMessaging(getFirebaseClientApp());
  const token = await getToken(messaging, {
    vapidKey: readVapidKey(),
    serviceWorkerRegistration: registration,
  });

  if (!token) {
    return { ok: false, reason: "empty_token" };
  }
  const accessToken = getStoredToken();
  if (!accessToken) {
    return { ok: false, reason: "not_authenticated" };
  }

  const res = await fetch("/api/notifications/tokens", {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      token,
      deviceId: deviceId || undefined,
      platform: "web",
    }),
  });

  if (!res.ok) {
    return { ok: false, reason: "server_rejected" };
  }

  return { ok: true };
}

export async function unregisterCurrentFcmToken(
  accessToken = getStoredToken(),
): Promise<void> {
  if (!(await isFcmWebSupported())) return;
  try {
    const registration = await navigator.serviceWorker.ready;
    const messaging = getMessaging(getFirebaseClientApp());
    const token = await getToken(messaging, {
      vapidKey: readVapidKey(),
      serviceWorkerRegistration: registration,
    });
    if (token && accessToken) {
      await fetch("/api/notifications/tokens", {
        method: "DELETE",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ token }),
      }).catch(() => undefined);
      await deleteToken(messaging).catch(() => undefined);
    }
  } catch {
    // Non-fatal cleanup
  }
}
