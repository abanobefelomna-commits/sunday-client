import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import {
  BASE_URL,
  LOCALE_COOKIE,
  installApiMocks,
  seedLocalAuth,
  seedSession,
} from "./support";

const routes = [
  "/dashboard",
  "/children",
  "/children/child-1",
  "/attendance",
  "/servants",
  "/servants/attendance",
  "/classes",
  "/classes/class-1",
  "/classes/class-1/library",
  "/classes/class-1/problems",
  "/follow-ups",
  "/follow-ups/follow-up-1",
  "/analytics",
  "/friday-prep",
  "/promotion",
  "/news",
  "/notifications",
  "/synaxarium",
  "/assistant",
  "/activities",
  "/profile",
  "/class-problems",
  "/settings/seasonal-theme",
  "/app",
  "/offline",
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
  "/verify-otp",
] as const;

const viewports = [
  { name: "390", width: 390, height: 844 },
  { name: "768", width: 768, height: 1024 },
  { name: "1280", width: 1280, height: 900 },
] as const;

const outputDirectory = path.resolve(process.cwd(), "docs/internal/evidence/xmas-ref");

test.use({ serviceWorkers: "block" });

test("capture RTL Christmas reference evidence for app routes", async ({ page, context, browser }) => {
  test.setTimeout(900_000);
  fs.mkdirSync(outputDirectory, { recursive: true });

  await installApiMocks(page);
  await seedSession(context);
  await context.addCookies([
    { name: LOCALE_COOKIE, value: "ar", url: BASE_URL },
  ]);
  await page.addInitScript(() => {
    localStorage.setItem("ss_christmas_mode", "enabled");
    localStorage.setItem("sunday-school-locale", "ar");
  });
  await seedLocalAuth(page);
  await page.emulateMedia({ reducedMotion: "reduce" });

  const appRoutes = routes.filter((route) => ![
    "/login", "/register", "/forgot-password", "/reset-password", "/verify-email", "/verify-otp",
  ].includes(route));
  const authRoutes = routes.filter((route) => !appRoutes.includes(route));

  const capture = async (capturePage: typeof page, paths: readonly string[]) => {
    for (const viewport of viewports) {
      await capturePage.setViewportSize({ width: viewport.width, height: viewport.height });
      for (const theme of ["light", "dark"] as const) {
        for (const route of paths) {
          await capturePage.goto(route, { waitUntil: "domcontentloaded", timeout: 30_000 });
          await capturePage.evaluate((value) => {
            localStorage.setItem("ss_theme", value);
            document.documentElement.setAttribute("data-theme", value);
          }, theme);
          await capturePage.waitForTimeout(200);
          await expect(capturePage.locator("html")).toHaveAttribute("dir", "rtl");
          await expect(capturePage.locator("html")).toHaveAttribute("data-christmas", "true");
          if (viewport.width === 390) {
            const overflow = await capturePage.evaluate(
              () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
            );
            expect(overflow, `${route} should not overflow at 390px`).toBe(false);
          }

          const slug = route.replace(/^\//, "").replaceAll("/", "--") || "home";
          const fileName = `${slug}-${viewport.name}-${theme}-rtl.jpg`;
          await capturePage.screenshot({
            path: path.join(outputDirectory, fileName),
            type: "jpeg",
            quality: 52,
            animations: "disabled",
          });
        }
      }
    }
  };

  await capture(page, appRoutes);

  const authContext = await browser.newContext({
    baseURL: BASE_URL,
    serviceWorkers: "block",
  });
  const authPage = await authContext.newPage();
  await installApiMocks(authPage);
  await authContext.addCookies([
    { name: LOCALE_COOKIE, value: "ar", url: BASE_URL },
  ]);
  await authPage.addInitScript(() => {
    localStorage.setItem("ss_christmas_mode", "enabled");
    localStorage.setItem("sunday-school-locale", "ar");
  });
  await authPage.emulateMedia({ reducedMotion: "reduce" });
  await capture(authPage, authRoutes);
  await authContext.close();
});
