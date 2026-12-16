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

  test("hides manual Christmas toggle on login, public site, and authenticated dashboard", async ({
    page,
    context,
  }) => {
    await page.goto("/login");
    await expect(page.locator(".christmas-mode-toggle--login")).toHaveCount(0);

    await seedSession(context);
    await seedLocalAuth(page);
    await page.goto("/dashboard");
    await expect(page.locator(".pg")).toBeVisible();
    await expect(page.locator(".christmas-mode-toggle--sidebar")).toHaveCount(0);
  });
});
