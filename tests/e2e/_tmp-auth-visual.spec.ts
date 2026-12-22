import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import { installApiMocks, BASE_URL, LOCALE_COOKIE } from "./support";

const OUT = "C:/Users/DELL/AppData/Local/Temp/opencode/auth-visual";
fs.mkdirSync(OUT, { recursive: true });

const CHURCH = { slug: "st-mary", name: "St. Mary Coptic Orthodox Church" };
const DESKTOP = ["1920x1080", "1440x900", "1280x800", "1280x720", "1024x768"];
const ALL = [...DESKTOP, "768x1024", "390x844", "360x800"];
const AR_WIDTHS = ["1440x900", "1024x768", "768x1024", "390x844", "360x800"];

const json = (body: unknown, status = 200) => ({
  status,
  contentType: "application/json",
  body: JSON.stringify(body),
});

function parseSize(s: string): { width: number; height: number } {
  const [width, height] = s.split("x").map(Number);
  return { width, height };
}

test.describe.configure({ mode: "serial" });
test.setTimeout(600_000);

let pageErrors: string[] = [];
let consoleErrors: string[] = [];
const findings: Record<string, unknown> = {};

test.beforeEach(async ({ page, context }) => {
  await context.addCookies([{ name: LOCALE_COOKIE, value: "en", url: BASE_URL }]);
  pageErrors = [];
  consoleErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    const loc = msg.location()?.url ?? "";
    if (/_next\/hmr|WebSocket connection to 'ws:\/\/127\.0\.0\.1/.test(text)) return;
    if (loc.includes("/_vercel/insights") || text.includes("/_vercel/insights")) return;
    consoleErrors.push(text);
  });
});

async function mockAuth(page: Page, opts: { emailAvailable?: boolean } = {}) {
  await installApiMocks(page);
  await page.route("**/api/public/church-context", (r) => r.fulfill(json({ church: CHURCH })));
  await page.route("**/api/public/church-code/lookup", (r) =>
    r.fulfill(json({ church: CHURCH })),
  );
  await page.route("**/api/public/church-classes*", (r) =>
    r.fulfill(
      json({
        data: [
          {
            id: "class-1",
            name: "Grade 1 – St. George",
            grade: "first",
            serviceId: "svc-1",
            serviceKey: "sunday-school",
          },
          {
            id: "class-6",
            name: "Grade 6 – General",
            grade: "general",
            serviceId: "svc-1",
            serviceKey: "sunday-school",
          },
          {
            id: "class-2",
            name: "Grade 2 – St. Mark",
            grade: "second",
            serviceId: "svc-1",
            serviceKey: "sunday-school",
          },
        ],
        services: [{ id: "svc-1", key: "sunday-school", name: "Sunday School" }],
      }),
    ),
  );
  await page.route("**/api/auth/email-delivery-status", (r) =>
    r.fulfill(json({ available: opts.emailAvailable !== false })),
  );
  await page.route("**/api/auth/forgot-password", (r) => r.fulfill(json({ message: "ok" })));
  await page.route("**/api/auth/reset-password", (r) => r.fulfill(json({ message: "ok" })));
  await page.route("**/api/auth/church-code", (r) =>
    r.fulfill(json({ church: CHURCH, registration: { purpose: "registration", role: "admin" } })),
  );
}

async function settle(page: Page) {
  await page.waitForSelector(".auth-screens");
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.waitForTimeout(950);
}

async function collectMetrics(page: Page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const de = document.documentElement;
    const visible = (el: Element): boolean => {
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) {
        return false;
      }
      const r = el.getBoundingClientRect();
      return r.width > 0.5 && r.height > 0.5;
    };
    const rect = (sel: string) => {
      const el = document.querySelector(sel);
      if (!el || !visible(el)) return null;
      const r = el.getBoundingClientRect();
      return {
        top: Math.round(r.top * 10) / 10,
        bottom: Math.round(r.bottom * 10) / 10,
        left: Math.round(r.left * 10) / 10,
        right: Math.round(r.right * 10) / 10,
        width: Math.round(r.width * 10) / 10,
        height: Math.round(r.height * 10) / 10,
      };
    };

    const offenders: string[] = [];
    let maxRight = 0;
    let minLeft = vw;
    for (const el of Array.from(document.querySelectorAll(".auth-screens *"))) {
      if (el.closest("nextjs-portal")) continue;
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      maxRight = Math.max(maxRight, r.right);
      minLeft = Math.min(minLeft, r.left);
      if (r.right > vw + 1.5 || r.left < -1.5) {
        const cs = getComputedStyle(el);
        if (cs.position === "fixed") continue;
        offenders.push(
          `${el.tagName.toLowerCase()}.${String(typeof el.className === "string" ? el.className : "").split(" ").slice(0, 2).join(".")}[${Math.round(r.left)}..${Math.round(r.right)}]`,
        );
      }
    }

    const ids = Array.from(document.querySelectorAll("[id]")).map((el) => el.id);
    const dupIds = Array.from(new Set(ids.filter((id, i) => ids.indexOf(id) !== i)));

    const unlabeled = Array.from(
      document.querySelectorAll("input:not([type=hidden]):not([type=checkbox]), select, textarea"),
    )
      .filter(visible)
      .filter((el) => {
        if (el.getAttribute("aria-label") || el.getAttribute("aria-labelledby")) return false;
        const id = el.id;
        return !(id && document.querySelector(`label[for="${CSS.escape(id)}"]`));
      })
      .map((el) => el.id || el.getAttribute("name") || el.outerHTML.slice(0, 80));

    const smallTargets: string[] = [];
    for (const el of Array.from(document.querySelectorAll(".auth-screens button, .auth-screens a"))) {
      if (el.closest("nextjs-portal")) continue;
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      const inline = el.closest("p") !== null;
      if (!inline && (r.height < 32 || r.width < 32)) {
        smallTargets.push(
          `${el.tagName.toLowerCase()}.${String(typeof el.className === "string" ? el.className : "").split(" ").slice(0, 2).join(".")} ${Math.round(r.width)}x${Math.round(r.height)}`,
        );
      }
    }

    const grid = document.querySelector(".auth-fieldGrid");
    let gridInfo: unknown = null;
    if (grid) {
      const cs = getComputedStyle(grid);
      const cols = cs.gridTemplateColumns.split(" ").filter(Boolean);
      const children = Array.from(grid.children)
        .filter((el) => visible(el))
        .map((el) => {
          const r = el.getBoundingClientRect();
          const input = el.matches("input,select") ? el : el.querySelector("input,select");
          return {
            id: input?.id ?? el.className,
            top: Math.round(r.top),
            left: Math.round(r.left),
            right: Math.round(r.right),
            width: Math.round(r.width),
            cls: el.className,
          };
        });
      gridInfo = {
        columns: cols.length,
        template: cs.gridTemplateColumns,
        gap: cs.columnGap,
        children,
      };
    }

    const anim = (sel: string) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const cs = getComputedStyle(el);
      return {
        name: cs.animationName,
        duration: cs.animationDuration,
        delay: cs.animationDelay,
        iterations: cs.animationIterationCount,
        fill: cs.animationFillMode,
        opacity: cs.opacity,
        transform: cs.transform,
      };
    };

    return {
      viewport: { vw, vh },
      dir: de.dir,
      lang: de.lang,
      scrollWidth: de.scrollWidth,
      scrollHeight: de.scrollHeight,
      bodyScrollWidth: document.body.scrollWidth,
      hasHorizontalOverflow: de.scrollWidth > vw,
      verticalOverflowPx: de.scrollHeight - vh,
      maxRight: Math.round(maxRight * 10) / 10,
      minLeft: Math.round(minLeft * 10) / 10,
      offenders,
      dupIds,
      unlabeled,
      smallTargets,
      rects: {
        mobileHeader: rect(".auth-mobileHeader"),
        mobileFooter: rect(".auth-mobileFooter"),
        brand: rect(".auth-brandPanel"),
        form: rect(".auth-formCard"),
        cardTop: rect(".auth-cardTop"),
        utilityRow: rect(".auth-utilityRow"),
        cardFooter: rect(".auth-cardFooter"),
        heading: rect(".auth-heading"),
        grid: rect(".auth-grid"),
      },
      grid: gridInfo,
      anim: {
        screens: anim(".auth-screens"),
        grid: anim(".auth-grid"),
        brand: anim(".auth-brandPanel"),
        brandTop: anim(".auth-brandTop"),
        brandHero: anim(".auth-brandHero"),
        brandStats: anim(".auth-brandStats, .auth-brandChecks, .auth-brandNote"),
        form: anim(".auth-formCard"),
        mobileHeader: anim(".auth-mobileHeader"),
        mobileFooter: anim(".auth-mobileFooter"),
        submit: anim(".auth-submit"),
      },
    };
  });
}

async function shot(page: Page, name: string, fullPage: boolean) {
  await page.screenshot({
    path: `${OUT}/${name}.png`,
    fullPage,
    animations: "allow",
    style: "nextjs-portal{display:none !important}",
  });
}

async function readyForgot(page: Page) {
  await page.waitForSelector("form.auth-form");
  await settle(page);
}

async function readyReset(page: Page) {
  await page.waitForSelector("form.auth-form");
  await settle(page);
}

async function readyRegisterForm(page: Page) {
  await page.waitForSelector('[data-role="servant"]');
  await page.click('[data-role="servant"]');
  await page.waitForSelector("#classId option[value='class-1']", { state: "attached" });
  await settle(page);
}

/* ------------------------------------------------------------------ */
/* EN LTR screenshots + metrics                                        */
/* ------------------------------------------------------------------ */

test("en login screens", async ({ page }) => {
  await mockAuth(page);
  const sizes = ALL;
  for (const size of sizes) {
    const { width, height } = parseSize(size);
    await page.setViewportSize({ width, height });
    await page.goto("/login");
    await settle(page);
    const m = (await collectMetrics(page)) as Record<string, any>;
    findings[`en-login-${size}`] = m;
    if (!m) throw new Error("no metrics");
    expect(m.lang, `${size} lang`).toBe("en");
    expect(m.dir, `${size} dir`).toBe("ltr");
    expect(m.hasHorizontalOverflow, `${size} horizontal overflow`).toBe(false);
    expect(m.dupIds, `${size} duplicate ids`).toEqual([]);
    expect(m.offenders, `${size} offenders`).toEqual([]);
    expect(m.unlabeled, `${size} unlabeled`).toEqual([]);
    await shot(page, `en-login-${size}`, width < 1024);
  }
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test("en register form screens", async ({ page }) => {
  await mockAuth(page);
  for (const size of ALL) {
    const { width, height } = parseSize(size);
    await page.setViewportSize({ width, height });
    await page.goto("/register");
    await readyRegisterForm(page);
    const m = (await collectMetrics(page)) as Record<string, any>;
    findings[`en-register-${size}`] = m;
    expect(m.lang, `${size} lang`).toBe("en");
    expect(m.dir, `${size} dir`).toBe("ltr");
    expect(m.hasHorizontalOverflow, `${size} horizontal overflow`).toBe(false);
    expect(m.dupIds, `${size} duplicate ids`).toEqual([]);
    expect(m.offenders, `${size} offenders`).toEqual([]);
    expect(m.unlabeled, `${size} unlabeled`).toEqual([]);
    const grid = m.grid;
    expect(grid, `${size} field grid present`).toBeTruthy();
    if (width >= 640) {
      expect(grid.columns, `${size} 2 cols`).toBe(2);
      const byId = (id: string) => grid.children.find((c: any) => c.id === id);
      const name = byId("name");
      const cls = byId("classId");
      const email = byId("email");
      const phone = byId("phone");
      const password = byId("password");
      const confirm = byId("confirmPassword");
      expect(name && cls && email && phone && password && confirm, `${size} fields`).toBeTruthy();
      expect(Math.abs(name.top - cls.top), `${size} name/class row`).toBeLessThanOrEqual(2);
      expect(Math.abs(email.top - phone.top), `${size} email/phone row`).toBeLessThanOrEqual(2);
      expect(Math.abs(password.top - confirm.top), `${size} password/confirm row`).toBeLessThanOrEqual(2);
      // second column distinct from first
      expect(Math.abs(email.left - phone.left)).toBeGreaterThan(40);
      expect(Math.abs(password.left - confirm.left)).toBeGreaterThan(40);
    } else {
      expect(grid.columns, `${size} 1 col`).toBe(1);
      const tops = grid.children.map((c: any) => c.top);
      for (let i = 1; i < tops.length; i++) {
        expect(tops[i], `${size} stacked order`).toBeGreaterThan(tops[i - 1]);
      }
    }
    if (width >= 1024) {
      expect(m.rects.brand).toBeTruthy();
      expect(m.rects.brand.left + m.rects.brand.width <= m.rects.form.left + 1).toBe(true);
      expect(Math.abs(m.rects.brand.top - m.rects.form.top)).toBeLessThanOrEqual(2);
      expect(m.rects.form.width / m.rects.grid.width).toBeGreaterThan(0.6);
    } else {
      expect(m.rects.brand).toBeNull();
      expect(m.rects.mobileHeader).toBeTruthy();
      expect(m.rects.mobileFooter).toBeTruthy();
    }
    await shot(page, `en-register-${size}`, width < 1024);
  }
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test("en register role/admin paths (name full width, no class)", async ({ page }) => {
  await mockAuth(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/register");
  await page.waitForSelector('[data-role="servant"]');
  await page.waitForTimeout(950);
  await shot(page, "en-register-roles-1440x900", false);
  await page.waitForSelector('[data-role="admin"]');
  await page.click('[data-role="admin"]');
  await page.waitForSelector("#churchCode");
  await page.fill("#churchCode", "ADMIN1");
  await page.click(".auth-secondaryBtn");
  await page.waitForSelector("#name");
  await settle(page);
  const m = (await collectMetrics(page)) as Record<string, any>;
  findings["en-register-admin-1440x900"] = m;
  expect(m.grid).toBeTruthy();
  const nameChild = m.grid.children.find((c: any) => c.id === "name");
  expect(String(nameChild.cls)).toContain("auth-fieldGridFull");
  // full width = grid inner width (allow rounding)
  expect(nameChild.width).toBeGreaterThan(m.rects.form.width - 140);
  expect(m.grid.children.some((c: any) => c.id === "classId")).toBe(false);
  await shot(page, "en-register-admin-1440x900", false);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await shot(page, "en-register-admin-390x844", true);
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test("en forgot screens", async ({ page }) => {
  await mockAuth(page);
  for (const size of ["1920x1080", "1440x900", "1280x800", "1024x768", "768x1024", "390x844", "360x800"]) {
    const { width, height } = parseSize(size);
    await page.setViewportSize({ width, height });
    await page.goto("/forgot-password");
    await readyForgot(page);
    const m = (await collectMetrics(page)) as Record<string, any>;
    findings[`en-forgot-${size}`] = m;
    expect(m.lang, `${size} lang`).toBe("en");
    expect(m.dir, `${size} dir`).toBe("ltr");
    expect(m.hasHorizontalOverflow, `${size} horizontal overflow`).toBe(false);
    expect(m.dupIds, `${size} duplicate ids`).toEqual([]);
    expect(m.offenders, `${size} offenders`).toEqual([]);
    expect(m.unlabeled, `${size} unlabeled`).toEqual([]);
    if (width >= 1024) {
      expect(m.rects.brand.left + m.rects.brand.width <= m.rects.form.left + 1).toBe(true);
    }
    await shot(page, `en-forgot-${size}`, width < 1024);
  }
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test("en reset screens", async ({ page }) => {
  await mockAuth(page);
  for (const size of ["1920x1080", "1440x900", "1280x800", "1024x768", "768x1024", "390x844", "360x800"]) {
    const { width, height } = parseSize(size);
    await page.setViewportSize({ width, height });
    await page.goto("/reset-password?email=servant%40church.org");
    await readyReset(page);
    const m = (await collectMetrics(page)) as Record<string, any>;
    findings[`en-reset-${size}`] = m;
    expect(m.lang, `${size} lang`).toBe("en");
    expect(m.dir, `${size} dir`).toBe("ltr");
    expect(m.hasHorizontalOverflow, `${size} horizontal overflow`).toBe(false);
    expect(m.dupIds, `${size} duplicate ids`).toEqual([]);
    expect(m.offenders, `${size} offenders`).toEqual([]);
    expect(m.unlabeled, `${size} unlabeled`).toEqual([]);
    if (width >= 640) {
      expect(m.grid.columns, `${size} reset grid 2 cols`).toBe(2);
    } else {
      expect(m.grid.columns, `${size} reset grid 1 col`).toBe(1);
    }
    if (width >= 1024) {
      expect(m.rects.brand.left + m.rects.brand.width <= m.rects.form.left + 1).toBe(true);
    }
    await shot(page, `en-reset-${size}`, width < 1024);
  }
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

/* ------------------------------------------------------------------ */
/* Interactions                                                        */
/* ------------------------------------------------------------------ */

test("login interactions", async ({ page }) => {
  await mockAuth(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/login");
  await settle(page);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  const input = page.locator("#password");
  await expect(input).toHaveAttribute("type", "password");
  await page.click(".auth-toggleBtn");
  await expect(input).toHaveAttribute("type", "text");
  await expect(page.locator(".auth-toggleBtn")).toHaveAttribute("aria-label", /hide/i);
  await page.click(".auth-toggleBtn");
  await expect(input).toHaveAttribute("type", "password");

  // Custom required branch (bypass native validation)
  await page.evaluate(() => document.querySelector("form")?.setAttribute("novalidate", ""));
  await page.click(".auth-submit");
  await expect(page.locator(".auth-alert")).toBeVisible();

  // Fill identifier only -> still custom error (password empty)
  await page.fill("#identifier", "servant@church.org");
  await page.click(".auth-submit");
  await expect(page.locator(".auth-alert")).toBeVisible();

  // Focus-visible ring sanity
  await page.focus("#identifier");
  const focusShadow = await page.evaluate(() => getComputedStyle(document.querySelector("#identifier")!).boxShadow);
  expect(focusShadow).not.toBe("none");
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test("forgot interactions", async ({ page }) => {
  await mockAuth(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/forgot-password");
  await readyForgot(page);
  await page.evaluate(() => document.querySelector("form")?.setAttribute("novalidate", ""));
  await page.fill("#email", "   ");
  await page.click(".auth-submit");
  await expect(page.locator(".auth-alert")).toBeVisible();
  await page.fill("#email", "Servant@Church.org ");
  await page.click(".auth-submit");
  await page.waitForURL(/\/reset-password\?.*email=servant%40church\.org/);
  expect(page.url()).toContain("/reset-password");
  expect(page.url()).toContain("email=servant%40church.org");
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test("reset interactions", async ({ page }) => {
  let resetFailMode: "none" | "weak" | "mismatch" = "none";
  await mockAuth(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/reset-password?email=servant%40church.org");
  await readyReset(page);
  await expect(page.locator("#email")).toHaveValue("servant@church.org");
  const submit = page.locator(".auth-submit");
  await expect(submit).toBeDisabled();
  await page.fill("#code", "12");
  await expect(submit).toBeDisabled();
  await page.fill("#code", "123456");
  await expect(submit).toBeEnabled();

  // password visibility toggles
  await expect(page.locator("#password")).toHaveAttribute("type", "password");
  await page.locator(".auth-toggleBtn").nth(0).click();
  await expect(page.locator("#password")).toHaveAttribute("type", "text");
  await expect(page.locator("#confirmPassword")).toHaveAttribute("type", "password");
  await page.locator(".auth-toggleBtn").nth(1).click();
  await expect(page.locator("#confirmPassword")).toHaveAttribute("type", "text");
  await page.locator(".auth-toggleBtn").nth(0).click();
  await page.locator(".auth-toggleBtn").nth(1).click();

  // weak password
  await page.fill("#password", "short");
  await page.fill("#confirmPassword", "short");
  await page.click(".auth-submit");
  await expect(page.locator(".auth-alert")).toBeVisible();
  await shot(page, "en-reset-error-1280x800", false);

  // mismatch
  await page.fill("#password", "abcdefghij1");
  await page.fill("#confirmPassword", "abcdefghij2");
  await page.click(".auth-submit");
  await expect(page.locator(".auth-alert")).toBeVisible();
  const alertText = await page.locator(".auth-alert").innerText();
  expect(alertText.toLowerCase()).toContain("match");

  // resend disabled by timer
  await expect(page.locator(".auth-resendBtn")).toBeDisabled();

  // success
  await page.fill("#confirmPassword", "abcdefghij1");
  await page.click(".auth-submit");
  await expect(page.locator(".auth-successBox")).toBeVisible();
  await expect(page.locator(".auth-submitLink")).toBeVisible();
  await expect(page.locator("form.auth-form")).toHaveCount(0);
  await page.waitForTimeout(300);
  await shot(page, "en-reset-success-1280x800", false);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await shot(page, "en-reset-success-390x844", true);
  expect(resetFailMode).toBe("none");
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test("email delivery unavailable warning (forgot + reset)", async ({ page }) => {
  await mockAuth(page, { emailAvailable: false });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/forgot-password");
  await page.waitForSelector(".auth-warning");
  await page.waitForTimeout(950);
  await expect(page.locator("form.auth-form")).toHaveCount(0);
  await shot(page, "en-forgot-unavailable-1280x800", false);

  await page.goto("/reset-password?email=servant%40church.org");
  await page.waitForSelector(".auth-warning");
  await page.waitForTimeout(950);
  await expect(page.locator("form.auth-form")).toHaveCount(0);
  await shot(page, "en-reset-unavailable-1280x800", false);
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

/* ------------------------------------------------------------------ */
/* Arabic RTL                                                          */
/* ------------------------------------------------------------------ */

test("ar RTL screens", async ({ page, context }) => {
  await context.addCookies([{ name: LOCALE_COOKIE, value: "ar", url: BASE_URL }]);
  await mockAuth(page);

  const run = async (label: string, gotoPath: string, ready: (p: Page) => Promise<void>) => {
    for (const size of AR_WIDTHS) {
      const { width, height } = parseSize(size);
      await page.setViewportSize({ width, height });
      await page.goto(gotoPath);
      await ready(page);
      const m = (await collectMetrics(page)) as Record<string, any>;
      findings[`ar-${label}-${size}`] = m;
      expect(m.dir, `${label} ${size} dir`).toBe("rtl");
      expect(m.hasHorizontalOverflow, `${label} ${size} horizontal overflow`).toBe(false);
      expect(m.dupIds, `${label} ${size} duplicate ids`).toEqual([]);
      expect(m.offenders, `${label} ${size} offenders`).toEqual([]);
      expect(m.unlabeled, `${label} ${size} unlabeled`).toEqual([]);
      if (width >= 1024) {
        // RTL: form on the left, brand on the right
        expect(m.rects.form.left + m.rects.form.width <= m.rects.brand.left + 1).toBe(true);
        expect(Math.abs(m.rects.brand.top - m.rects.form.top)).toBeLessThanOrEqual(2);
      } else {
        expect(m.rects.brand).toBeNull();
      }
      if (label === "register" && m.grid) {
        if (width >= 640) {
          expect(m.grid.columns, `ar register ${size} cols`).toBe(2);
          const byId = (id: string) => m.grid.children.find((c: any) => c.id === id);
          expect(Math.abs(byId("name").top - byId("classId").top)).toBeLessThanOrEqual(2);
          expect(Math.abs(byId("email").top - byId("phone").top)).toBeLessThanOrEqual(2);
          expect(Math.abs(byId("password").top - byId("confirmPassword").top)).toBeLessThanOrEqual(2);
        } else {
          expect(m.grid.columns, `ar register ${size} cols`).toBe(1);
        }
      }
      await shot(page, `ar-${label}-${size}`, width < 1024);
    }
  };

  await run("login", "/login", settle);
  await run("register", "/register", readyRegisterForm);
  await run("forgot", "/forgot-password", readyForgot);
  await run("reset", "/reset-password?email=servant%40church.org", readyReset);
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

/* ------------------------------------------------------------------ */
/* Animations                                                          */
/* ------------------------------------------------------------------ */

test("entrance animations desktop + mobile", async ({ page }) => {
  await mockAuth(page);
  // desktop
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/login");
  await page.waitForSelector(".auth-screens");
  const desktop = (await collectMetrics(page)) as Record<string, any>;
  findings["anim-desktop-raw"] = desktop.anim;
  expect(desktop.anim.screens.name).toBe("auth-screen-in");
  expect(desktop.anim.screens.iterations).toBe("1");
  expect(parseFloat(desktop.anim.screens.duration)).toBeLessThan(0.6);
  expect(desktop.anim.grid.name).toBe("none");
  expect(desktop.anim.brand.name).toBe("auth-rise-in");
  expect(desktop.anim.form.name).toBe("auth-rise-in");
  expect(desktop.anim.brandTop.name).toBe("auth-rise-sm");
  expect(desktop.anim.brandHero.name).toBe("auth-rise-sm");
  expect(desktop.anim.brandStats.name).toBe("auth-rise-sm");
  expect(parseFloat(desktop.anim.form.delay)).toBeLessThan(0.3);
  await page.waitForTimeout(950);
  const desktopSettled = (await collectMetrics(page)) as Record<string, any>;
  expect(desktopSettled.anim.screens.opacity).toBe("1");
  expect(desktopSettled.anim.form.opacity).toBe("1");
  expect(desktopSettled.anim.brand.opacity).toBe("1");
  expect(["none", "matrix(1, 0, 0, 1, 0, 0)"]).toContain(desktopSettled.anim.form.transform);

  // mobile
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/login");
  await page.waitForSelector(".auth-screens");
  const mobile = (await collectMetrics(page)) as Record<string, any>;
  findings["anim-mobile-raw"] = mobile.anim;
  expect(mobile.anim.screens.name).toBe("auth-screen-in");
  expect(mobile.anim.grid.name).toBe("auth-rise-in");
  expect(mobile.anim.grid.iterations).toBe("1");
  expect(mobile.anim.mobileHeader.name).toBe("auth-rise-sm");
  expect(mobile.anim.mobileFooter.name).toBe("auth-rise-sm");
  expect(mobile.anim.form.name).toBe("none");
  await page.waitForTimeout(950);
  const mobileSettled = (await collectMetrics(page)) as Record<string, any>;
  expect(mobileSettled.anim.grid.opacity).toBe("1");
  expect(mobileSettled.anim.grid.transform).toBe("none");

  // interaction does not retrigger entrance: toggle password reveal and check animation didn't restart
  await page.click(".auth-toggleBtn");
  const afterToggle = await page.evaluate(() => {
    const grid = document.querySelector(".auth-grid")!;
    const cs = getComputedStyle(grid);
    return { name: cs.animationName, opacity: cs.opacity, transform: cs.transform };
  });
  expect(afterToggle.opacity).toBe("1");
  expect(afterToggle.transform).toBe("none");

  // register (desktop) entrance
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/register");
  await readyRegisterForm(page);
  const reg = (await collectMetrics(page)) as Record<string, any>;
  expect(reg.anim.brand.name).toBe("auth-rise-in");
  expect(reg.anim.form.name).toBe("auth-rise-in");
  expect(reg.anim.form.opacity).toBe("1");
  expect(reg.anim.form.transform).toBe("none");
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test("prefers-reduced-motion disables entrance motion", async ({ browser }) => {
  const context = await browser.newContext({
    reducedMotion: "reduce",
    viewport: { width: 1440, height: 900 },
  });
  await context.addCookies([{ name: LOCALE_COOKIE, value: "en", url: BASE_URL }]);
  const page = await context.newPage();
  const errs: string[] = [];
  page.on("pageerror", (e) => errs.push(String(e)));
  await mockAuth(page);
  await page.goto("/login");
  await page.waitForSelector(".auth-screens");
  const desktop = (await collectMetrics(page)) as Record<string, any>;
  findings["anim-reduced-desktop"] = desktop.anim;
  for (const key of ["screens", "grid", "brand", "brandTop", "brandHero", "brandStats", "form", "submit"]) {
    expect(desktop.anim[key].name, `desktop ${key} animation-name`).toBe("none");
  }
  expect(desktop.anim.screens.opacity).toBe("1");
  expect(desktop.anim.brand.opacity).toBe("1");
  expect(desktop.anim.form.opacity).toBe("1");
  expect(desktop.anim.form.transform).toBe("none");
  expect(desktop.anim.brand.transform).toBe("none");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/login");
  await page.waitForSelector(".auth-screens");
  const mobile = (await collectMetrics(page)) as Record<string, any>;
  for (const key of ["screens", "grid", "mobileHeader", "mobileFooter", "form"]) {
    expect(mobile.anim[key].name, `mobile ${key} animation-name`).toBe("none");
  }
  expect(mobile.anim.grid.opacity).toBe("1");
  expect(mobile.anim.grid.transform).toBe("none");
  expect(errs).toEqual([]);
  await context.close();
});

test.afterAll(async () => {
  fs.writeFileSync(`${OUT}/metrics.json`, JSON.stringify(findings, null, 2));
});
