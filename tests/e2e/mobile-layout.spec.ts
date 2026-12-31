import { expect, test } from "@playwright/test";
import {
  BASE_URL,
  LOCALE_COOKIE,
  SERVANTS,
  installApiMocks,
  seedLocalAuth,
  seedSession,
} from "./support";

const AUTHENTICATED_PAGES = [
  "/dashboard",
  "/today",
  "/children",
  "/classes",
  "/attendance",
  "/servants",
  "/follow-ups",
  "/analytics",
];

const WIDTHS = [320, 360, 390, 430, 768];

async function seedArabicSession(
  page: import("@playwright/test").Page,
  context: import("@playwright/test").BrowserContext,
  path: string,
) {
  await installApiMocks(page);
  await seedLocalAuth(page);
  await seedSession(context);
  await context.addCookies([
    { name: LOCALE_COOKIE, value: "ar", url: BASE_URL, sameSite: "Lax" },
  ]);
  await page.goto(path);
}

for (const width of WIDTHS) {
  test(`authenticated pages do not scroll horizontally at ${width}px`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await seedArabicSession(page, context, "/dashboard");

    for (const path of AUTHENTICATED_PAGES) {
      await page.goto(path);
      await expect(page.locator(".ab")).toBeVisible();

      const metrics = await page.evaluate(() => ({
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
      }));

      expect(
        metrics.scrollWidth,
        `${path} overflows the ${width}px viewport`,
      ).toBeLessThanOrEqual(metrics.clientWidth);
    }
  });
}

test("secondary header controls stay reachable from the account menu on phones", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await seedArabicSession(page, context, "/dashboard");

  await expect(page.locator(".header-locale-toggle")).toBeHidden();
  await expect(page.locator(".header-theme-toggle")).toBeHidden();

  await page.locator(".av").click();
  const menu = page.locator('[role="menu"]').last();
  await expect(menu).toBeVisible();
  await expect(menu.getByText("English", { exact: true })).toBeVisible();
  await expect(
    menu.getByText("الوضع الداكن", { exact: true }),
  ).toBeVisible();
});

test("a failed servant directory offers a retry that re-requests the API", async ({
  page,
  context,
}) => {
  await installApiMocks(page);

  let requests = 0;
  await page.route("**/api/servants**", async (route) => {
    requests += 1;
    if (requests === 1) {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ message: "تعذر تحميل قائمة الخدام" }),
      });
      return;
    }
    await route.fulfill({ json: SERVANTS });
  });

  await seedLocalAuth(page);
  await seedSession(context);
  await context.addCookies([
    { name: LOCALE_COOKIE, value: "ar", url: BASE_URL, sameSite: "Lax" },
  ]);
  await page.goto("/servants");

  const notice = page.getByTestId("offline-data-notice");
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("تعذر تحميل قائمة الخدام");
  expect(requests).toBe(1);

  await notice.getByRole("button").click();

  await expect(page.getByText("Mina Samy")).toBeVisible();
  expect(requests).toBeGreaterThanOrEqual(2);
});

test("a servant without a contact grant never renders phone or email", async ({
  page,
  context,
}) => {
  await installApiMocks(page);
  await page.route("**/api/servants**", async (route) => {
    await route.fulfill({
      json: {
        data: [
          {
            id: "servant-1",
            name: "Mina Samy",
            role: "خادم",
            avatar: null,
            classes: [],
            // A compromised/misconfigured server response must still not be
            // rendered by the ordinary servant UI.
            phone: "01000000000",
            email: "mina@example.test",
          },
        ],
        total: 1,
      },
    });
  });

  await seedLocalAuth(page);
  await seedSession(context);
  await context.addCookies([
    { name: LOCALE_COOKIE, value: "ar", url: BASE_URL, sameSite: "Lax" },
  ]);
  await page.goto("/servants");

  await expect(page.getByText("Mina Samy")).toBeVisible();
  await expect(page.getByText("01000000000")).toHaveCount(0);
  await expect(page.getByText("mina@example.test")).toHaveCount(0);
});
