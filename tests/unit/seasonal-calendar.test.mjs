import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  isChristmasSuggestionDate,
  resolveWinterPhase,
  resolveWinterSeasonState,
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

test("seasonal calendar uses Africa/Cairo and has no temporary test activation window", async () => {
  assert.equal(SEASONAL_TIMEZONE, "Africa/Cairo");
  const source = await readFile(
    new URL("../../app/lib/seasonal-calendar.ts", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(
    source,
    /CHRISTMAS_TEST_|isTemporaryChristmasTestActive|getNextSeasonalSyncDelayMs|SEASONAL_AUTO_ACTIVATION_ENABLED/,
  );
  assert.match(source, /export function isChristmasSuggestionDate/);
});

test("suggestion window covers Dec 25 through Jan 7 in Cairo time without auto-activating the theme", () => {
  assert.equal(isChristmasSuggestionDate(cairoInstant("2026-12-16T19:45:00")), false);
  assert.equal(isChristmasSuggestionDate(cairoInstant("2026-12-17T19:45:00")), false);
  assert.equal(isChristmasSuggestionDate(cairoInstant("2026-12-24T23:59:59")), false);
  assert.equal(isChristmasSuggestionDate(cairoInstant("2026-12-25T00:00:00")), true);
  assert.equal(isChristmasSuggestionDate(cairoInstant("2027-01-01T12:00:00")), true);
  assert.equal(isChristmasSuggestionDate(cairoInstant("2027-01-07T23:59:59")), true);
  assert.equal(isChristmasSuggestionDate(cairoInstant("2027-01-08T00:00:00")), false);

  // The calendar only describes the phase; Christmas mode itself stays OFF
  // unless the user opts in (or a church policy forces it).
  const beforeFeast = resolveWinterSeasonState({
    dateProvider: () => cairoInstant("2026-12-16T19:45:00"),
  });
  assert.equal(beforeFeast.phase, "default");
  assert.equal(beforeFeast.isActive, false);
  const onFeast = resolveWinterSeasonState({
    dateProvider: () => cairoInstant("2026-12-25T00:00:00"),
  });
  assert.equal(onFeast.phase, "christmas_wonderland");
  assert.equal(onFeast.isActive, true);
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

test("Phase C (Extended Winter): Jan 8 through Jan 21 keep subtle snow and winter trees only", () => {
  for (const dateStr of ["2027-01-08", "2027-01-21"]) {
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

test("Phase D (Automatic Restoration): Jan 22 and non-winter dates restore default theme", () => {
  for (const dateStr of ["2027-01-22", "2027-06-15", "2026-11-30"]) {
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
  // 2027-01-21 23:59:59 Cairo is still extended winter
  assert.equal(
    resolveWinterPhase(cairoInstant("2027-01-21T23:59:59"), "Africa/Cairo"),
    "extended_winter",
  );
  // 2027-01-21 22:00 UTC is 2027-01-22 00:00 in Africa/Cairo (UTC+2)
  assert.equal(
    resolveWinterPhase(new Date("2027-01-21T22:00:00Z"), "Africa/Cairo"),
    "default",
  );
  // Next year: 2027-12-16 19:45 Cairo stays in the normal default theme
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
