import { expect, test } from "@playwright/test";
import { installApiMocks, seedLocalAuth, seedSession } from "./support";

test.describe("Christmas mode", () => {
  test.beforeEach(async ({ page }) => {
    await installApiMocks(page);
  });

  test("manual toggle is available on login, persists locally, and never applies to public landing", async ({
    page,
  }) => {
    await page.goto("/login");
    const toggle = page.locator(".christmas-mode-toggle--login");
    await expect(toggle).toBeVisible();
    await expect(page.locator("html")).not.toHaveAttribute("data-christmas", "true");

    await toggle.click();
    await expect(page.locator("html")).toHaveAttribute("data-christmas", "true");
    await expect(page.locator(".christmas-mode-toggle--login")).toHaveClass(/is-active/);

    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-christmas", "true");

    await page.goto("/");
    await expect(page.locator("html")).not.toHaveAttribute("data-christmas", "true");

    await page.goto("/login");
    await expect(page.locator("html")).toHaveAttribute("data-christmas", "true");
    await page.locator(".christmas-mode-toggle--login").click();
    await expect(page.locator("html")).not.toHaveAttribute("data-christmas", "true");
  });

  test("sidebar toggle works on the authenticated dashboard", async ({
    page,
    context,
  }) => {
    await seedSession(context);
    await seedLocalAuth(page);
    await page.goto("/dashboard");
    await expect(page.locator(".pg")).toBeVisible();

    const toggle = page.locator(".christmas-mode-toggle--sidebar");
    await expect(toggle).toBeVisible();
    await toggle.click();
    await expect(page.locator("html")).toHaveAttribute("data-christmas", "true");
  });

  test("church policy off hides the toggle and overrides a stored local preference", async ({
    page,
  }) => {
    await page.route("**/api/public/seasonal-theme", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ christmasMode: "off" }),
      });
    });
    await page.addInitScript(() => {
      window.localStorage.setItem("ss_christmas_mode", "enabled");
    });

    await page.goto("/login");
    await expect(page.locator(".christmas-mode-toggle--login")).toHaveCount(0);
    await expect(page.locator("html")).not.toHaveAttribute("data-christmas", "true");
  });
});
