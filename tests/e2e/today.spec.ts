import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import {
  BASE_URL,
  LOCALE_COOKIE,
  ROLE_COOKIE,
  SESSION_COOKIE,
  TODAY,
  installApiMocks,
  seedLocalAuth,
} from "./support";

const AVATAR_DATA_URI =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='44' height='44'%3E%3Crect width='44' height='44' fill='%23c9d6ff'/%3E%3C/svg%3E";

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

async function openToday(
  page: Page,
  context: BrowserContext,
  locale: "ar" | "en",
  today: unknown = TODAY,
) {
  await stubAnalytics(page);
  await installApiMocks(page, { today });
  await context.addCookies([
    { name: SESSION_COOKIE, value: "1", url: BASE_URL, httpOnly: true, sameSite: "Lax" },
    { name: ROLE_COOKIE, value: "servant", url: BASE_URL, httpOnly: true, sameSite: "Lax" },
    { name: LOCALE_COOKIE, value: locale, url: BASE_URL },
  ]);
  await seedLocalAuth(page);
  await page.goto(`${BASE_URL}/today`, { waitUntil: "networkidle" });
}

test.describe("today overview", () => {
  test("shows four real cards and separate children/servant sections", async ({
    page,
    context,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await openToday(page, context, "en");

    await expect(page.getByTestId("today-children-present-count")).toHaveText("17");
    await expect(page.getByTestId("today-children-absent-count")).toHaveText("2");
    await expect(page.getByTestId("today-servants-present-count")).toHaveText("8");
    await expect(page.getByTestId("today-servants-absent-count")).toHaveText("1");

    const childrenSection = page.getByTestId("today-children-absentees");
    const servantsSection = page.getByTestId("today-servants-absentees");
    await expect(childrenSection).toBeVisible();
    await expect(servantsSection).toBeVisible();
    await expect(childrenSection.getByRole("heading", { name: "Children absent today" })).toBeVisible();
    await expect(servantsSection.getByRole("heading", { name: "Servants absent today" })).toBeVisible();

    const childrenFirst = await page.evaluate(() => {
      const children = document.querySelector('[data-testid="today-children-absentees"]');
      const servants = document.querySelector('[data-testid="today-servants-absentees"]');
      if (!children || !servants) return false;
      return (
        (children.compareDocumentPosition(servants) &
          Node.DOCUMENT_POSITION_FOLLOWING) !==
        0
      );
    });
    expect(childrenFirst).toBe(true);

    const childRows = page.getByTestId("today-absent-child-row");
    await expect(childRows).toHaveCount(2);
    await expect(childRows.first()).toContainText("Mariam Adel Ibrahim Hanna");
    await expect(childRows.first()).toContainText("First Grade");
    await expect(childRows.first()).toContainText("Absent");
    await expect(childRows.first().locator('a[href^="https://wa.me/201000000001"]')).toBeVisible();

    const servantRows = page.getByTestId("today-absent-servant-row");
    await expect(servantRows).toHaveCount(1);
    await expect(servantRows.first()).toContainText("Boutros Emad");
    await expect(servantRows.first()).toContainText("Second Grade");
    await expect(servantRows.first()).toContainText("Absent");

    await expect(page.getByTestId("today-all-clear")).toHaveCount(0);
    await expect(page.getByTestId("today-no-records")).toHaveCount(0);
    await expect(page.getByTestId("today-permission")).toHaveCount(0);
    await expect(page.getByTestId("today-error")).toHaveCount(0);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("renders Arabic RTL headings and counts on a mobile viewport", async ({
    page,
    context,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.setViewportSize({ width: 390, height: 844 });
    await openToday(page, context, "ar");

    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { name: "الأطفال الغائبون اليوم" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "الخدام الغائبون اليوم" })).toBeVisible();

    const arabicNumber = (value: number) => new Intl.NumberFormat("ar-EG").format(value);
    await expect(page.getByTestId("today-children-present-count")).toHaveText(
      arabicNumber(17),
    );
    await expect(page.getByTestId("today-children-absent-count")).toHaveText(
      arabicNumber(2),
    );
    await expect(page.getByTestId("today-servants-present-count")).toHaveText(
      arabicNumber(8),
    );
    await expect(page.getByTestId("today-servants-absent-count")).toHaveText(
      arabicNumber(1),
    );

    const childrenTop = await page
      .getByTestId("today-children-absentees")
      .evaluate((element) => element.getBoundingClientRect().top);
    const servantsTop = await page
      .getByTestId("today-servants-absentees")
      .evaluate((element) => element.getBoundingClientRect().top);
    expect(childrenTop).toBeLessThan(servantsTop);

    await expect(page.getByTestId("today-absent-child-row").first()).toContainText("غائب");
    await expect(page.getByTestId("today-absent-servant-row").first()).toContainText("غائب");

    const metrics = await page.evaluate(() => ({
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
    }));
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);

    await page.reload({ waitUntil: "networkidle" });
    await expect(page.getByTestId("today-children-present-count")).toHaveText(
      arabicNumber(17),
    );
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("shows positive empty states and the calm all-clear banner", async ({
    page,
    context,
  }) => {
    await openToday(page, context, "en", {
      ...TODAY,
      attendanceSummary: { present: 19, absent: 0, late: 1, excused: 0, recorded: 19 },
      todayAbsent: [],
      servantAttendanceSummary: { present: 10, absent: 0, late: 0, excused: 0, recorded: 10 },
      todayAbsentServants: [],
    });

    await expect(page.getByTestId("today-all-clear")).toBeVisible();
    await expect(page.getByTestId("today-all-clear")).toContainText("no absences");
    await expect(page.getByTestId("today-empty-children")).toContainText(
      "No absences today — every child is here!",
    );
    await expect(page.getByTestId("today-empty-servants")).toContainText(
      "No absences today — every servant is here!",
    );
    await expect(page.getByTestId("today-absent-child-row")).toHaveCount(0);
    await expect(page.getByTestId("today-absent-servant-row")).toHaveCount(0);
    await expect(page.getByTestId("today-no-records")).toHaveCount(0);
  });

  test("explains when no attendance has been recorded yet", async ({ page, context }) => {
    const zero = { present: 0, absent: 0, late: 0, excused: 0, recorded: 0 };
    await openToday(page, context, "en", {
      ...TODAY,
      attendanceSummary: zero,
      todayAbsent: [],
      servantAttendanceSummary: zero,
      todayAbsentServants: [],
    });

    const notice = page.getByTestId("today-no-records");
    await expect(notice).toBeVisible();
    await expect(notice).toContainText("Attendance hasn't been recorded yet today");
    await expect(page.getByTestId("today-all-clear")).toHaveCount(0);

    await expect(page.getByTestId("today-empty-children")).toContainText(
      "No children recorded absent today",
    );
    await expect(page.getByTestId("today-empty-servants")).toContainText(
      "No servants recorded absent today",
    );
    await expect(
      page.getByTestId("today-empty-children").locator('a[href="/attendance"]'),
    ).toBeVisible();
    await expect(
      page.getByTestId("today-empty-servants").locator('a[href="/servants/attendance"]'),
    ).toBeVisible();
  });

  test("shows a permission panel only when neither summary is available", async ({
    page,
    context,
  }) => {
    await openToday(page, context, "en", {
      ...TODAY,
      attendanceSummary: null,
      todayAbsent: [],
      servantAttendanceSummary: null,
      todayAbsentServants: [],
    });

    await expect(page.getByTestId("today-permission")).toBeVisible();
    await expect(page.getByTestId("today-summary")).toHaveCount(0);
    await expect(page.getByTestId("today-children-absentees")).toHaveCount(0);
    await expect(page.getByTestId("today-servants-absentees")).toHaveCount(0);
  });

  test("keeps child sections when only the servant summary is unavailable", async ({
    page,
    context,
  }) => {
    await openToday(page, context, "en", {
      ...TODAY,
      servantAttendanceSummary: null,
      todayAbsentServants: [],
    });

    await expect(page.getByTestId("today-children-present-count")).toHaveText("17");
    await expect(page.getByTestId("today-children-absentees")).toBeVisible();
    await expect(page.getByTestId("today-servants-present-count")).toHaveCount(0);
    await expect(page.getByTestId("today-servants-absentees")).toHaveCount(0);
    await expect(page.getByTestId("today-permission")).toHaveCount(0);
  });

  test("renders photo avatars when available and initials as fallback", async ({
    page,
    context,
  }) => {
    await openToday(page, context, "en", {
      ...TODAY,
      todayAbsent: [
        { ...TODAY.todayAbsent[0], avatar: AVATAR_DATA_URI, hasAvatar: true },
        TODAY.todayAbsent[1],
      ],
    });

    const rows = page.getByTestId("today-absent-child-row");
    await expect(rows.nth(0).locator("img")).toBeVisible();
    await expect(rows.nth(1).locator("img")).toHaveCount(0);
    await expect(rows.nth(1).locator(".avatar-md")).toContainText("Y");
  });

  test("recovers from a failed load through the retry button", async ({ page, context }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubAnalytics(page);
    await installApiMocks(page);
    let requests = 0;
    await page.route("**/api/today", async (route) => {
      requests += 1;
      if (requests === 1) {
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ message: "تعذر تحميل شاشة النهارده" }),
        });
        return;
      }
      await route.fulfill({ json: TODAY });
    });
    await context.addCookies([
      { name: SESSION_COOKIE, value: "1", url: BASE_URL, httpOnly: true, sameSite: "Lax" },
      { name: ROLE_COOKIE, value: "servant", url: BASE_URL, httpOnly: true, sameSite: "Lax" },
      { name: LOCALE_COOKIE, value: "ar", url: BASE_URL },
    ]);
    await seedLocalAuth(page);
    await page.goto(`${BASE_URL}/today`, { waitUntil: "networkidle" });

    const errorPanel = page.getByTestId("today-error");
    await expect(errorPanel).toBeVisible();
    await expect(page.getByText("تعذر تحميل بيانات النهاردة")).toBeVisible();

    await errorPanel.getByRole("button").click();
    await expect(page.getByTestId("today-children-absent-count")).toBeVisible();
    expect(requests).toBeGreaterThanOrEqual(2);
  });
});
