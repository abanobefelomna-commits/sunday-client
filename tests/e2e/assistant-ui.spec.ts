import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import {
  BASE_URL,
  LOCALE_COOKIE,
  installApiMocks,
  seedLocalAuth,
  seedSession,
} from "./support";

/**
 * Assistant UI: real interaction against the real page. Only `/api/**` is
 * mocked (the same harness as the other e2e specs), so no database, provider
 * key or seeded data is needed.
 *
 * Run after `npm run build`:  npx playwright test tests/e2e/assistant-ui.spec.ts
 */

const SECRET_MODEL_NAME = "SECRET-MODEL-NAME";
const SECRET_PROVIDER = "SECRET-PROVIDER";
const SECRET_API_ID = "secret-api-model-id";

const MODELS = {
  defaultModelId: "e2e-model",
  models: [
    {
      id: "e2e-model",
      name: SECRET_MODEL_NAME,
      providerName: SECRET_PROVIDER,
      apiModelId: SECRET_API_ID,
      category: "General",
      status: "live",
      isRecommended: true,
      description: "desc",
      descriptionAr: "وصف",
      capabilities: { supportsVision: true, supportsFiles: true, contextWindow: 128000 },
    },
  ],
};

function sse(parts: string[], tokens = 9) {
  return (
    parts.map((p) => `data: ${JSON.stringify({ contentDelta: p })}\n\n`).join("") +
    `data: ${JSON.stringify({ usage: { totalTokens: tokens } })}\n\n` +
    "data: [DONE]\n\n"
  );
}

type ChatMock = {
  requests: Array<{ modelId?: string; messages?: Array<{ role: string; content: string }> }>;
};

/** Mocks the model list and the streaming chat endpoint. */
async function mockAi(
  page: Page,
  options: {
    reply?: string[];
    delayMs?: number;
    /** Respond with an error for the first N chat requests. */
    failFirst?: number;
  } = {},
): Promise<ChatMock> {
  const state: ChatMock = { requests: [] };
  let calls = 0;

  await page.route("**/api/ai/models", (route) =>
    route.fulfill({ json: MODELS }),
  );

  await page.route("**/api/ai/chat", async (route) => {
    calls += 1;
    state.requests.push(route.request().postDataJSON());
    if (options.delayMs) await new Promise((r) => setTimeout(r, options.delayMs));
    try {
      if (calls <= (options.failFirst ?? 0)) {
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ message: "boom-from-server" }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body: sse(options.reply ?? ["مرحبًا ", "**بك** في المساعد."]),
      });
    } catch {
      // The page aborted the request (the Stop button); nothing to answer.
    }
  });

  return state;
}

async function openAssistant(
  page: Page,
  context: BrowserContext,
  locale: "ar" | "en" = "ar",
  mock: Parameters<typeof mockAi>[1] = {},
) {
  await installApiMocks(page);
  const chat = await mockAi(page, mock);
  await seedLocalAuth(page);
  await seedSession(context);
  await context.addCookies([{ name: LOCALE_COOKIE, value: locale, url: BASE_URL, sameSite: "Lax" }]);
  // Wait for the (hidden) default model to load so the first send is deterministic.
  const modelsLoaded = page.waitForResponse((r) => r.url().includes("/api/ai/models"));
  await page.goto("/assistant");
  await modelsLoaded;
  await expect(page.getByTestId("asst-input")).toBeVisible();
  return chat;
}

async function noHorizontalOverflow(page: Page, label: string) {
  const metrics = await page.evaluate(() => {
    const scroll = document.querySelector<HTMLElement>('[data-testid="asst-scroll"]');
    return {
      docClient: document.documentElement.clientWidth,
      docScroll: document.documentElement.scrollWidth,
      areaClient: scroll?.clientWidth ?? 0,
      areaScroll: scroll?.scrollWidth ?? 0,
    };
  });
  expect(metrics.docScroll, `${label}: document overflows`).toBeLessThanOrEqual(metrics.docClient);
  expect(metrics.areaScroll, `${label}: chat area overflows`).toBeLessThanOrEqual(metrics.areaClient);
}

const MOBILE = {
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 3,
} as const;

test.describe("assistant on phones (full screen)", () => {
  test.use(MOBILE);

  test("hides the bottom navigation, shows a simple header, and never exposes models", async ({
    page,
    context,
  }) => {
    await openAssistant(page, context);

    // Full screen: no bottom bar, no app header, a simple header with Menu.
    await expect(page.locator(".tb2")).toBeHidden();
    await expect(page.locator(".ab")).toBeHidden();
    await expect(page.getByTestId("asst-menu-button")).toBeVisible();

    // No model selector, provider names or model ids anywhere in the page.
    await expect(page.locator('[aria-haspopup="listbox"]')).toHaveCount(0);
    await expect(page.locator(".model-selector-container")).toHaveCount(0);
    const text = await page.locator("body").innerText();
    for (const secret of [SECRET_MODEL_NAME, SECRET_PROVIDER, SECRET_API_ID]) {
      expect(text).not.toContain(secret);
    }

    await noHorizontalOverflow(page, "empty state");
  });

  test("the drawer opens from the start edge (right in RTL), lists the app links and closes", async ({
    page,
    context,
  }) => {
    await openAssistant(page, context, "ar");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");

    const drawer = page.getByTestId("asst-drawer");
    await expect(drawer).toBeHidden();

    await page.getByTestId("asst-menu-button").click();
    await expect(drawer).toBeVisible();
    await expect(page.getByTestId("asst-menu-button")).toHaveAttribute("aria-expanded", "true");

    // Slides in from the right edge in RTL.
    await expect
      .poll(async () => {
        const box = await drawer.boundingBox();
        return box ? Math.round(box.x + box.width) : -1;
      })
      .toBe(MOBILE.viewport.width);

    // The links come from the app navigation, not a copy of it.
    for (const href of ["/dashboard", "/children", "/attendance", "/assistant", "/profile"]) {
      await expect(drawer.locator(`a[href="${href}"]`)).toHaveCount(1);
    }
    await expect(drawer.locator('a[href="/assistant"]')).toHaveAttribute("aria-current", "page");

    // Escape closes it.
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();

    // So does tapping the backdrop.
    await page.getByTestId("asst-menu-button").click();
    await expect(drawer).toBeVisible();
    await page.getByTestId("asst-drawer-backdrop").click({ position: { x: 20, y: 400 } });
    await expect(drawer).toBeHidden();
  });

  test("in English (LTR) the drawer opens from the left", async ({ page, context }) => {
    await openAssistant(page, context, "en");
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");

    await page.getByTestId("asst-menu-button").click();
    const drawer = page.getByTestId("asst-drawer");
    await expect(drawer).toBeVisible();
    await expect
      .poll(async () => Math.round((await drawer.boundingBox())?.x ?? -999))
      .toBe(0);
  });

  test("navigating away brings the bottom navigation back, and only there", async ({
    page,
    context,
  }) => {
    await openAssistant(page, context);
    await expect(page.locator(".tb2")).toBeHidden();

    await page.getByTestId("asst-menu-button").click();
    await page.getByTestId("asst-drawer").locator('a[href="/dashboard"]').click();
    await page.waitForURL(/\/dashboard/);

    // Next keeps the previous route mounted but hidden (cacheComponents), so
    // count only what is actually visible on the new page.
    await expect(page.locator(".tb2:visible")).toHaveCount(1);
    await expect(page.locator(".ab:visible")).toHaveCount(1);
    await expect(page.getByTestId("asst-shell")).toBeHidden();

    // The page is scrollable again (the assistant locks scrolling only on itself,
    // and the lock must not outlive the route that is now hidden).
    const overflow = await page.evaluate(() => ({
      html: getComputedStyle(document.documentElement).overflowY,
      body: getComputedStyle(document.body).overflowY,
    }));
    expect(overflow.html).not.toBe("hidden");
    expect(overflow.body).not.toBe("hidden");

    // Other pages keep their own bottom navigation too.
    await page.goto("/children");
    await expect(page.locator(".tb2")).toBeVisible();
  });

  test("the composer grows with the text, caps its height, and shrinks back", async ({
    page,
    context,
  }) => {
    await openAssistant(page, context);
    const input = page.getByTestId("asst-input");

    const height = async () => Math.round((await input.boundingBox())?.height ?? 0);
    const base = await height();
    expect(base).toBeGreaterThanOrEqual(40);

    await input.fill("سطر واحد");
    expect(await height()).toBe(base);

    await input.fill(["سطر 1", "سطر 2", "سطر 3"].join("\n"));
    const three = await height();
    expect(three).toBeGreaterThan(base);

    await input.fill(Array.from({ length: 14 }, (_, i) => `سطر ${i + 1}`).join("\n"));
    const capped = await height();
    expect(capped).toBeLessThanOrEqual(160);
    expect(capped).toBeGreaterThanOrEqual(three);
    // Past the cap the field scrolls inside itself instead of growing.
    const scrolls = await input.evaluate((el) => el.scrollHeight > el.clientHeight);
    expect(scrolls).toBe(true);

    await input.fill("");
    expect(await height()).toBe(base);

    // The send button is disabled when empty and ready when there is text.
    await expect(page.getByTestId("asst-send")).toBeDisabled();
    await input.fill("نص");
    await expect(page.getByTestId("asst-send")).toBeEnabled();
  });

  test("typing with a smaller (keyboard-sized) viewport keeps the composer and send button visible", async ({
    page,
    context,
  }) => {
    await openAssistant(page, context);
    const input = page.getByTestId("asst-input");
    await input.tap();
    await input.fill("رسالة طويلة\nسطر ثانٍ\nسطر ثالث");

    // Emulate the keyboard by shrinking the viewport to about half the height.
    const small = { width: MOBILE.viewport.width, height: 430 };
    await page.setViewportSize(small);

    await expect
      .poll(async () => {
        const box = await page.getByTestId("asst-composer").boundingBox();
        return box ? Math.round(box.y + box.height) : 9999;
      })
      .toBeLessThanOrEqual(small.height);

    const send = await page.getByTestId("asst-send").boundingBox();
    expect(send).not.toBeNull();
    expect(send!.y + send!.height).toBeLessThanOrEqual(small.height);
    expect(send!.y).toBeGreaterThanOrEqual(0);
    await noHorizontalOverflow(page, "small viewport");
  });

  test("sends a message, streams the reply, and keeps the last message above the composer", async ({
    page,
    context,
  }) => {
    const chat = await openAssistant(page, context);

    // Fill the history so the list scrolls, then check the latest turn.
    for (let i = 1; i <= 4; i += 1) {
      await page.getByTestId("asst-input").fill(`سؤال رقم ${i}`);
      await page.getByTestId("asst-send").click();
      await expect(page.getByTestId("asst-msg-assistant")).toHaveCount(i);
      await expect(page.getByTestId("asst-send")).toBeVisible(); // generation finished
    }

    // The request carries the hidden default model id and the conversation.
    expect(chat.requests).toHaveLength(4);
    expect(chat.requests[0].modelId).toBe("e2e-model");
    expect(chat.requests[3].messages?.at(-1)).toMatchObject({ role: "user", content: "سؤال رقم 4" });
    expect(chat.requests[3].messages?.length).toBe(7); // 3 earlier turns (6) + the new question

    const users = page.getByTestId("asst-msg-user");
    const replies = page.getByTestId("asst-msg-assistant");
    await expect(users).toHaveCount(4);
    await expect(replies.last()).toContainText("مرحبًا");
    await expect(replies.last().locator("strong")).toHaveText("بك"); // Markdown rendered
    await expect(page.getByTestId("asst-input")).toHaveValue("");

    // The last reply is fully visible above the composer.
    const last = await replies.last().boundingBox();
    const composer = await page.getByTestId("asst-composer").boundingBox();
    expect(last).not.toBeNull();
    expect(composer).not.toBeNull();
    expect(last!.y + last!.height).toBeLessThanOrEqual(composer!.y + 1);

    // Conversation history survives a reload (same tab session).
    await page.reload();
    await expect(page.getByTestId("asst-msg-user")).toHaveCount(4);

    await noHorizontalOverflow(page, "conversation");
  });

  test("shows loading, lets the user stop, and recovers from an error with retry", async ({
    page,
    context,
  }) => {
    // Slow stream: the stop button and typing dots are visible meanwhile.
    await openAssistant(page, context, "ar", { delayMs: 1500 });
    await page.getByTestId("asst-input").fill("سؤال بطيء");
    await page.getByTestId("asst-send").click();

    await expect(page.getByTestId("asst-typing")).toBeVisible();
    await expect(page.getByTestId("asst-stop")).toBeVisible();
    await page.getByTestId("asst-stop").click();
    await expect(page.getByTestId("asst-send")).toBeVisible();
    // Stopping before any text arrived leaves no empty reply bubble behind.
    await expect(page.getByTestId("asst-msg-assistant")).toHaveCount(0);
  });

  test("an API error is shown inline with a working retry", async ({ page, context }) => {
    const chat = await openAssistant(page, context, "ar", { failFirst: 1 });
    await page.getByTestId("asst-input").fill("سؤال سيفشل");
    await page.getByTestId("asst-send").click();

    const error = page.getByTestId("asst-error");
    await expect(error).toBeVisible();
    await expect(error).toContainText("boom-from-server");

    await error.getByRole("button").click();
    await expect(page.getByTestId("asst-error")).toHaveCount(0);
    await expect(page.getByTestId("asst-msg-assistant").last()).toContainText("مرحبًا");
    expect(chat.requests).toHaveLength(2);
    // The retry replaces the failed turn instead of duplicating the question.
    await expect(page.getByTestId("asst-msg-user")).toHaveCount(1);
    // The failed turn is not sent back to the model as context.
    expect(chat.requests[1].messages).toEqual([{ role: "user", content: "سؤال سيفشل" }]);
  });
});

test.describe("assistant on small screens at several widths", () => {
  for (const width of [320, 360, 430, 768]) {
    test(`no horizontal overflow at ${width}px, with a long unbroken message`, async ({
      page,
      context,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await openAssistant(page, context, "ar", {
        reply: ["x".repeat(160), "\n\n```\n", "const veryLongLine = '", "y".repeat(200), "';\n```"],
      });
      await noHorizontalOverflow(page, `${width}px empty`);

      await page.getByTestId("asst-input").fill("z".repeat(200));
      await page.getByTestId("asst-send").click();
      await expect(page.getByTestId("asst-msg-assistant")).toHaveCount(1);
      await expect(page.getByTestId("asst-send")).toBeVisible();
      await noHorizontalOverflow(page, `${width}px conversation`);
      await expect(page.locator(".tb2")).toBeHidden();
    });
  }
});

test.describe("assistant on desktop", () => {
  test.use({ viewport: { width: 1366, height: 900 } });

  test("keeps the app header and side rail with a comfortable centered column", async ({
    page,
    context,
  }) => {
    await openAssistant(page, context);

    // The normal desktop chrome stays; the phone header and drawer do not.
    await expect(page.locator(".ab")).toBeVisible();
    await expect(page.locator(".tb2")).toBeVisible();
    const rail = await page.locator(".tb2").boundingBox();
    expect(rail!.width).toBeGreaterThan(200); // side rail, not a bottom bar
    await expect(page.getByTestId("asst-menu-button")).toBeHidden();

    await expect(page.locator('[aria-haspopup="listbox"]')).toHaveCount(0);

    await page.getByTestId("asst-input").fill("سؤال على سطح المكتب");
    await page.getByTestId("asst-send").click();
    await expect(page.getByTestId("asst-msg-assistant")).toHaveCount(1);
    await expect(page.getByTestId("asst-send")).toBeVisible();

    // Messages and the composer stay in a readable column, not full width.
    const composer = await page.getByTestId("asst-composer").boundingBox();
    expect(composer!.width).toBeLessThanOrEqual(762);
    const bubble = await page.getByTestId("asst-msg-user").boundingBox();
    expect(bubble!.width).toBeLessThanOrEqual(762);
    // The column does not run underneath the side rail.
    const dir = await page.evaluate(() => document.documentElement.dir);
    if (dir === "rtl") {
      expect(composer!.x + composer!.width).toBeLessThanOrEqual(rail!.x - 8);
    } else {
      expect(composer!.x).toBeGreaterThanOrEqual(rail!.x + rail!.width + 8);
    }

    await noHorizontalOverflow(page, "desktop");
  });

  test("works left-to-right in English", async ({ page, context }) => {
    await openAssistant(page, context, "en");
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");

    const input = page.getByTestId("asst-input");
    await input.fill("Plan a lesson about the Good Samaritan");
    // Enter sends on desktop; Shift+Enter adds a line.
    await input.press("Shift+Enter");
    await input.type("second line");
    await expect(input).toHaveValue(/\nsecond line$/);
    await input.press("Enter");

    await expect(page.getByTestId("asst-msg-user")).toHaveCount(1);
    await expect(page.getByTestId("asst-msg-assistant")).toHaveCount(1);
    await expect(input).toHaveValue("");

    // The user's bubble sits on the end (right) side in LTR.
    const bubble = await page.getByTestId("asst-msg-user").boundingBox();
    const composer = await page.getByTestId("asst-composer").boundingBox();
    expect(bubble!.x + bubble!.width).toBeGreaterThan(composer!.x + composer!.width - 40);
    await noHorizontalOverflow(page, "desktop ltr");
  });
});
