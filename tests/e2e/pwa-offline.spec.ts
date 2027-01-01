import { expect, test, type BrowserContext } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BASE_URL,
  ANALYTICS,
  CHURCH,
  CHILD_NAME,
  CHILDREN,
  CLASSES,
  FOLLOW_UPS,
  LOCALE_COOKIE,
  NEWS,
  SERVANTS,
  TOKEN,
  USER,
  installApiMocks,
  seedLocalAuth,
  seedSession,
} from "./support";

async function seedPwaLocalAuth(page: import("@playwright/test").Page) {
  // Mirror the identity and church scope returned by a successful login.
  await seedLocalAuth(page);
}

async function readPersistedQueries(page: import("@playwright/test").Page) {
  return page.evaluate(
    () =>
      new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
        const request = indexedDB.open("sunday-school-offline");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const read = db.transaction("query_cache", "readonly").objectStore("query_cache").getAll();
          read.onerror = () => reject(read.error);
          read.onsuccess = () => {
            db.close();
            resolve(read.result as Array<Record<string, unknown>>);
          };
        };
      }),
  );
}

async function readOfflineStoreCount(
  page: import("@playwright/test").Page,
  storeName: string,
): Promise<number> {
  return page.evaluate(
    (name) =>
      new Promise<number>((resolve, reject) => {
        const request = indexedDB.open("sunday-school-offline");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(name)) {
            db.close();
            resolve(0);
            return;
          }
          const tx = db.transaction(name, "readonly");
          const count = tx.objectStore(name).count();
          count.onerror = () => reject(count.error);
          count.onsuccess = () => {
            db.close();
            resolve(count.result);
          };
        };
      }),
    storeName,
  );
}

async function updatePersistedQueries(
  page: import("@playwright/test").Page,
  update: "expire" | "purge" | "clear",
) {
  await page.evaluate(
    (mode) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("sunday-school-offline");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction("query_cache", "readwrite");
          const store = tx.objectStore("query_cache");
          if (mode === "clear") {
            store.clear();
          } else {
            const all = store.getAll();
            all.onsuccess = () => {
              for (const row of all.result) {
                const expiredAt = Date.now() - 1_000;
                store.put({
                  ...row,
                  expiresAt: expiredAt,
                  ...(mode === "purge" ? { purgeAfter: expiredAt } : {}),
                });
              }
            };
          }
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error);
        };
      }),
    update,
  );
}

const USER_B = {
  ...USER,
  id: "user-b-e2e",
  name: "Mariam Nabil",
  email: "mariam@example.test",
  classIds: ["class-2"],
};

const USER_B_CLASSES = [CLASSES[1]];
const USER_B_CHILDREN = {
  data: [
    {
      ...CHILDREN.data[0],
      id: "child-b-1",
      name: "Bishoy Wagih",
      classId: "class-2",
      class: { id: "class-2", name: "Second Grade", grade: "second" },
    },
  ],
  total: 1,
};

test.describe("PWA + Offline Attendance", () => {
  test("manifest, icons, service worker, and offline fallback work", async ({ page, context }) => {
    await installApiMocks(page);

    const manifestRes = await context.request.get(`${BASE_URL}/manifest.webmanifest`);
    expect(manifestRes.status()).toBe(200);
    const manifest = await manifestRes.json();
    expect(manifest.display).toBe("standalone");
    expect(manifest.start_url).toBe("/dashboard");
    expect(manifest.icons.length).toBeGreaterThanOrEqual(3);

    for (const iconPath of [
      "/icons/icon-192.png",
      "/icons/icon-512.png",
      "/icons/maskable-512.png",
      "/icons/apple-touch-icon.png",
      "/icons/favicon-32.png",
    ]) {
      const res = await context.request.get(`${BASE_URL}${iconPath}`);
      expect(res.status(), iconPath).toBe(200);
    }

    const swRes = await context.request.get(`${BASE_URL}/sw.js`);
    expect(swRes.status()).toBe(200);
    expect(swRes.headers()["cache-control"]).toContain("no-cache");

    // Verify /offline page renders in English
    await context.addCookies([{ name: LOCALE_COOKIE, value: "en", url: BASE_URL }]);
    await page.goto("/offline");
    await expect(page.getByRole("heading", { name: "You are offline" })).toBeVisible();
    await expect(page.locator("main")).toContainText("signed-in pages are not saved for offline reloads");
    await expect(page.getByRole("link", { name: "Open Attendance" })).toBeVisible();

    // Verify /offline page renders in Arabic
    await context.addCookies([{ name: LOCALE_COOKIE, value: "ar", url: BASE_URL }]);
    await page.goto("/offline");
    await expect(page.getByRole("heading", { name: "لا يوجد اتصال بالإنترنت" })).toBeVisible();
  });

  test("IndexedDB snapshots stay tenant-scoped while the service worker never caches authenticated pages", async ({
    browser,
  }) => {
    const profile = await mkdtemp(join(tmpdir(), "ss-pwa-offline-"));
    let firstContext: BrowserContext | undefined;
    const onlineCalls = {
      children: 0,
      classes: 0,
      servants: 0,
      news: 0,
      analytics: 0,
      followUps: 0,
    };

    try {
      firstContext = await browser.browserType().launchPersistentContext(profile, {
        headless: true,
        baseURL: BASE_URL,
        viewport: { width: 1366, height: 900 },
      });
      await firstContext.addCookies([
        {
          name: "ss_session",
          value: "1",
          url: BASE_URL,
          httpOnly: true,
          sameSite: "Lax",
          expires: Math.floor(Date.now() / 1_000) + 86_400,
        },
        {
          name: "ss_role",
          value: "servant",
          url: BASE_URL,
          httpOnly: true,
          sameSite: "Lax",
          expires: Math.floor(Date.now() / 1_000) + 86_400,
        },
        { name: LOCALE_COOKIE, value: "en", url: BASE_URL },
      ]);
      const page = await firstContext.newPage();
      await installApiMocks(page);
      await page.route("**/api/children*", async (route) => {
        onlineCalls.children += 1;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(CHILDREN),
        });
      });
      await page.route("**/api/classes*", async (route) => {
        onlineCalls.classes += 1;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(CLASSES),
        });
      });
      await page.route("**/api/news*", async (route) => {
        onlineCalls.news += 1;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(NEWS),
        });
      });
      await page.route("**/api/servants*", async (route) => {
        onlineCalls.servants += 1;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ...SERVANTS,
            data: [{ ...SERVANTS.data[0], name: "Cached Servant" }],
          }),
        });
      });
      await page.route("**/api/analytics/overview*", async (route) => {
        onlineCalls.analytics += 1;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(ANALYTICS),
        });
      });
      await page.route("**/api/follow-ups*", async (route) => {
        onlineCalls.followUps += 1;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(FOLLOW_UPS),
        });
      });

      // Seed after the first same-origin navigation. Persistent contexts can
      // start at about:blank, where init-script storage state is not inspectable.
      await page.goto("/");
      await page.evaluate(
        ({ user, church }) => {
          localStorage.setItem("ss_user", JSON.stringify({ ...user, church }));
          localStorage.setItem("ss_cache_tenant", church.slug);
        },
        { user: USER, church: CHURCH },
      );
      await expect.poll(() => page.evaluate(() => localStorage.getItem("ss_user"))).toContain(USER.id);
      await page.goto("/children");
      await expect.poll(() => page.evaluate(() => localStorage.getItem("ss_user"))).toContain(USER.id);
      await expect(page.getByText(CHILD_NAME)).toBeVisible();
      await page.evaluate(async () => {
        if ("serviceWorker" in navigator) await navigator.serviceWorker.ready;
      });
      await page.reload();
      await expect(page.getByText(CHILD_NAME)).toBeVisible();
      await expect.poll(() => onlineCalls.children).toBeGreaterThanOrEqual(2);
      await expect.poll(async () => {
        const rows = await readPersistedQueries(page);
        const childRow = rows.find((entry) => entry.type === "children");
        return Boolean(
          childRow &&
          childRow.tenantId === CHURCH.slug &&
          childRow.userId === USER.id
        );
      }).toBe(true);
      const childSnapshotRow = (await readPersistedQueries(page)).find((entry) => entry.type === "children")!;
      expect(childSnapshotRow).toMatchObject({
        tenantId: CHURCH.slug,
        userId: USER.id,
        schemaVersion: 2,
      });
      const cachedChild = (childSnapshotRow.data as { data: Array<Record<string, unknown>> }).data[0];
      expect(cachedChild.name).toBe(CHILD_NAME);
      expect(cachedChild).not.toHaveProperty("address");
      expect(cachedChild).not.toHaveProperty("parentName");
      expect(cachedChild).not.toHaveProperty("notes");

      await page.goto("/classes");
      await expect(page.getByText("First Grade").first()).toBeVisible();
      await expect.poll(async () => (await readPersistedQueries(page)).some((row) =>
        row.type === "classes" && row.tenantId === CHURCH.slug && row.userId === USER.id
      )).toBe(true);
      await page.goto("/servants");
      await expect(page.getByText("Cached Servant")).toBeVisible();
      await expect.poll(async () => (await readPersistedQueries(page)).some((row) =>
        row.type === "servants" && row.tenantId === CHURCH.slug && row.userId === USER.id
      )).toBe(true);
      await page.goto("/news");
      await expect(page.getByRole("heading", { name: "Sunday gathering" })).toBeVisible();
      await expect.poll(async () => (await readPersistedQueries(page)).some((row) =>
        row.type === "news" && row.tenantId === CHURCH.slug && row.userId === USER.id
      )).toBe(true);
      await page.goto("/analytics");
      await expect(page.getByRole("heading", { name: /analytics/i })).toBeVisible();
      await expect(page.getByText("320").first()).toBeVisible();
      await expect.poll(async () => (await readPersistedQueries(page)).some((row) =>
        row.type === "analytics" && row.tenantId === CHURCH.slug && row.userId === USER.id
      )).toBe(true);
      await page.goto("/follow-ups");
      await expect(page.getByRole("heading", { name: "Follow-ups" })).toBeVisible();
      await expect(page.getByText("Attendance follow-up")).toBeVisible();
      await expect.poll(async () => {
        const rows = await readPersistedQueries(page);
        return rows.some((row) =>
          row.type === "followUps" && row.tenantId === CHURCH.slug && row.userId === USER.id
        );
      }).toBe(true);
      expect(onlineCalls.classes).toBeGreaterThan(0);
      expect(onlineCalls.servants).toBeGreaterThan(0);
      expect(onlineCalls.news).toBeGreaterThan(0);
      expect(onlineCalls.analytics).toBeGreaterThan(0);
      expect(onlineCalls.followUps).toBeGreaterThan(0);
      const beforeExpireRows = await readPersistedQueries(page);
      expect(beforeExpireRows.find((row) => row.type === "children")).toBeTruthy();

      // Expired freshness must keep serving the stale copy during the retention window.
      await updatePersistedQueries(page, "expire");
      const expiredRows = await readPersistedQueries(page);
      expect(expiredRows.find((row) => row.type === "children")).toBeTruthy();
      const offlinePage = page;
      let offlineDataApiCalls = 0;
      await offlinePage.route("**/api/**", async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (
          [
            "/api/children",
            "/api/classes",
            "/api/servants",
            "/api/news",
            "/api/analytics/overview",
            "/api/follow-ups",
          ].includes(path)
        ) {
          offlineDataApiCalls += 1;
        }
        await route.abort("internetdisconnected");
      });
      // Keep document navigation online while the API routes are blocked. The
      // app can use its scoped IndexedDB snapshot without caching authenticated
      // HTML in the service worker.
      await offlinePage.goto("/children");
      await expect(offlinePage.getByText(CHILD_NAME)).toBeVisible();
      await expect(offlinePage.getByTestId("offline-data-notice")).toContainText("The latest data couldn't be loaded");
      await offlinePage.goto("/classes");
      await expect(offlinePage.getByText("First Grade").first()).toBeVisible();
      await offlinePage.goto("/servants");
      await expect(offlinePage.getByText("Cached Servant")).toBeVisible();
      await offlinePage.goto("/news");
      await expect(offlinePage.getByRole("heading", { name: "Sunday gathering" })).toBeVisible();
      await offlinePage.goto("/analytics");
      await expect(offlinePage.getByText("320").first()).toBeVisible();
      await offlinePage.goto("/follow-ups");
      await expect(offlinePage.getByText("Attendance follow-up")).toBeVisible();
      expect(offlineDataApiCalls).toBeGreaterThan(0);

      await offlinePage.goto("/children");
      await expect(offlinePage.getByText(CHILD_NAME)).toBeVisible();
      await expect(offlinePage.getByTestId("offline-data-notice")).toContainText(
        "The latest data couldn't be loaded",
      );
      expect(offlineDataApiCalls).toBeGreaterThan(0);
      await offlinePage.evaluate(({ user, church }) => {
        localStorage.setItem("ss_user", JSON.stringify({ ...user, church }));
      }, { user: USER_B, church: CHURCH });
      await offlinePage.goto("/children");
      await expect(offlinePage.locator(".notice.danger")).toBeVisible();
      await expect(offlinePage.getByText(CHILD_NAME)).toHaveCount(0);

      await offlinePage.evaluate(({ user, church }) => {
        localStorage.setItem("ss_user", JSON.stringify({ ...user, church }));
      }, { user: USER, church: CHURCH });
      await offlinePage.goto("/children");
      await expect(offlinePage.getByText(CHILD_NAME)).toBeVisible();

      const anotherChurch = { ...CHURCH, id: "church-other", slug: "other-church" };
      await offlinePage.evaluate(({ user, church }) => {
        localStorage.setItem("ss_user", JSON.stringify({ ...user, church }));
      }, { user: USER, church: anotherChurch });
      await offlinePage.goto("/children");
      await expect(offlinePage.locator(".notice.danger")).toBeVisible();
      await expect(offlinePage.getByText(CHILD_NAME)).toHaveCount(0);

      await offlinePage.evaluate(({ user, church }) => {
        localStorage.setItem("ss_user", JSON.stringify({ ...user, church }));
      }, { user: USER, church: CHURCH });
      await offlinePage.goto("/children");
      await expect(offlinePage.getByText(CHILD_NAME)).toBeVisible();

      await updatePersistedQueries(offlinePage, "purge");
      await offlinePage.goto("/children");
      await expect(offlinePage.locator(".notice.danger")).toBeVisible();
      await expect(offlinePage.getByText(CHILD_NAME)).toHaveCount(0);

      await offlinePage.unroute("**/api/**");
      await offlinePage.route("**/api/children*", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ...CHILDREN,
            data: [{ ...CHILDREN.data[0], name: "Updated after reconnect" }],
          }),
        });
      });
      await offlinePage.route("**/api/classes*", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(CLASSES),
        });
      });
      await offlinePage.evaluate(() => window.dispatchEvent(new Event("online")));
      await expect(offlinePage.getByText("Updated after reconnect")).toBeVisible();
      const refreshedRows = await readPersistedQueries(offlinePage);
      const refreshedChildRow = refreshedRows.find((entry) => entry.type === "children")!;
      expect(
        (refreshedChildRow.data as { data: Array<Record<string, unknown>> }).data[0].name,
      ).toBe("Updated after reconnect");

      await offlinePage.evaluate(async () => {
        if ("serviceWorker" in navigator) await navigator.serviceWorker.ready;
      });
      await firstContext.setOffline(true);
      await offlinePage.goto("/children");
      await expect(offlinePage.getByRole("heading", { name: "You are offline" })).toBeVisible();
      await expect(offlinePage.getByText(CHILD_NAME)).toHaveCount(0);
    } finally {
      await firstContext?.close().catch(() => undefined);
      await rm(profile, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  test("children loading continues when IndexedDB is unavailable", async ({ page, context }) => {
    await installApiMocks(page);
    await context.addCookies([
      {
        name: "ss_session",
        value: "1",
        url: BASE_URL,
        httpOnly: true,
        sameSite: "Lax",
      },
      {
        name: "ss_role",
        value: "servant",
        url: BASE_URL,
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    await page.addInitScript(({ user, church }) => {
      localStorage.setItem("ss_user", JSON.stringify({ ...user, church }));
      localStorage.setItem("ss_cache_tenant", church.slug);
      const factory = window.indexedDB as IDBFactory & { open: () => unknown };
      Object.defineProperty(factory, "open", {
        configurable: true,
        value: () => {
          const request: {
            error?: Error;
            onerror?: (event: Event) => void;
            onupgradeneeded?: (event: IDBVersionChangeEvent) => void;
            onsuccess?: (event: Event) => void;
            onblocked?: (event: Event) => void;
          } = {};
          window.setTimeout(() => {
            request.error = new Error("IndexedDB is blocked");
            request.onerror?.(new Event("error"));
          }, 0);
          return request;
        },
      });
    }, { user: USER, church: CHURCH });
    await page.route("**/api/children*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(CHILDREN),
      });
    });

    await page.goto("/children");
    await expect(page.getByText(CHILD_NAME)).toBeVisible();
  });

  test("children leave the loading state when the API fails without a saved copy", async ({
    page,
    context,
  }) => {
    await installApiMocks(page);
    await seedSession(context);
    await context.addCookies([{ name: LOCALE_COOKIE, value: "en", url: BASE_URL }]);
    await page.route("**/api/children*", async (route) => route.abort("failed"));

    await page.goto("/");
    await page.evaluate(({ user, church }) => {
      localStorage.setItem("ss_user", JSON.stringify({ ...user, church }));
      localStorage.setItem("ss_cache_tenant", church.slug);
    }, { user: USER, church: CHURCH });
    await expect.poll(() => page.evaluate(() => localStorage.getItem("ss_user"))).toContain(USER.id);
    await page.goto("/children");
    await expect.poll(() => page.evaluate(() => localStorage.getItem("ss_user"))).toContain(USER.id);
    await expect(page.locator(".notice.danger")).toBeVisible();
    await expect(page.locator(".skel")).toHaveCount(0);
    await expect(page.getByTestId("offline-data-notice")).toHaveCount(0);
  });

  test("online load -> offline mark -> reconnect auto-sync -> idempotent", async ({
    page,
    context,
  }) => {
    const syncCalls: Array<{
      operations: Array<{
        operationId: string;
        classId: string;
        date: string;
        childId: string;
        status: string;
      }>;
    }> = [];
    let attendanceRows: Array<{
      id: string;
      childId: string;
      classId: string;
      date: string;
      status: string;
    }> = [];

    await installApiMocks(page);
    await page.route("**/api/children*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(CHILDREN),
      });
    });
    await page.route("**/api/attendance?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(attendanceRows),
      });
    });
    await page.route("**/api/attendance/sync", async (route) => {
      const payload = route.request().postDataJSON();
      syncCalls.push(payload);
      const results = (payload.operations || []).map(
        (op: { operationId: string; childId: string; classId: string; date: string; status: string }) => {
          attendanceRows = [
            ...attendanceRows.filter((r) => !(r.childId === op.childId && r.date === op.date)),
            {
              id: `att-${op.childId}`,
              childId: op.childId,
              classId: op.classId,
              date: op.date,
              status: op.status,
            },
          ];
          return { operationId: op.operationId, outcome: "applied" };
        },
      );
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          results,
          applied: results.length,
          duplicates: 0,
          rejected: 0,
          alerts: 0,
        }),
      });
    });

    await seedSession(context);
    await context.addCookies([{ name: LOCALE_COOKIE, value: "en", url: BASE_URL }]);
    await seedPwaLocalAuth(page);

    // 1. Load attendance page online so IDB caches classes/children
    await page.goto("/attendance");
    await expect(page.getByText(CHILDREN.data[0].name)).toBeVisible();
    await expect.poll(() => readOfflineStoreCount(page, "cached_children")).toBeGreaterThan(0);

    // Wait for service worker to become active & controlling
    await page.evaluate(async () => {
      if ("serviceWorker" in navigator) {
        await navigator.serviceWorker.ready;
      }
    });

    // Reload once online so the SW controller controls the page before going offline
    await page.reload();
    await expect(page.getByText(CHILDREN.data[0].name)).toBeVisible();

    // 2. Go offline
    await context.setOffline(true);
    await expect(page.getByTestId("online-status-bar")).toContainText(
      "No connection — changes saved offline",
    );

    // 3. Mark first child as Present while offline
    const childGroup = page.getByRole("group", {
      name: `Attendance for ${CHILDREN.data[0].name}`,
    });
    await childGroup.getByRole("button", { name: "Present" }).click();

    await expect(page.getByText("Saved locally offline — pending sync")).toBeVisible();
    await expect(page.getByText("Pending sync", { exact: true })).toBeVisible();
    await expect(page.getByTestId("online-status-bar")).toContainText("1 changes waiting to sync");

    // 4. Return online — the in-memory attendance page syncs its durable
    // IndexedDB queue. Authenticated HTML itself is never served from cache.
    await context.setOffline(false);

    await expect.poll(() => syncCalls.length, { timeout: 10_000 }).toBe(1);
    const sentOp = syncCalls[0].operations[0];
    expect(sentOp.childId).toBe("child-1");
    expect(sentOp.classId).toBe("class-1");
    expect(sentOp.status).toBe("present");
    expect(sentOp.operationId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );

    // Pending badge disappears after sync completes
    await expect(page.getByText("Pending sync", { exact: true })).toHaveCount(0);
  });

  test("failed sync keeps operation queued and retries on Retry click", async ({
    page,
    context,
  }) => {
    let attempt = 0;
    const seenOpIds: string[] = [];

    await installApiMocks(page);
    await page.route("**/api/children*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(CHILDREN),
      });
    });
    await page.route("**/api/attendance?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([]),
      });
    });
    await page.route("**/api/attendance/sync", async (route) => {
      attempt += 1;
      const payload = route.request().postDataJSON();
      for (const op of payload.operations || []) {
        seenOpIds.push(op.operationId);
      }
      if (attempt === 1) {
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ message: "Temporary database outage" }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          results: (payload.operations || []).map((op: { operationId: string }) => ({
            operationId: op.operationId,
            outcome: "applied",
          })),
          applied: payload.operations.length,
          duplicates: 0,
          rejected: 0,
          alerts: 0,
        }),
      });
    });

    await seedSession(context);
    await context.addCookies([{ name: LOCALE_COOKIE, value: "en", url: BASE_URL }]);
    await seedPwaLocalAuth(page);

    await page.goto("/attendance");
    await expect(page.getByText(CHILDREN.data[0].name)).toBeVisible();
    await expect.poll(() => readOfflineStoreCount(page, "cached_children")).toBeGreaterThan(0);

    await context.setOffline(true);
    await page
      .getByRole("group", { name: `Attendance for ${CHILDREN.data[0].name}` })
      .getByRole("button", { name: "Absent" })
      .click();
    await expect(page.getByText("Pending sync", { exact: true })).toBeVisible();

    // Reconnect: first sync fails with 500 -> operation must stay queued & show Retry
    await context.setOffline(false);
    await expect.poll(() => attempt, { timeout: 10_000 }).toBe(1);
    await expect(page.getByTestId("online-status-bar")).toContainText("Sync failed — tap to retry");
    await expect(page.getByText("Sync failed", { exact: true }).first()).toBeVisible();

    // Click Retry -> succeeds with the EXACT same operationId UUID!
    await page.getByTestId("online-status-bar").getByRole("button", { name: "Retry" }).click();
    await expect.poll(() => attempt, { timeout: 10_000 }).toBe(2);
    expect(seenOpIds[0]).toBe(seenOpIds[1]);
    await expect(page.getByText("Pending sync", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Sync failed", { exact: true })).toHaveCount(0);
  });

  test("logout isolates offline data between User A and User B on the same browser", async ({
    page,
    context,
  }) => {
    let activeUser = USER;
    const syncCalls: unknown[] = [];

    await installApiMocks(page);
    await page.route("**/api/auth/login", async (route) => {
      const body = route.request().postDataJSON();
      if (body?.email === USER_B.email) {
        activeUser = USER_B;
      } else {
        activeUser = USER;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          accessToken: TOKEN,
          user: activeUser,
          church: { id: "church-e2e", slug: "e2e-church", name: "E2E Church" },
        }),
      });
    });
    await page.route("**/api/classes*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(activeUser.id === USER_B.id ? USER_B_CLASSES : CLASSES),
      });
    });
    await page.route("**/api/children*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(activeUser.id === USER_B.id ? USER_B_CHILDREN : CHILDREN),
      });
    });
    await page.route("**/api/attendance?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([]),
      });
    });
    await page.route("**/api/attendance/sync", async (route) => {
      syncCalls.push(route.request().postDataJSON());
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ results: [], applied: 0, duplicates: 0, rejected: 0, alerts: 0 }),
      });
    });

    await seedSession(context);
    await context.addCookies([{ name: LOCALE_COOKIE, value: "en", url: BASE_URL }]);
    await seedPwaLocalAuth(page);

    // User A visits /attendance, goes offline, queues an attendance op
    await page.goto("/attendance");
    await expect(page.getByText(CHILDREN.data[0].name)).toBeVisible();
    await expect.poll(() => readOfflineStoreCount(page, "cached_children")).toBeGreaterThan(0);

    await context.setOffline(true);
    await page
      .getByRole("group", { name: `Attendance for ${CHILDREN.data[0].name}` })
      .getByRole("button", { name: "Present" })
      .click();
    await expect(page.getByText("Pending sync", { exact: true })).toBeVisible();

    // Bring back online to log out (without hitting sync — mock intercepts or logout first!)
    // Actually pause sync by testing logout while offline/immediate click:
    // Let's block /api/attendance/sync during the moment we toggle online, or click logout directly
    // (Note: AppHeader logout navigates to /logout which needs network, so let's keep sync failing/slow or go online and click logout immediately)
    await page.getByRole("button", { name: "Account" }).click();
    await context.setOffline(false);
    await page.getByRole("button", { name: "Log out" }).click();
    await page.waitForURL((url) => url.pathname === "/" && !url.search);

    // Login as User B
    await page.locator(".ps-headerActions .ps-loginButton").click();
    await expect(page).toHaveURL(/\/login/);
    await seedSession(context);
    await page.locator("#identifier").fill(USER_B.email);
    await page.locator("#password").fill("password123");
    await page.locator('button[type="submit"]').click();
    await page.waitForURL(/\/dashboard/);

    // Clear syncCalls from User A before checking User B
    const callsBeforeUserB = syncCalls.length;
    await page.goto("/attendance");
    await expect(page.getByText("Bishoy Wagih")).toBeVisible();
    await expect(page.getByText(CHILDREN.data[0].name)).toHaveCount(0);
    await expect(page.getByText("Pending sync", { exact: true })).toHaveCount(0);
    expect(syncCalls.length).toBe(callsBeforeUserB);
  });

  test("attendance page is responsive on mobile Arabic RTL and English LTR without overflow", async ({
    browser,
  }) => {
    for (const locale of ["ar", "en"] as const) {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      });
      const page = await context.newPage();
      await installApiMocks(page);
      await page.route("**/api/children*", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(CHILDREN),
        });
      });
      await page.route("**/api/attendance?*", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify([]),
        });
      });
      await seedSession(context);
      await context.addCookies([{ name: LOCALE_COOKIE, value: locale, url: BASE_URL }]);
      await seedPwaLocalAuth(page);

      await page.goto(`${BASE_URL}/attendance`);
      await expect(page.getByText(CHILDREN.data[0].name)).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");

      await context.setOffline(true);
      await expect(page.getByTestId("online-status-bar")).toContainText(
        locale === "ar"
          ? "لا يوجد اتصال — التغييرات محفوظة محليًا"
          : "No connection — changes saved offline",
      );

      // Verify no hardcoded Arabic "دون اتصال" leaks in English mode
      if (locale === "en") {
        await expect(page.locator("main")).not.toContainText("دون اتصال");
      }

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow).toBeLessThanOrEqual(1);

      await context.close();
    }
  });
});
