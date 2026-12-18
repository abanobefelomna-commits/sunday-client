import type { Metadata } from "next";
import OfflineAppShell from "./OfflineAppShell";

export const metadata: Metadata = {
  title: "مدارس الأحد — وضع دون اتصال",
  robots: { index: false },
};

/**
 * Static, zero-PII App Shell cached by the Service Worker.
 * When a protected route is opened offline, the Service Worker serves this
 * document while preserving the original URL so the client reads scoped data
 * strictly from local encrypted IndexedDB storage.
 */
export default function AppShellPage() {
  return <OfflineAppShell />;
}
