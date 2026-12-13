import { expect, test } from "@playwright/test";
import {
  BASE_URL,
  LOCALE_COOKIE,
  installApiMocks,
  seedLocalAuth,
  seedSession,
} from "./support";

test.describe("Christmas mode", () => {
  test.beforeEach(async ({ page }) => {
    await installApiMocks(page);
  });

  test("toggles the existing login theme and persists across refreshes and routes", async ({
    page,
  }) => {
    await page.goto("/login");
    const toggle = page.locator(".christmas-mode-toggle--login");
    const originalBackground = await page.locator(".auth-page").evaluate(
      (element) => getComputedStyle(element).backgroundImage,
    );

    await expect(page.locator("#identifier")).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await toggle.click();
    await expect(page.locator("html")).toHaveAttribute("data-christmas", "true");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect
      .poll(() =>
        page.evaluate(() => window.localStorage.getItem("ss_christmas_mode")),
      )
      .toBe("enabled");

    const christmasBackground = await page.locator(".auth-page").evaluate(
      (element) => getComputedStyle(element).backgroundImage,
    );
    expect(christmasBackground).not.toBe(originalBackground);

    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-christmas", "true");
    await page.goto("/register");
    await expect(page.locator("html")).toHaveAttribute("data-christmas", "true");
    await page.goto("/forgot-password");
    await expect(page.locator("html")).toHaveAttribute("data-christmas", "true");

    await page.goto("/login");
    await page.locator(".christmas-mode-toggle--login").click();
    await expect(page.locator("html")).not.toHaveAttribute("data-christmas");
    await expect
      .poll(() =>
        page.evaluate(() => window.localStorage.getItem("ss_christmas_mode")),
      )
      .toBe("disabled");

    const restoredBackground = await page.locator(".auth-page").evaluate(
      (element) => getComputedStyle(element).backgroundImage,
    );
    expect(restoredBackground).toBe(originalBackground);
  });

  test("uses Arabic labels and keeps the toggle usable on a narrow RTL screen", async ({
    page,
    context,
  }) => {
    await context.addCookies([
      { name: LOCALE_COOKIE, value: "ar", url: BASE_URL },
    ]);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/login");

    await expect(page.locator("html")).toHaveAttribute("lang", "ar");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    const toggle = page.locator(".christmas-mode-toggle--login");
    await expect(toggle).toHaveAttribute("aria-label", "تفعيل وضع عيد الميلاد 🎄");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(toggle).toHaveAttribute("aria-label", "إيقاف وضع عيد الميلاد");

    const layout = await page.evaluate(() => ({
      viewportWidth: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      toggleWidth: document.querySelector(".christmas-mode-toggle--login")?.getBoundingClientRect().width ?? 0,
    }));
    expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewportWidth);
    expect(layout.toggleWidth).toBeGreaterThanOrEqual(36);
  });

  test("keeps public pages available with Christmas styling at desktop, tablet, and mobile widths", async ({
    page,
  }) => {
    await page.goto("/");
    await page.evaluate(() => window.localStorage.setItem("ss_christmas_mode", "enabled"));
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.reload();
    await expect(page.locator(".ps-publicSite")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-christmas", "true");

    for (const [path, selector] of [
      ["/register", ".auth-page"],
      ["/churches", ".pf-flowSite"],
    ]) {
      for (const width of [768, 390]) {
        await page.setViewportSize({ width, height: 844 });
        await page.goto(path);
        await expect(page.locator(selector)).toBeVisible();
        await expect(page.locator("html")).toHaveAttribute("data-christmas", "true");
        const dimensions = await page.evaluate(() => ({
          viewport: window.innerWidth,
          document: document.documentElement.scrollWidth,
        }));
        expect(dimensions.document).toBeLessThanOrEqual(dimensions.viewport);
      }
    }
  });

  test("keeps the saved visual preference when the existing logout flow clears auth", async ({
    page,
    context,
  }) => {
    await seedSession(context);
    await seedLocalAuth(page);
    await page.goto("/profile");

    const toggle = page.locator(".christmas-mode-toggle--sidebar");
    await expect(toggle).toBeVisible();
    await toggle.click();
    await expect(page.locator("html")).toHaveAttribute("data-christmas", "true");

    await page.getByRole("button", { name: "Account" }).click();
    await page.getByRole("button", { name: "Log out" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator("html")).toHaveAttribute("data-christmas", "true");
    await expect
      .poll(() =>
        page.evaluate(() => window.localStorage.getItem("ss_christmas_mode")),
      )
      .toBe("enabled");
  });
});
