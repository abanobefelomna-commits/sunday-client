import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  applyChristmasMode,
  CHRISTMAS_MODE_ENABLED_VALUE,
  CHRISTMAS_MODE_STORAGE_KEY,
  christmasModeBootstrapScript,
  isChristmasModeEnabled,
} from "../../app/lib/christmas-mode.ts";

function makeRoot() {
  const attributes = new Map();
  return {
    attributes,
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: (name) => attributes.delete(name),
  };
}

test("Christmas mode is enabled only by its explicit local preference", () => {
  assert.equal(isChristmasModeEnabled(CHRISTMAS_MODE_ENABLED_VALUE), true);
  assert.equal(isChristmasModeEnabled("disabled"), false);
  assert.equal(isChristmasModeEnabled(null), false);
  assert.equal(isChristmasModeEnabled(undefined), false);
});

test("applying the preference updates the root attribute and persists the choice", () => {
  const root = makeRoot();
  const saved = [];

  applyChristmasMode(true, root, (value) => saved.push(value));
  assert.equal(root.attributes.get("data-christmas"), "true");
  assert.deepEqual(saved, ["enabled"]);

  applyChristmasMode(false, root, (value) => saved.push(value));
  assert.equal(root.attributes.has("data-christmas"), false);
  assert.deepEqual(saved, ["enabled", "disabled"]);
});

test("blocked storage does not prevent changing the visual mode", () => {
  const root = makeRoot();
  applyChristmasMode(true, root, () => {
    throw new Error("storage unavailable");
  });
  assert.equal(root.attributes.get("data-christmas"), "true");
});

test("the root bootstrap restores the saved theme before hydration", async () => {
  const layout = await readFile(new URL("../../app/layout.tsx", import.meta.url), "utf8");
  const script = christmasModeBootstrapScript();

  assert.match(script, new RegExp(CHRISTMAS_MODE_STORAGE_KEY));
  assert.match(script, /localStorage\.getItem/);
  assert.match(script, /setAttribute\(\"data-christmas\",\"true\"\)/);
  assert.match(layout, /christmasModeBootstrapScript\(\)/);
  assert.match(layout, /suppressHydrationWarning/);
});

test("the same accessible toggle is wired into sign-in and app navigation", async () => {
  const [toggle, login, nav, header, css] = await Promise.all([
    readFile(new URL("../../app/components/ChristmasModeToggle.tsx", import.meta.url), "utf8"),
    readFile(new URL("../../app/login/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../../app/components/BottomNav.tsx", import.meta.url), "utf8"),
    readFile(new URL("../../app/components/AppHeader.tsx", import.meta.url), "utf8"),
    readFile(new URL("../../app/globals.css", import.meta.url), "utf8"),
  ]);

  assert.match(toggle, /aria-pressed=\{enabled\}/);
  assert.match(login, /placement="login"/);
  assert.match(nav, /placement="sidebar"/);
  assert.doesNotMatch(header, /ChristmasModeToggle/);
  assert.match(css, /html\[data-christmas="true"\]/);
  assert.match(css, /\.christmas-mode-toggle--sidebar/);
});
