import { test } from "@playwright/test";
import fs from "node:fs";
import { installApiMocks, seedLocalAuth, seedSession, BASE_URL, LOCALE_COOKIE } from "./support";

const OUT = "G:/God/mom-mary/test-results/shots";
fs.mkdirSync(OUT, { recursive: true });

for (const mode of ["normal", "christmas"] as const) {
  test(`dashboard-${mode}`, async ({ page, context }) => {
    await installApiMocks(page);
    await seedSession(context);
    await context.addCookies([{ name: LOCALE_COOKIE, value: "en", url: BASE_URL }]);
    await page.addInitScript((m) => {
      if (m === "christmas") localStorage.setItem("ss_christmas_mode", "enabled");
    }, mode);
    await seedLocalAuth(page);
    await page.setViewportSize({ width: 1672, height: 941 });
    await page.goto("/dashboard", { timeout: 180000 });
    await page.waitForTimeout(6000);
    console.log(mode, "data-christmas=", await page.locator("html").getAttribute("data-christmas"), "kpis=", await page.locator(".kpi").count());
    await page.screenshot({ path: `${OUT}/baseline-dashboard-${mode}.png`, fullPage: false });
  });
}
