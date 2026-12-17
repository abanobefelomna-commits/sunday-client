import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  applyChristmasMode,
  christmasModeBootstrapScript,
  CHRISTMAS_MODE_STORAGE_KEY,
  DEFAULT_CHRISTMAS_MODE_POLICY,
  isChristmasModeChurchPolicy,
  isChristmasModeExcludedPath,
  isChristmasModeToggleAvailable,
  parseChristmasModePreference,
  resolveChristmasModeEnabled,
} from "../../app/lib/christmas-mode.ts";

function makeRoot() {
  const attributes = new Map();
  return {
    attributes,
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: (name) => attributes.delete(name),
  };
}

test("Christmas mode changes the root only when explicitly applied", () => {
  const root = makeRoot();

  assert.equal(root.attributes.has("data-christmas"), false);
  applyChristmasMode(true, root);
  assert.equal(root.attributes.get("data-christmas"), "true");
  assert.equal(root.attributes.get("data-winter-phase"), "christmas_wonderland");

  applyChristmasMode(false, root);
  assert.equal(root.attributes.has("data-christmas"), false);
  assert.equal(root.attributes.has("data-winter-phase"), false);
});

test("Christmas mode defaults off and the church policy overrides the local preference", () => {
  assert.equal(DEFAULT_CHRISTMAS_MODE_POLICY, "optional");

  assert.equal(resolveChristmasModeEnabled({ preference: null }), false);
  assert.equal(resolveChristmasModeEnabled({ preference: "disabled" }), false);
  assert.equal(resolveChristmasModeEnabled({ preference: "enabled" }), true);
  assert.equal(
    resolveChristmasModeEnabled({ preference: "enabled", policy: "optional" }),
    true,
  );

  // Policy "off" disables it for everyone; policy "on" forces it for everyone.
  assert.equal(
    resolveChristmasModeEnabled({ preference: "enabled", policy: "off" }),
    false,
  );
  assert.equal(resolveChristmasModeEnabled({ preference: null, policy: "on" }), true);
  assert.equal(
    resolveChristmasModeEnabled({ preference: "disabled", policy: "on" }),
    true,
  );

  assert.equal(isChristmasModeToggleAvailable("optional"), true);
  assert.equal(isChristmasModeToggleAvailable("off"), false);
  assert.equal(isChristmasModeToggleAvailable("on"), false);

  assert.equal(isChristmasModeChurchPolicy("off"), true);
  assert.equal(isChristmasModeChurchPolicy("optional"), true);
  assert.equal(isChristmasModeChurchPolicy("on"), true);
  assert.equal(isChristmasModeChurchPolicy("auto"), false);
  assert.equal(isChristmasModeChurchPolicy(null), false);

  assert.equal(parseChristmasModePreference("enabled"), "enabled");
  assert.equal(parseChristmasModePreference("disabled"), "disabled");
  assert.equal(parseChristmasModePreference("anything-else"), null);
  assert.equal(parseChristmasModePreference(null), null);
});

test("public landing and demo paths are excluded from Christmas mode", () => {
  for (const path of [
    "/",
    "/churches",
    "/churches/st-mark",
    "/demo",
    "/demo/class",
    "/preview",
    "/privacy",
    "/terms",
    "/?ref=1",
    "/churches?x=1",
  ]) {
    assert.equal(isChristmasModeExcludedPath(path), true, path);
  }

  for (const path of [
    "/login",
    "/dashboard",
    "/settings",
    "/children",
    "/churches-other",
    "/demos",
    "/assistant",
    "",
    null,
    undefined,
  ]) {
    assert.equal(isChristmasModeExcludedPath(path), false, String(path));
  }
});

test("bootstrap script applies the stored preference before paint only on non-excluded paths", () => {
  const script = christmasModeBootstrapScript();
  assert.ok(script.includes(CHRISTMAS_MODE_STORAGE_KEY));

  const run = (pathname, stored) => {
    const attributes = new Map();
    const fakeWindow = {
      location: { pathname },
      localStorage: {
        getItem: (key) => (key === CHRISTMAS_MODE_STORAGE_KEY ? stored : null),
      },
    };
    const fakeDocument = {
      documentElement: {
        setAttribute: (name, value) => attributes.set(name, value),
      },
    };
    new Function("window", "document", script)(fakeWindow, fakeDocument);
    return attributes;
  };

  assert.equal(run("/dashboard", "enabled").get("data-christmas"), "true");
  assert.equal(run("/login", "enabled").get("data-christmas"), "true");
  assert.equal(run("/dashboard", "disabled").has("data-christmas"), false);
  assert.equal(run("/dashboard", null).has("data-christmas"), false);

  for (const path of [
    "/",
    "/churches",
    "/churches/st-mark",
    "/demo",
    "/preview",
    "/privacy",
    "/terms",
  ]) {
    assert.equal(
      run(path, "enabled").has("data-christmas"),
      false,
      `bootstrap must not apply on ${path}`,
    );
  }
});

test("the provider restores storage safely, reads the church policy, and waits for hydration", async () => {
  const [provider, layout] = await Promise.all([
    readFile(new URL("../../app/components/ChristmasModeProvider.tsx", import.meta.url), "utf8"),
    readFile(new URL("../../app/layout.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(provider, /useState<ChristmasModePreference>\(null\)/);
  assert.match(provider, /useSyncExternalStore\(/);
  assert.match(provider, /window\.localStorage\.getItem\(CHRISTMAS_MODE_STORAGE_KEY\)/);
  assert.match(provider, /addEventListener\("storage", onStorage\)/);
  assert.match(provider, /window\.localStorage\.setItem\(CHRISTMAS_MODE_STORAGE_KEY/);
  assert.match(provider, /fetch\("\/api\/public\/seasonal-theme", \{ cache: "no-store" \}\)/);
  assert.match(provider, /resolveChristmasModeEnabled\(\{ preference, policy \}\)/);
  assert.match(provider, /isChristmasModeExcludedPath\(pathname\)/);
  assert.match(provider, /isChristmasSuggestionDate\(now, SEASONAL_TIMEZONE\)/);
  assert.match(provider, /isChristmasModeToggleAvailable\(policy\)/);
  assert.match(provider, /if \(!hydrated && !excluded\) return;/);
  assert.match(provider, /applyChristmasMode\(enabled, document\.documentElement, phase\)/);
  assert.match(provider, /<SeasonalCalendarSync/);

  assert.match(layout, /<ChristmasModeProvider>/);
  assert.match(layout, /__html: localeBootstrap \+ christmasModeBootstrapScript\(\)/);
  assert.match(layout, /christmasModeBootstrapScript/);
});

test("manual ChristmasModeToggle is wired to login and navigation and gated by policy", async () => {
  const [login, christmasLogin, nav, header, toggle, css, publicCss] = await Promise.all([
    readFile(new URL("../../app/login/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../../app/components/auth/ChristmasLoginExperience.tsx", import.meta.url), "utf8"),
    readFile(new URL("../../app/components/BottomNav.tsx", import.meta.url), "utf8"),
    readFile(new URL("../../app/components/AppHeader.tsx", import.meta.url), "utf8"),
    readFile(new URL("../../app/components/ChristmasModeToggle.tsx", import.meta.url), "utf8"),
    readFile(new URL("../../app/globals.css", import.meta.url), "utf8"),
    readFile(new URL("../../app/components/public-site/public-site.css", import.meta.url), "utf8"),
  ]);

  assert.match(login, /<ChristmasModeToggle placement="login" \/>/);
  assert.match(christmasLogin, /<ChristmasModeToggle placement="login" \/>/);
  assert.match(nav, /<ChristmasModeToggle placement="sidebar" \/>/);
  assert.doesNotMatch(header, /ChristmasModeToggle/);
  assert.match(toggle, /if \(!toggleAvailable\) return null/);
  assert.match(toggle, /is-suggested/);
  assert.match(css, /\.christmas-mode-toggle\.is-suggested/);
  assert.match(css, /html\[data-christmas="true"\]/);
  assert.match(publicCss, /html\[data-christmas="true"\]/);
});
