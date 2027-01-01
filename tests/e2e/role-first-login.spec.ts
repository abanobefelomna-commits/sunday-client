import { expect, test, type Page } from "@playwright/test";
import {
  BASE_URL,
  LOCALE_COOKIE,
  ROLE_COOKIE,
  SESSION_COOKIE,
  installApiMocks,
  seedSession,
  type MockRoleOption,
} from "./support";

/**
 * Role-first sign-in: Login -> Role -> Service (only when needed) -> Dashboard.
 *
 * The real login page, proxy, role screen and cookies are exercised in a real
 * browser. Only `/api/**` is mocked, with the same rules the server enforces:
 * a priest never sees the service screen, other roles choose among exactly the
 * services authorised for that role.
 */

const HYDRATION_ERROR_PATTERN =
  /Minified React error #(418|419|421|422|423|425|426)\b|Hydration failed|hydration mismatch|server rendered HTML didn't match|server-rendered HTML|Text content does not match|A tree hydrated but some attributes|There was an error while hydrating|Expected server HTML to contain|Prop `[^`]+` did not match/i;

const SUNDAY = { id: "svc-sun", key: "sunday_school", name: "مدارس الأحد" };
const PREP = { id: "svc-prep", key: "preparatory", name: "إعدادي" };

const PRIEST: MockRoleOption = { role: "priest", services: [], requiresServiceSelection: false };
const ADMIN_TWO: MockRoleOption = {
  role: "admin",
  services: [SUNDAY, PREP],
  requiresServiceSelection: true,
};
const SERVANT_TWO: MockRoleOption = {
  role: "servant",
  services: [SUNDAY, PREP],
  requiresServiceSelection: true,
};

function captureErrors(page: Page) {
  const hydrationErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() !== "error" && message.type() !== "warning") return;
    if (HYDRATION_ERROR_PATTERN.test(message.text())) hydrationErrors.push(message.text());
  });
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
    if (HYDRATION_ERROR_PATTERN.test(error.message)) hydrationErrors.push(error.message);
  });
  return { hydrationErrors, pageErrors };
}

async function prepare(
  page: Page,
  roles: MockRoleOption[],
  selections: Array<{ role?: string; serviceKey?: string }>,
) {
  await installApiMocks(page, {
    roles,
    onSelectRole: (body) => selections.push(body),
  });
  await page.route("**/_vercel/insights/**", (route) => route.fulfill({ status: 204, body: "" }));
  await page.route("**/va.vercel-scripts.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
  );
  await page.route("**/api/seasonal/christmas-trial", (route) =>
    route.fulfill({
      json: {
        enabled: false,
        configured: true,
        startAt: null,
        expiresAt: null,
        serverNow: new Date().toISOString(),
        lockedOut: false,
      },
    }),
  );
}

/** Signs in through the real form and stops on the role screen. */
async function signInToRoleScreen(page: Page) {
  await page.context().clearCookies();
  await page.context().addCookies([{ name: LOCALE_COOKIE, value: "en", url: BASE_URL }]);
  await page.goto(`${BASE_URL}/login`);
  // The routing cookie is added after the login page rendered, as the proxy
  // would otherwise bounce a signed-in visitor away from /login.
  await seedSession(page.context(), { withRole: false });
  await page.locator("#identifier").fill("mina@example.test");
  await page.locator("#password").fill("password123");
  await page.locator('button[type="submit"]').click();
  await page.waitForURL(/\/select-role/);
  await expect(page.locator('[data-testid="role-list"]')).toBeVisible();
}

test.describe("role-first sign-in", () => {
  test.use({ timezoneId: "Africa/Cairo", locale: "en-US" });

  test("a priest-only account sees the role screen first and enters the church dashboard with no service step", async ({
    page,
  }) => {
    const capture = captureErrors(page);
    const selections: Array<{ role?: string; serviceKey?: string }> = [];
    await prepare(page, [PRIEST], selections);

    await signInToRoleScreen(page);
    await expect(page.locator("[data-role]")).toHaveCount(1);
    await expect(page.locator('[data-role="priest"]')).toBeVisible();

    await page.locator('[data-role="priest"]').click();
    await page.waitForURL(/\/dashboard/);

    // No service was asked for, sent or stored.
    expect(selections).toEqual([{ role: "priest" }]);
    await expect(page.locator('[data-testid="service-list"]')).toHaveCount(0);

    expect(capture.hydrationErrors).toEqual([]);
    expect(capture.pageErrors).toEqual([]);
  });

  test("an administrator picks the role, then only the services that role administers", async ({
    page,
  }) => {
    const capture = captureErrors(page);
    const selections: Array<{ role?: string; serviceKey?: string }> = [];
    await prepare(page, [ADMIN_TWO], selections);

    await signInToRoleScreen(page);
    await page.locator('[data-role="admin"]').click();

    const services = page.locator('[data-testid="service-list"] [data-service]');
    await expect(services).toHaveCount(2);
    await expect(services.nth(0)).toHaveAttribute("data-service", "sunday_school");
    await expect(services.nth(1)).toHaveAttribute("data-service", "preparatory");
    // The secondary service is not authorised for this role and is not offered.
    await expect(page.locator('[data-service="secondary"]')).toHaveCount(0);

    await page.locator('[data-service="preparatory"]').click();
    await page.waitForURL(/\/dashboard/);
    expect(selections).toEqual([{ role: "admin", serviceKey: "preparatory" }]);

    expect(capture.hydrationErrors).toEqual([]);
    expect(capture.pageErrors).toEqual([]);
  });

  test("a servant in two services chooses between exactly those two", async ({ page }) => {
    const capture = captureErrors(page);
    const selections: Array<{ role?: string; serviceKey?: string }> = [];
    await prepare(page, [SERVANT_TWO], selections);

    await signInToRoleScreen(page);
    await page.locator('[data-role="servant"]').click();

    await expect(page.locator('[data-testid="service-list"] [data-service]')).toHaveCount(2);
    await page.locator('[data-service="sunday_school"]').click();
    await page.waitForURL(/\/dashboard/);
    expect(selections).toEqual([{ role: "servant", serviceKey: "sunday_school" }]);

    expect(capture.hydrationErrors).toEqual([]);
    expect(capture.pageErrors).toEqual([]);
  });

  test("priest + servant: the priest skips the service step, the servant must choose a service", async ({
    page,
  }) => {
    const capture = captureErrors(page);
    const selections: Array<{ role?: string; serviceKey?: string }> = [];
    await prepare(page, [PRIEST, SERVANT_TWO], selections);

    await signInToRoleScreen(page);
    await expect(page.locator("[data-role]")).toHaveCount(2);

    // Priest: straight to the church dashboard.
    await page.locator('[data-role="priest"]').click();
    await page.waitForURL(/\/dashboard/);
    expect(selections).toEqual([{ role: "priest" }]);

    // Switching role is a deliberate step through the role screen.
    await page.goto(`${BASE_URL}/select-role`);
    await expect(page.locator('[data-testid="role-list"]')).toBeVisible();
    await page.locator('[data-role="servant"]').click();
    await expect(page.locator('[data-testid="service-list"] [data-service]')).toHaveCount(2);

    // "Back" returns to the roles without choosing anything.
    await page.getByRole("button", { name: "Back" }).click();
    await expect(page.locator('[data-testid="role-list"]')).toBeVisible();
    expect(selections).toHaveLength(1);

    expect(capture.hydrationErrors).toEqual([]);
    expect(capture.pageErrors).toEqual([]);
  });

  test("a signed-in visitor without a chosen role is sent to the role screen and keeps their destination", async ({
    page,
    context,
  }) => {
    await prepare(page, [SERVANT_TWO], []);
    await context.addCookies([
      { name: SESSION_COOKIE, value: "1", url: BASE_URL, httpOnly: true, sameSite: "Lax" },
      { name: LOCALE_COOKIE, value: "en", url: BASE_URL },
    ]);

    await page.goto(`${BASE_URL}/classes?view=grid`);
    await expect(page).toHaveURL(/\/select-role\?next=/);
    expect(new URL(page.url()).searchParams.get("next")).toBe("/classes?view=grid");

    // With a role chosen the same page opens normally.
    await context.addCookies([
      { name: ROLE_COOKIE, value: "servant", url: BASE_URL, httpOnly: true, sameSite: "Lax" },
    ]);
    await page.goto(`${BASE_URL}/classes?view=grid`);
    await expect(page).toHaveURL(/\/classes\?view=grid$/);
  });
});
