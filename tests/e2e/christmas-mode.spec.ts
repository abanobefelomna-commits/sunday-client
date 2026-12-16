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

  test("starts normal, keeps an explicit choice across client navigation, and resets on reload", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("ss_christmas_mode", "enabled");
    });
    await page.goto("/login");

    const toggle = page.locator(".christmas-mode-toggle--login");
    const originalBackground = await page.locator(".auth-page").evaluate(
      (element) => getComputedStyle(element).backgroundImage,
    );

    await expect(page.locator("#identifier")).toBeVisible();
    await expect(page.locator("html")).not.toHaveAttribute("data-christmas");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");

    await toggle.click();
    await expect(page.locator("html")).toHaveAttribute("data-christmas", "true");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
<<<<<<< HEAD
    await expect(page.locator("[data-christmas-login]")).toBeVisible();
    await expect(page.locator(".auth-page")).toHaveCount(0);
=======
    const christmasBackground = await page.locator(".auth-page").evaluate(
      (element) => getComputedStyle(element).backgroundImage,
    );
    expect(christmasBackground).not.toBe(originalBackground);
>>>>>>> 6b59bb1 (feat: complete Christmas mode UI and functionality)

    await toggle.click();
    await expect(page.locator("html")).not.toHaveAttribute("data-christmas");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
<<<<<<< HEAD
    await expect(page.locator("[data-christmas-login]")).toHaveCount(0);
    await expect(page.locator(".auth-page")).toBeVisible();
=======
>>>>>>> 6b59bb1 (feat: complete Christmas mode UI and functionality)
    const restoredBackground = await page.locator(".auth-page").evaluate(
      (element) => getComputedStyle(element).backgroundImage,
    );
    expect(restoredBackground).toBe(originalBackground);

    await toggle.click();
    await expect(page.locator("html")).toHaveAttribute("data-christmas", "true");
<<<<<<< HEAD
    await expect(page.locator("[data-christmas-login]")).toBeVisible();
    await page.locator('[data-christmas-login] a[href="/"]').first().click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator(".ps-publicSite")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-christmas", "true");

    await page.locator('.ps-publicSite a[href="/churches"]').first().click();
=======
    await page.locator('a[href="/register"]').first().click();
    await expect(page).toHaveURL(/\/register(?:\?.*)?$/);
    const registrationPage = page.locator(".auth-page").first();
    await expect(registrationPage).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-christmas", "true");

    await registrationPage.locator('a[href="/churches"]').first().click();
>>>>>>> 6b59bb1 (feat: complete Christmas mode UI and functionality)
    await expect(page).toHaveURL(/\/churches$/);
    await expect(page.locator(".pf-flowSite")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-christmas", "true");

    await page.reload();
    await expect(page.locator("html")).not.toHaveAttribute("data-christmas");
    await expect
      .poll(() => page.evaluate(() => window.localStorage.getItem("ss_christmas_mode")))
      .toBe("enabled");

    await page.goto("/login");
    await expect(page.locator("html")).not.toHaveAttribute("data-christmas");
    await expect(page.locator(".christmas-mode-toggle--login")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  test("starts the authenticated dashboard in normal mode, including after reload", async ({
    page,
    context,
  }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("ss_christmas_mode", "enabled");
    });
    await seedSession(context);
    await seedLocalAuth(page);
    await page.goto("/dashboard");

    await expect(page.locator(".pg")).toBeVisible();
    await expect(page.locator("html")).not.toHaveAttribute("data-christmas");
    const toggle = page.locator(".christmas-mode-toggle--sidebar");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");

    await page.reload();
    await expect(page.locator("html")).not.toHaveAttribute("data-christmas");
    await expect(page.locator(".christmas-mode-toggle--sidebar")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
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
    await expect(page.locator("html")).not.toHaveAttribute("data-christmas");
    const toggle = page.locator(".christmas-mode-toggle--login");
    await expect(toggle).toHaveAttribute("aria-label", "تفعيل وضع عيد الميلاد 🎄");
    await toggle.click();
    await expect(page.locator("html")).toHaveAttribute("data-christmas", "true");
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

  test("keeps normal and Christmas layouts usable at desktop, tablet, and mobile widths", async ({
    page,
  }) => {
    for (const width of [1280, 768, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/login");
      await expect(page.locator("html")).not.toHaveAttribute("data-christmas");
      await expect(page.locator(".auth-page")).toBeVisible();

      const toggle = page.locator(".christmas-mode-toggle--login");
      await toggle.click();
      await expect(page.locator("html")).toHaveAttribute("data-christmas", "true");
<<<<<<< HEAD
      await expect(page.locator("[data-christmas-login]")).toBeVisible();
=======
>>>>>>> 6b59bb1 (feat: complete Christmas mode UI and functionality)
      let dimensions = await page.evaluate(() => ({
        viewport: window.innerWidth,
        document: document.documentElement.scrollWidth,
      }));
      expect(dimensions.document).toBeLessThanOrEqual(dimensions.viewport);

      await toggle.click();
      await expect(page.locator("html")).not.toHaveAttribute("data-christmas");
<<<<<<< HEAD
      await expect(page.locator(".auth-page")).toBeVisible();
=======
>>>>>>> 6b59bb1 (feat: complete Christmas mode UI and functionality)
      dimensions = await page.evaluate(() => ({
        viewport: window.innerWidth,
        document: document.documentElement.scrollWidth,
      }));
      expect(dimensions.document).toBeLessThanOrEqual(dimensions.viewport);

      await page.goto("/register");
      await expect(page.locator(".auth-page")).toBeVisible();
      await expect(page.locator("html")).not.toHaveAttribute("data-christmas");
      await page.goto("/churches");
      await expect(page.locator(".pf-flowSite")).toBeVisible();
      await expect(page.locator("html")).not.toHaveAttribute("data-christmas");
      dimensions = await page.evaluate(() => ({
        viewport: window.innerWidth,
        document: document.documentElement.scrollWidth,
      }));
      expect(dimensions.document).toBeLessThanOrEqual(dimensions.viewport);
    }
  });

  test("does not enable Christmas mode on logout from a normal-mode dashboard", async ({
    page,
    context,
  }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("ss_christmas_mode", "enabled");
    });
    await seedSession(context);
    await seedLocalAuth(page);
    await page.goto("/profile");

    await expect(page.locator("html")).not.toHaveAttribute("data-christmas");
    const toggle = page.locator(".christmas-mode-toggle--sidebar");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await page.getByRole("button", { name: "Account" }).click();
    await page.getByRole("button", { name: "Log out" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator("html")).not.toHaveAttribute("data-christmas");
  });
});
