import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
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

test("seasonal auto-activation is disabled by default during preparation", () => {
  assert.equal(SEASONAL_TIMEZONE, "Africa/Cairo");
  assert.equal(SEASONAL_AUTO_ACTIVATION_ENABLED, false);
});

test("Phase A (Christmas Wonderland): Dec 1, Dec 31, Jan 1 show Santa and snow", () => {
  for (const dateStr of ["2026-12-01", "2026-12-31", "2027-01-01"]) {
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

test("Africa/Cairo midnight boundary transitions on Cairo local day", () => {
  // 2026-11-30 22:30 UTC is 2026-12-01 00:30 in Africa/Cairo (UTC+2)
  assert.equal(
    resolveWinterPhase(new Date("2026-11-30T22:30:00Z"), "Africa/Cairo"),
    "christmas_wonderland",
  );
  // 2027-01-28 22:30 UTC is 2027-01-29 00:30 in Africa/Cairo (UTC+2)
  assert.equal(
    resolveWinterPhase(new Date("2027-01-28T22:30:00Z"), "Africa/Cairo"),
    "default",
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
