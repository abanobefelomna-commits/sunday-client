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
import { getChristmasSeasonalWindow } from "../../app/lib/seasonal-calendar.ts";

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

test("seasonal schedule runs Jan 1 through Jan 21 Cairo time in production", () => {
  // Cairo is UTC+02:00 in January.
  const dec31Cairo = Date.parse("2026-12-31T23:59:59+02:00");
  const jan1Cairo = Date.parse("2027-01-01T00:00:00+02:00");
  const jan21Cairo = Date.parse("2027-01-21T23:59:59.999+02:00");
  const jan22Cairo = Date.parse("2027-01-22T00:00:00+02:00");

  assert.equal(getChristmasSeasonalWindow(dec31Cairo).active, false);
  assert.equal(getChristmasSeasonalWindow(dec31Cairo).startAt, jan1Cairo);
  assert.equal(getChristmasSeasonalWindow(jan1Cairo).active, true);
  assert.equal(getChristmasSeasonalWindow(jan1Cairo).expiresAt, jan22Cairo);
  assert.equal(getChristmasSeasonalWindow(jan21Cairo).active, true);
  assert.equal(getChristmasSeasonalWindow(jan22Cairo).active, false);

  assert.equal(resolveChristmasTrialState({ now: dec31Cairo, startAt: null, isProduction: true }).enabled, false);
  const active = resolveChristmasTrialState({ now: jan1Cairo, startAt: null, isProduction: true });
  assert.equal(active.enabled, true);
  assert.equal(active.configured, true);
  assert.equal(active.startAt, new Date(jan1Cairo).toISOString());
  assert.equal(active.expiresAt, new Date(jan22Cairo).toISOString());
  assert.equal(active.lockedOut, false);
  assert.equal(resolveChristmasTrialState({ now: jan21Cairo, startAt: null, isProduction: true }).enabled, true);
  assert.equal(resolveChristmasTrialState({ now: jan22Cairo, startAt: null, isProduction: true }).enabled, false);
  // Seasonal schedule never activates outside production.
  assert.equal(resolveChristmasTrialState({ now: jan1Cairo, startAt: null, isProduction: false }).enabled, false);
});

test("trial and seasonal window combine to the later end instant", () => {
  const trialStart = Date.parse("2027-01-21T12:00:00.000Z");
  const overlapNow = Date.parse("2027-01-21T13:00:00.000Z");
  const state = resolveChristmasTrialState({ now: overlapNow, startAt: trialStart, isProduction: true });
  assert.equal(state.enabled, true);
  assert.equal(state.expiresAt, new Date(trialStart + CHRISTMAS_TRIAL_DURATION_MS).toISOString());
  assert.equal(resolveChristmasTrialState({ now: trialStart + CHRISTMAS_TRIAL_DURATION_MS, startAt: trialStart, isProduction: true }).enabled, false);

  const decTrialStart = Date.parse("2026-12-18T14:30:00.000Z");
  const outsideSeason = resolveChristmasTrialState({
    now: decTrialStart + 1000,
    startAt: decTrialStart,
    isProduction: true,
  });
  assert.equal(outsideSeason.enabled, true);
  assert.equal(outsideSeason.expiresAt, new Date(decTrialStart + CHRISTMAS_TRIAL_DURATION_MS).toISOString());
});

test("the public landing and policy routes stay outside the seasonal app state", () => {
  for (const path of ["/", "/privacy", "/terms"]) {
    assert.equal(isChristmasModeExcludedPath(path), true, path);
  }
  for (const path of ["/dashboard", "/children", "/children/123", "/classes", "/assistant", "/notifications", "/profile", "/settings", "/churches", "/churches/st-mark", "/login", "/register", "/forgot-password", "/reset-password", "/verify-email", "/verify-otp", "/join", "/offline"]) {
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
  const [provider, layout, nav, login, schedule, scheduleHelper] = await Promise.all([
    readFile(new URL("../../app/components/ChristmasModeProvider.tsx", import.meta.url), "utf8"),
    readFile(new URL("../../app/layout.tsx", import.meta.url), "utf8"),
    readFile(new URL("../../app/components/BottomNav.tsx", import.meta.url), "utf8"),
    readFile(new URL("../../app/login/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../../app/api/seasonal/christmas-trial/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../../app/lib/christmas-trial-server.ts", import.meta.url), "utf8"),
  ]);
  assert.match(provider, /fetch\("\/api\/seasonal\/christmas-trial"/);
  assert.match(provider, /performance\.now\(\)/);
  assert.match(provider, /pathname/);
  assert.doesNotMatch(provider, /localStorage|CHRISTMAS_MODE_STORAGE_KEY|christmasMode\?/);
  assert.doesNotMatch(layout, /christmasModeBootstrapScript/);
  assert.doesNotMatch(nav, /ChristmasModeToggle|christmas-mode-toggle/);
  assert.doesNotMatch(login, /ChristmasModeToggle|christmas-mode-toggle/);
  assert.match(scheduleHelper, /CHRISTMAS_TRIAL_START_AT/);
  assert.match(scheduleHelper, /VERCEL_ENV === "production"/);
  assert.match(schedule, /readChristmasTrialState/);
  assert.doesNotMatch(layout, /api\/seasonal\/christmas-trial/);
});
