"use client";

import { useEffect } from "react";

/**
 * Registers and updates the app service worker. The build identifier gives each
 * deployment its own cache namespace; development never caches Next.js chunks.
 */
export default function PwaRegister({
  buildId,
  productionBuild,
}: {
  buildId: string;
  productionBuild: boolean;
}) {
  useEffect(() => {
    if (typeof window === "undefined") return;
    // Complete any deferred IndexedDB / SW / push cleanup scheduled on logout.
    void import("../lib/api")
      .then(({ runPendingPostLogoutCleanup }) => runPendingPostLogoutCleanup())
      .catch(() => undefined);

    if (!("serviceWorker" in navigator)) return;

    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloading = false;
    let registration: ServiceWorkerRegistration | null = null;

    const scriptUrl = new URL("/sw.js", window.location.origin);
    scriptUrl.searchParams.set("build", buildId || "local");
    scriptUrl.searchParams.set("mode", productionBuild ? "production" : "development");

    const promoteWaiting = (current: ServiceWorkerRegistration) => {
      if (current.waiting) current.waiting.postMessage({ type: "SKIP_WAITING" });
    };

    const onControllerChange = () => {
      if (!hadController || reloading || !navigator.onLine) return;
      reloading = true;
      window.location.reload();
    };

    const onWorkerMessage = (event: MessageEvent) => {
      if (event.data?.type !== "STALE_DEPLOYMENT_ASSET" || reloading || !navigator.onLine) return;
      reloading = true;
      window.location.reload();
    };

    const checkForUpdate = () => {
      if (document.visibilityState === "hidden" || !navigator.onLine) return;
      void registration?.update().catch(() => undefined);
    };

    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    navigator.serviceWorker.addEventListener("message", onWorkerMessage);
    window.addEventListener("focus", checkForUpdate);
    window.addEventListener("online", checkForUpdate);
    document.addEventListener("visibilitychange", checkForUpdate);

    const register = async () => {
      try {
        registration = await navigator.serviceWorker.register(scriptUrl.toString(), {
          scope: "/",
          updateViaCache: "none",
        });

        const observeInstallingWorker = (worker: ServiceWorker | null) => {
          if (!worker) return;
          worker.addEventListener("statechange", () => {
            if (worker.state === "installed" && navigator.serviceWorker.controller) {
              registration?.waiting?.postMessage({ type: "SKIP_WAITING" });
            }
          });
        };

        if (registration.waiting && navigator.serviceWorker.controller) {
          promoteWaiting(registration);
        }
        observeInstallingWorker(registration.installing);
        registration.addEventListener("updatefound", () => observeInstallingWorker(registration?.installing ?? null));

        checkForUpdate();
      } catch {
        // Service workers are progressive enhancement; app routes remain online.
      }
    };

    if (document.readyState === "complete") {
      void register();
    } else {
      const handler = () => void register();
      window.addEventListener("load", handler, { once: true });
      return () => {
        window.removeEventListener("load", handler);
        navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
        navigator.serviceWorker.removeEventListener("message", onWorkerMessage);
        window.removeEventListener("focus", checkForUpdate);
        window.removeEventListener("online", checkForUpdate);
        document.removeEventListener("visibilitychange", checkForUpdate);
      };
    }

    return () => {
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      navigator.serviceWorker.removeEventListener("message", onWorkerMessage);
      window.removeEventListener("focus", checkForUpdate);
      window.removeEventListener("online", checkForUpdate);
      document.removeEventListener("visibilitychange", checkForUpdate);
    };
  }, [buildId, productionBuild]);

  return null;
}
