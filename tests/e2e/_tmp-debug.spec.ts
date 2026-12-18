import { test } from "@playwright/test";
import { installApiMocks, seedLocalAuth, seedSession, BASE_URL, LOCALE_COOKIE } from "./support";
test("debug dashboard", async ({ page, context }) => {
  page.on("response", (r) => { if (r.url().includes("/dashboard") || r.url().includes("_next/static/chunks")) console.log("RESP", r.status(), r.url().slice(0,130)); });
  page.on("requestfailed", (r) => console.log("FAIL", r.url().slice(0,130), r.failure()?.errorText));
  page.on("pageerror", (e) => console.log("PAGEERROR", e.message.slice(0,500)));
  await installApiMocks(page);
  await seedSession(context);
  await context.addCookies([{ name: LOCALE_COOKIE, value: "en", url: BASE_URL }]);
  await seedLocalAuth(page);
  await page.goto("/dashboard", { timeout: 180000 });
  await page.waitForTimeout(4000);
  console.log("TOKEN", await page.evaluate(() => localStorage.getItem("ss_token")));
});
