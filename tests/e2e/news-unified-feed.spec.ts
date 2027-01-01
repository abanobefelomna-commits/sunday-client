import { expect, test, type Page } from "@playwright/test";
import {
  BASE_URL,
  LOCALE_COOKIE,
  ROLE_COOKIE,
  SESSION_COOKIE,
  USER,
  installApiMocks,
  seedLocalAuth,
} from "./support";

/**
 * Real-browser checks for the Unified Church Community Feed.
 *
 * One chronological list contains posts from every service the account may
 * read, each with a small source-service badge. The API is mocked so the
 * browser test is deterministic and independent of a production database.
 */

const HYDRATION_ERROR_PATTERN =
  /Minified React error #(418|419|421|422|423|425|426)\b|Hydration failed|hydration mismatch|server rendered HTML didn't match|server-rendered HTML|Text content does not match|A tree hydrated but some attributes|There was an error while hydrating|Expected server HTML to contain|Prop `[^`]+` did not match/i;

const SUNDAY = { id: "service-sunday", key: "sunday_school", name: "مدارس الأحد" };
const PREP = { id: "service-prep", key: "preparatory", name: "إعدادي" };
const SECONDARY = { id: "service-secondary", key: "secondary", name: "ثانوي" };

const FEED = {
  data: [
    {
      id: "post-secondary",
      title: "Secondary retreat",
      content: "Registration is open for the secondary retreat.",
      image: null,
      isPinned: false,
      authorName: "Secondary servant",
      authorRole: "servant",
      author: null,
      service: SECONDARY,
      createdAt: "2026-11-12T10:00:00.000Z",
      updatedAt: "2026-11-12T10:00:00.000Z",
    },
    {
      id: "post-prep",
      title: "Preparatory study night",
      content: "Bring your books to the preparatory study night.",
      image: null,
      isPinned: false,
      authorName: "Preparatory servant",
      authorRole: "servant",
      author: null,
      service: PREP,
      createdAt: "2026-11-12T09:00:00.000Z",
      updatedAt: "2026-11-12T09:00:00.000Z",
    },
    {
      id: "post-sunday",
      title: "Sunday school outing",
      content: "Photos from the Sunday school outing are here.",
      image: "/api/news/post-sunday/image",
      isPinned: false,
      authorName: "Sunday servant",
      authorRole: "servant",
      author: null,
      service: SUNDAY,
      createdAt: "2026-11-12T08:00:00.000Z",
      updatedAt: "2026-11-12T08:00:00.000Z",
    },
  ],
  total: 3,
  page: 1,
  limit: 20,
  totalPages: 1,
  publishableServices: [SUNDAY, PREP, SECONDARY],
};

const PUBLISHER = { ...USER, permissions: ["news.write"] };

function captureErrors(page: Page) {
  const capture = {
    consoleErrors: [] as string[],
    pageErrors: [] as string[],
    hydrationErrors: [] as string[],
  };
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    capture.consoleErrors.push(text);
    if (HYDRATION_ERROR_PATTERN.test(text)) capture.hydrationErrors.push(text);
  });
  page.on("pageerror", (error) => {
    capture.pageErrors.push(error.message);
    if (HYDRATION_ERROR_PATTERN.test(error.message)) capture.hydrationErrors.push(error.message);
  });
  return capture;
}

async function preparePage(page: Page) {
  await installApiMocks(page, { user: PUBLISHER });
  await page.route(/\/api\/news(\?.*)?$/, (route) => route.fulfill({ json: FEED }));
  await page.route("**/api/news/*/image*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "image/gif",
      body: Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64"),
    }),
  );
  await page.route("**/_vercel/insights/**", (route) =>
    route.fulfill({ status: 204, body: "" }),
  );
  await page.route("**/va.vercel-scripts.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
  );
}

async function setSession(page: Page, locale: "ar" | "en") {
  await page.context().addCookies([
    { name: SESSION_COOKIE, value: "1", url: BASE_URL, httpOnly: true, sameSite: "Lax" },
    { name: ROLE_COOKIE, value: "servant", url: BASE_URL, httpOnly: true, sameSite: "Lax" },
    { name: LOCALE_COOKIE, value: locale, url: BASE_URL },
  ]);
  await seedLocalAuth(page, undefined, PUBLISHER);
}

test.describe("Unified Church Community Feed", () => {
  test.use({ timezoneId: "Africa/Cairo", locale: "en-US" });

  test("shows all services in one newest-first feed with badges, media, and no errors", async ({
    page,
  }) => {
    const capture = captureErrors(page);
    await preparePage(page);
    await setSession(page, "en");

    await page.goto(`${BASE_URL}/news`, { waitUntil: "networkidle" });
    await expect(page.locator("main h1")).toContainText("News");

    // Exactly one feed list, ordered newest first across services.
    const headings = page.locator("main article h3");
    await expect(headings).toHaveText([
      "Secondary retreat",
      "Preparatory study night",
      "Sunday school outing",
    ]);

    // Each card carries its small source-service badge.
    const articles = page.locator("main article");
    const badges = page.locator('main article span[title="Post service"]');
    await expect(badges).toHaveText(["Secondary", "Preparatory", "Sunday School"]);
    await expect(articles.nth(0)).toContainText("Secondary retreat");

    // Media is rendered lazily through the existing image pipeline.
    const image = articles.nth(2).locator("img");
    await expect(image).toHaveAttribute("loading", "lazy");
    await expect(image).toHaveAttribute("decoding", "async");
    await expect(image).toHaveAttribute("src", /\/api\/news\/post-sunday\/image/);

    // The composer uses server-provided publishable services.
    await page.getByRole("button", { name: /New post/i }).click();
    const chooser = page.locator("#n_service");
    await expect(chooser).toBeVisible();
    await expect(chooser.locator("option")).toHaveText([
      "Sunday School",
      "Preparatory",
      "Secondary",
    ]);
    await chooser.selectOption("secondary");
    await expect(chooser).toHaveValue("secondary");

    expect(capture.hydrationErrors).toEqual([]);
    expect(capture.pageErrors).toEqual([]);
    expect(capture.consoleErrors).toEqual([]);
  });

  test("renders the unified Arabic RTL feed cleanly on a mobile viewport", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      locale: "ar-EG",
      timezoneId: "Africa/Cairo",
    });
    const page = await context.newPage();
    const capture = captureErrors(page);
    await preparePage(page);
    await setSession(page, "ar");

    await page.goto(`${BASE_URL}/news`, { waitUntil: "networkidle" });
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator("main article")).toHaveCount(3);
    const badges = page.locator('main article span[title="خدمة المنشور"]');
    await expect(badges).toHaveText(["ثانوي", "إعدادي", "مدارس الأحد"]);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
    expect(capture.hydrationErrors).toEqual([]);
    expect(capture.pageErrors).toEqual([]);
    expect(capture.consoleErrors).toEqual([]);
    await context.close();
  });
});
