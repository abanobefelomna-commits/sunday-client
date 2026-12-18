import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { BASE_URL, LOCALE_COOKIE, USER, installApiMocks, seedLocalAuth, seedSession } from "./support";

const evidenceDirectory = path.resolve(process.cwd(), "docs/internal/evidence/christmas-trial");
const visualRoutes = [
  "/dashboard",
  "/children",
  "/children/child-1",
  "/servants",
  "/classes",
  "/classes/class-1",
  "/attendance",
  "/analytics",
] as const;

const schedule = (now: number, expiresAt: number, enabled: boolean) => ({
  enabled,
  configured: true,
  startAt: new Date(expiresAt - 86_400_000).toISOString(),
  expiresAt: new Date(expiresAt).toISOString(),
  serverNow: new Date(now).toISOString(),
  lockedOut: !enabled && now >= expiresAt,
});

test.describe("scheduled Christmas mode", () => {
  test.beforeEach(async ({ page }) => {
    await installApiMocks(page);
    await page.route("**/api/seasonal/christmas-trial", (route) =>
      route.fulfill({ json: schedule(Date.now(), Date.now() + 86_400_000, false) }),
    );
  });

  test("normal login and public pages have no seasonal toggle or root state", async ({ page }) => {
    await page.goto("/login");
    await expect(page.locator("html")).not.toHaveAttribute("data-christmas", "true");
    await expect(page.locator(".christmas-mode-toggle")).toHaveCount(0);
    await page.goto("/");
    await expect(page.locator("html")).not.toHaveAttribute("data-christmas", "true");
  });

  test("the same server schedule applies across navigation and no longer applies after expiry", async ({ page, context }) => {
    fs.mkdirSync(evidenceDirectory, { recursive: true });
    await seedSession(context);
    await context.addCookies([{ name: LOCALE_COOKIE, value: "en", url: BASE_URL }]);
    await seedLocalAuth(page, "e2e-admin-token", { ...USER, role: "admin" });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1672, height: 941 });
    let expiresAt = Date.now() + 86_400_000;
    let enabled = true;
    await page.unroute("**/api/seasonal/christmas-trial");
    await page.route("**/api/seasonal/christmas-trial", (route) => {
      const now = Date.now();
      return route.fulfill({ json: schedule(now, expiresAt, enabled && now < expiresAt) });
    });

    for (const route of visualRoutes) {
      await page.goto(route);
      await expect(page.locator("html")).toHaveAttribute("data-christmas", "true");
      await expect(page.locator("main")).toBeVisible();
      if (route === "/dashboard") {
        await expect(page.locator(".kpi-grid .kpi")).toHaveCount(4);
      }
      const name = route.slice(1).replaceAll("/", "-");
      await page.screenshot({
        path: path.join(evidenceDirectory, `${name}-on-1672x941.jpg`),
        type: "jpeg",
        quality: 82,
        animations: "disabled",
      });
    }

    await page.goto("/dashboard");
    await page.locator(".header-locale-toggle").click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.locator(".header-theme-toggle").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.locator(".header-theme-toggle").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      for (const route of ["/dashboard", "/children", "/attendance", "/classes"] as const) {
        await page.goto(route);
        await expect(page.locator("html")).toHaveAttribute("data-christmas", "true");
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
        );
        expect(overflow, `${route} overflows at ${width}px`).toBe(false);
      }
    }

    expiresAt = Date.now() + 1_500;
    await page.setViewportSize({ width: 1672, height: 941 });
    await page.goto("/dashboard");
    await expect(page.locator("html")).toHaveAttribute("data-christmas", "true");
    await expect(page.locator("html")).not.toHaveAttribute("data-christmas", "true", { timeout: 5_000 });

    await page.locator(".header-locale-toggle").click();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    enabled = false;
    expiresAt = Date.now() - 1;
    for (const route of visualRoutes) {
      await page.goto(route);
      await expect(page.locator("html")).not.toHaveAttribute("data-christmas", "true");
      await expect(page.locator("main")).toBeVisible();
      const name = route.slice(1).replaceAll("/", "-");
      await page.screenshot({
        path: path.join(evidenceDirectory, `${name}-off-1672x941.jpg`),
        type: "jpeg",
        quality: 82,
        animations: "disabled",
      });
    }
  });
});
