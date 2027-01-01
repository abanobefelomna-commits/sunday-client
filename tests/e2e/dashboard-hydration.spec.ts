import { expect, test, type Page } from "@playwright/test";
import {
  BASE_URL,
  LOCALE_COOKIE,
  ROLE_COOKIE,
  SESSION_COOKIE,
  installApiMocks,
  seedLocalAuth,
} from "./support";

/**
 * Real-browser hydration regression coverage for /dashboard.
 *
 * The production build must be running (see playwright.config.ts). Every
 * network dependency is mocked with deterministic test-only data and Vercel
 * Analytics is stubbed locally so any remaining console/page error is a real
 * application failure rather than local analytics noise.
 */

const HYDRATION_ERROR_PATTERN =
  /Minified React error #(418|419|421|422|423|425|426)\b|Hydration failed|hydration mismatch|server rendered HTML didn't match|server-rendered HTML|Text content does not match|A tree hydrated but some attributes|There was an error while hydrating|Expected server HTML to contain|Prop `[^`]+` did not match/i;

interface ErrorCapture {
  consoleErrors: string[];
  consoleWarnings: string[];
  pageErrors: string[];
  hydrationErrors: string[];
}

function captureBrowserErrors(page: Page): ErrorCapture {
  const capture: ErrorCapture = {
    consoleErrors: [],
    consoleWarnings: [],
    pageErrors: [],
    hydrationErrors: [],
  };

  page.on("console", (message) => {
    const text = message.text();
    if (message.type() === "error") {
      capture.consoleErrors.push(text);
      if (HYDRATION_ERROR_PATTERN.test(text)) capture.hydrationErrors.push(text);
    } else if (message.type() === "warning") {
      capture.consoleWarnings.push(text);
      if (HYDRATION_ERROR_PATTERN.test(text)) capture.hydrationErrors.push(text);
    }
  });

  page.on("pageerror", (error) => {
    const text = error.message;
    capture.pageErrors.push(text);
    if (HYDRATION_ERROR_PATTERN.test(text)) capture.hydrationErrors.push(text);
  });

  return capture;
}

function expectNoBrowserErrors(capture: ErrorCapture, phase: string) {
  expect(capture.hydrationErrors, `hydration errors during ${phase}`).toEqual([]);
  expect(capture.pageErrors, `page errors during ${phase}`).toEqual([]);
  expect(capture.consoleErrors, `console errors during ${phase}`).toEqual([]);
}

async function stubAnalytics(page: Page) {
  await page.route("**/_vercel/insights/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith(".js")) {
      return route.fulfill({
        status: 200,
        contentType: "application/javascript",
        body: "",
      });
    }
    return route.fulfill({ status: 204, body: "" });
  });
  await page.route("**/va.vercel-scripts.com/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/javascript",
      body: "",
    }),
  );
}

async function expectHydratedDashboard(page: Page, locale: "ar" | "en") {
  await expect(page.locator("main.dashboard-page")).toBeVisible();
  const heading = page.locator("main.dashboard-page h1").first();
  await expect(heading).toBeVisible();
  await expect(heading).toContainText("Mina Samy");

  // The pre-hydration deterministic placeholder must be replaced with the
  // visitor's local greeting after mount.
  const fallbackTitle = locale === "ar" ? "أهلاً يا Mina Samy" : "Welcome, Mina Samy";
  await expect(heading).not.toHaveText(fallbackTitle);

  // The subtitle date must be rendered with the browser's local timezone.
  const subtitle = page.locator("main.dashboard-page .page-head p").first();
  await expect(subtitle).toBeVisible();
  const dateTag = locale === "ar" ? "ar-EG" : "en-US";
  const expectedDate = await page.evaluate((tag) => {
    return new Intl.DateTimeFormat(tag, {
      weekday: "long",
      day: "numeric",
      month: "long",
    }).format(new Date());
  }, dateTag);
  await expect(subtitle).toContainText(expectedDate);

  // Tenant-scoped identity loads after hydration from the mocked API.
  await expect(page.locator("main.dashboard-page .church-identity")).toContainText("E2E Church");
}

async function verifyDashboardFlow(page: Page, locale: "ar" | "en") {
  const capture = captureBrowserErrors(page);
  await stubAnalytics(page);
  await installApiMocks(page);

  await page.route("**/api/seasonal/christmas-trial", (route) =>
    route.fulfill({
      json: {
        enabled: false,
        configured: true,
        startAt: null,
        expiresAt: null,
        serverNow: new Date().toISOString(),
        lockedOut: false,
      },
    }),
  );

  await page.context().addCookies([
    { name: SESSION_COOKIE, value: "1", url: BASE_URL, httpOnly: true, sameSite: "Lax" },
    { name: ROLE_COOKIE, value: "servant", url: BASE_URL, httpOnly: true, sameSite: "Lax" },
    { name: LOCALE_COOKIE, value: locale, url: BASE_URL },
  ]);
  await seedLocalAuth(page);

  await page.goto(`${BASE_URL}/dashboard`, { waitUntil: "networkidle" });
  await expectHydratedDashboard(page, locale);
  expectNoBrowserErrors(capture, "initial load");

  // Reloading must re-hydrate cleanly against a fresh SSR response.
  await page.reload({ waitUntil: "networkidle" });
  await expectHydratedDashboard(page, locale);
  expectNoBrowserErrors(capture, "reload");

  // Client-side navigation away and back must not introduce runtime or
  // hydration failures.
  await page.locator('a[href="/children"]:visible').first().click();
  await expect(page).toHaveURL(/\/children$/);
  await expect(page.locator("main.dashboard-page")).toBeHidden();
  await expect(page.locator("main.pg:not(.dashboard-page)")).toBeVisible();

  await page.locator('a[href="/dashboard"]:visible').first().click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expectHydratedDashboard(page, locale);
  expectNoBrowserErrors(capture, "client navigation");
}

test.describe("dashboard hydration — Arabic (UTC+14)", () => {
  test.use({
    timezoneId: "Pacific/Kiritimati",
    locale: "ar-EG",
    viewport: { width: 390, height: 844 },
  });

  test("hydrates cleanly with Arabic locale on a mobile viewport", async ({ page }) => {
    await verifyDashboardFlow(page, "ar");
  });
});

test.describe("dashboard hydration — English (UTC-10)", () => {
  test.use({
    timezoneId: "Pacific/Honolulu",
    locale: "en-US",
  });

  test("hydrates cleanly with English locale on a desktop viewport", async ({ page }) => {
    await verifyDashboardFlow(page, "en");
  });
});
