import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import postcss from "postcss";
import {
  applyChristmasMode,
  CHRISTMAS_TRIAL_DURATION_MS,
  isChristmasModeExcludedPath,
  parseChristmasTrialStart,
  resolveChristmasTrialState,
} from "../../app/lib/christmas-mode.ts";

function makeRoot() {
  const attributes = new Map();
  return {
    attributes,
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: (name) => attributes.delete(name),
  };
}

test("root seasonal state can be applied and completely removed", () => {
  const root = makeRoot();
  applyChristmasMode(true, root);
  assert.equal(root.attributes.get("data-christmas"), "true");
  assert.equal(root.attributes.get("data-winter-phase"), "christmas_wonderland");
  applyChristmasMode(false, root);
  assert.deepEqual([...root.attributes.keys()], []);
});

test("trial start accepts only a real UTC ISO instant", () => {
  assert.equal(parseChristmasTrialStart("2026-12-18T14:30:00.000Z"), Date.parse("2026-12-18T14:30:00.000Z"));
  for (const value of [undefined, "", "2026-12-18", "2026-12-18T14:30:00Z", "2026-02-30T14:30:00.000Z", "2026-12-18T14:30:00.000+02:00"]) {
    assert.equal(parseChristmasTrialStart(value), null, String(value));
  }
});

test("the production trial starts at one instant and expires exactly 24 hours later", () => {
  const startAt = Date.parse("2026-12-18T14:30:00.000Z");
  const expiresAt = startAt + CHRISTMAS_TRIAL_DURATION_MS;
  assert.equal(CHRISTMAS_TRIAL_DURATION_MS, 86_400_000);
  assert.equal(resolveChristmasTrialState({ now: startAt - 1, startAt, isProduction: true }).enabled, false);
  const active = resolveChristmasTrialState({ now: startAt, startAt, isProduction: true });
  assert.equal(active.enabled, true);
  assert.equal(active.expiresAt, new Date(expiresAt).toISOString());
  assert.equal(resolveChristmasTrialState({ now: expiresAt - 1, startAt, isProduction: true }).enabled, true);
  const expired = resolveChristmasTrialState({ now: expiresAt, startAt, isProduction: true });
  assert.equal(expired.enabled, false);
  assert.equal(expired.lockedOut, true);
  assert.equal(resolveChristmasTrialState({ now: expiresAt + 10_000, startAt, isProduction: true }).enabled, false);
});

test("missing configuration and non-production deployments remain off", () => {
  const startAt = Date.parse("2026-12-18T14:30:00.000Z");
  assert.equal(resolveChristmasTrialState({ now: startAt, startAt: null, isProduction: true }).enabled, false);
  assert.equal(resolveChristmasTrialState({ now: startAt, startAt, isProduction: false }).enabled, false);
});

test("public and authentication routes do not receive the internal seasonal state", () => {
  for (const path of ["/", "/churches/st-mark", "/login", "/register", "/forgot-password", "/reset-password", "/verify-email", "/verify-otp", "/join", "/offline", "/privacy", "/terms"]) {
    assert.equal(isChristmasModeExcludedPath(path), true, path);
  }
  for (const path of ["/dashboard", "/children", "/children/123", "/classes", "/assistant", "/notifications", "/profile", "/settings"]) {
    assert.equal(isChristmasModeExcludedPath(path), false, path);
  }
});

test("seasonal stylesheet selectors are rooted in explicit Christmas state", async () => {
  for (const file of ["christmas-snowy.css", "winter-wonderland.css"]) {
    const source = await readFile(new URL(`../../app/styles/${file}`, import.meta.url), "utf8");
    const ast = postcss.parse(source);
    const unscoped = [];
    ast.walkRules((rule) => {
      if (rule.parent.type === "atrule" && /keyframes/i.test(rule.parent.name)) return;
      for (const selector of rule.selector.split(",")) {
        if (!selector.includes('html[data-christmas="true"]')) unscoped.push(selector.trim());
      }
    });
    assert.deepEqual(unscoped, [], `${file} contains unscoped selectors`);
  }
});

test("manual preference UI is removed and provider uses the server schedule", async () => {
  const [provider, layout, nav, login, schedule] = await Promise.all([
    readFile(new URL("../../app/components/ChristmasModeProvider.tsx", import.meta.url), "utf8"),
    readFile(new URL("../../app/layout.tsx", import.meta.url), "utf8"),
    readFile(new URL("../../app/components/BottomNav.tsx", import.meta.url), "utf8"),
    readFile(new URL("../../app/login/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../../app/api/seasonal/christmas-trial/route.ts", import.meta.url), "utf8"),
  ]);
  assert.match(provider, /fetch\("\/api\/seasonal\/christmas-trial"/);
  assert.match(provider, /performance\.now\(\)/);
  assert.match(provider, /pathname/);
  assert.doesNotMatch(provider, /localStorage|CHRISTMAS_MODE_STORAGE_KEY|christmasMode\?/);
  assert.doesNotMatch(layout, /christmasModeBootstrapScript/);
  assert.doesNotMatch(nav, /ChristmasModeToggle|christmas-mode-toggle/);
  assert.doesNotMatch(login, /ChristmasModeToggle|christmas-mode-toggle/);
  assert.match(schedule, /CHRISTMAS_TRIAL_START_AT/);
  assert.match(schedule, /VERCEL_ENV === "production"/);
});
