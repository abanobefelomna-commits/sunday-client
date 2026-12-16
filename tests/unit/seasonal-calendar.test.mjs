import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  CHRISTMAS_TEST_END_ISO,
  CHRISTMAS_TEST_START_ISO,
  getNextSeasonalSyncDelayMs,
  isTemporaryChristmasTestActive,
  resolveWinterPhase,
  resolveWinterSeasonState,
  SEASONAL_AUTO_ACTIVATION_ENABLED,
  SEASONAL_TIMEZONE,
} from "../../app/lib/seasonal-calendar.ts";
import { applyChristmasMode } from "../../app/lib/christmas-mode.ts";

function cairoMidday(isoDate) {
  // 12:00 Cairo (+02:00) = 10:00 UTC
  return new Date(`${isoDate}T10:00:00Z`);
}

function cairoInstant(isoLocal) {
  // December & January in Africa/Cairo are UTC+02:00
  return new Date(`${isoLocal}+02:00`);
}

test("seasonal auto-activation is enabled by default with Africa/Cairo timezone", () => {
  assert.equal(SEASONAL_TIMEZONE, "Africa/Cairo");
  assert.equal(SEASONAL_AUTO_ACTIVATION_ENABLED, true);
  assert.equal(CHRISTMAS_TEST_START_ISO, "2026-12-16T19:45:00+02:00");
  assert.equal(CHRISTMAS_TEST_END_ISO, "2026-12-17T19:45:00+02:00");
});

test("24-hour test window activates at Dec 16 19:45 and deactivates at Dec 17 19:45 Cairo time", () => {
  // Just before test start: Dec 16, 19:44:59 Cairo -> default
  const beforeStart = cairoInstant("2026-12-16T19:44:59");
  assert.equal(isTemporaryChristmasTestActive(beforeStart), false);
  assert.equal(
    resolveWinterSeasonState({ dateProvider: () => beforeStart }).phase,
    "default",
  );

  // Exact test start: Dec 16, 19:45:00 Cairo -> christmas_wonderland
  const atStart = cairoInstant("2026-12-16T19:45:00");
  assert.equal(isTemporaryChristmasTestActive(atStart), true);
  const startState = resolveWinterSeasonState({ dateProvider: () => atStart });
  assert.equal(startState.phase, "christmas_wonderland");
  assert.equal(startState.isActive, true);
  assert.equal(startState.showSanta, true);
  assert.equal(startState.showSnow, true);
  assert.equal(startState.snowIntensity, "normal");
  assert.equal(startState.showWinterTrees, true);
  assert.equal(startState.showFestiveDecor, true);

  // 1 minute before test end: Dec 17, 19:44:00 Cairo -> still active
  const beforeEnd = cairoInstant("2026-12-17T19:44:00");
  assert.equal(isTemporaryChristmasTestActive(beforeEnd), true);
  assert.equal(
    resolveWinterSeasonState({ dateProvider: () => beforeEnd }).phase,
    "christmas_wonderland",
  );
  assert.ok(getNextSeasonalSyncDelayMs(beforeEnd) <= 60_000);

  // Exact test end: Dec 17, 19:45:00 Cairo -> automatically deactivates
  const atEnd = cairoInstant("2026-12-17T19:45:00");
  assert.equal(isTemporaryChristmasTestActive(atEnd), false);
  const endState = resolveWinterSeasonState({ dateProvider: () => atEnd });
  assert.equal(endState.phase, "default");
  assert.equal(endState.isActive, false);
  assert.equal(endState.showSanta, false);
  assert.equal(endState.showSnow, false);
  assert.equal(endState.snowIntensity, "none");
  assert.equal(endState.showWinterTrees, false);
  assert.equal(endState.showFestiveDecor, false);
});

test("Dec 18 through Dec 24 remain in normal default theme", () => {
  for (let day = 18; day <= 24; day++) {
    const dateStr = `2026-12-${String(day).padStart(2, "0")}`;
    const state = resolveWinterSeasonState({
      dateProvider: () => cairoMidday(dateStr),
    });
    assert.equal(state.dateKey, dateStr);
    assert.equal(state.phase, "default");
    assert.equal(state.isActive, false);
    assert.equal(state.showSanta, false);
    assert.equal(state.showSnow, false);
  }
  // 2026-12-24 23:59:59 Cairo -> still default
  assert.equal(
    resolveWinterPhase(cairoInstant("2026-12-24T23:59:59"), "Africa/Cairo"),
    "default",
  );
});

test("Phase A (Christmas Wonderland): Dec 25 through Jan 1 show Santa and snow", () => {
  for (const dateStr of ["2026-12-25", "2026-12-31", "2027-01-01"]) {
    const state = resolveWinterSeasonState({
      dateProvider: () => cairoMidday(dateStr),
    });
    assert.equal(state.dateKey, dateStr);
    assert.equal(state.phase, "christmas_wonderland");
    assert.equal(state.isActive, true);
    assert.equal(state.showSanta, true);
    assert.equal(state.showNativity, false);
    assert.equal(state.showSnow, true);
    assert.equal(state.snowIntensity, "normal");
    assert.equal(state.showWinterTrees, true);
    assert.equal(state.showFestiveDecor, true);
  }
});

test("Phase B (Coptic Orthodox Nativity): Jan 2 through Jan 7 remove Santa and show Nativity + Star", () => {
  for (const dateStr of ["2027-01-02", "2027-01-07"]) {
    const state = resolveWinterSeasonState({
      dateProvider: () => cairoMidday(dateStr),
    });
    assert.equal(state.dateKey, dateStr);
    assert.equal(state.phase, "coptic_nativity");
    assert.equal(state.isActive, true);
    assert.equal(state.showSanta, false);
    assert.equal(state.showNativity, true);
    assert.equal(state.showStarOfBethlehem, true);
    assert.equal(state.showSnow, true);
    assert.equal(state.snowIntensity, "gentle");
    assert.equal(state.showWinterTrees, true);
  }
});

test("Phase C (Extended Winter): Jan 8 through Jan 28 keep subtle snow and winter trees only", () => {
  for (const dateStr of ["2027-01-08", "2027-01-28"]) {
    const state = resolveWinterSeasonState({
      dateProvider: () => cairoMidday(dateStr),
    });
    assert.equal(state.dateKey, dateStr);
    assert.equal(state.phase, "extended_winter");
    assert.equal(state.isActive, true);
    assert.equal(state.showSanta, false);
    assert.equal(state.showNativity, false);
    assert.equal(state.showStarOfBethlehem, false);
    assert.equal(state.showFestiveDecor, false);
    assert.equal(state.showSnow, true);
    assert.equal(state.snowIntensity, "subtle");
    assert.equal(state.showWinterTrees, true);
  }
});

test("Phase D (Automatic Restoration): Jan 29 and non-winter dates restore default theme", () => {
  for (const dateStr of ["2027-01-29", "2027-06-15", "2026-11-30"]) {
    const state = resolveWinterSeasonState({
      dateProvider: () => cairoMidday(dateStr),
    });
    assert.equal(state.dateKey, dateStr);
    assert.equal(state.phase, "default");
    assert.equal(state.isActive, false);
    assert.equal(state.showSanta, false);
    assert.equal(state.showNativity, false);
    assert.equal(state.showSnow, false);
    assert.equal(state.snowIntensity, "none");
    assert.equal(state.showWinterTrees, false);
  }
});

test("Africa/Cairo midnight boundary transitions and annual recurrence", () => {
  // 2026-12-24 22:00 UTC is 2026-12-25 00:00 in Africa/Cairo (UTC+2)
  assert.equal(
    resolveWinterPhase(new Date("2026-12-24T22:00:00Z"), "Africa/Cairo"),
    "christmas_wonderland",
  );
  // 2027-01-28 22:00 UTC is 2027-01-29 00:00 in Africa/Cairo (UTC+2)
  assert.equal(
    resolveWinterPhase(new Date("2027-01-28T22:00:00Z"), "Africa/Cairo"),
    "default",
  );
  // Next year: 2027-12-16 19:45 Cairo does NOT re-trigger the 2026 test
  assert.equal(
    resolveWinterPhase(cairoInstant("2027-12-16T19:45:00"), "Africa/Cairo"),
    "default",
  );
  // Next year: 2027-12-25 00:00 Cairo activates Christmas Wonderland automatically
  assert.equal(
    resolveWinterPhase(cairoInstant("2027-12-25T00:00:00"), "Africa/Cairo"),
    "christmas_wonderland",
  );
});

test("applyChristmasMode applies phase attributes and cleanly restores default", () => {
  const attrs = new Map();
  const root = {
    setAttribute: (k, v) => attrs.set(k, v),
    removeAttribute: (k) => attrs.delete(k),
  };

  applyChristmasMode(true, root, "coptic_nativity");
  assert.equal(attrs.get("data-christmas"), "true");
  assert.equal(attrs.get("data-winter-phase"), "coptic_nativity");

  applyChristmasMode(true, root, "default");
  assert.equal(attrs.has("data-christmas"), false);
  assert.equal(attrs.has("data-winter-phase"), false);
});

test("Winter Wonderland stylesheets contain no Brutalist borders or hard offset shadows", async () => {
  const [winterCss, chromeCss] = await Promise.all([
    readFile(new URL("../../app/styles/winter-wonderland.css", import.meta.url), "utf8"),
    readFile(new URL("../../app/components/christmas-neo-brutal.css", import.meta.url), "utf8"),
  ]);

  for (const css of [winterCss, chromeCss]) {
    assert.doesNotMatch(css, /#1a0f2e/i);
    assert.doesNotMatch(css, /#fff4d9/i);
    assert.doesNotMatch(css, /#ff3b4e/i);
    assert.doesNotMatch(css, /--nb-bd|--nb-sh/);
  }
});
