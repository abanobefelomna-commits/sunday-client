import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { applyChristmasMode } from "../../app/lib/christmas-mode.ts";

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

  applyChristmasMode(false, root);
  assert.equal(root.attributes.has("data-christmas"), false);
});

test("the provider starts in normal mode and never restores Christmas from storage", async () => {
  const [provider, helper] = await Promise.all([
    readFile(new URL("../../app/components/ChristmasModeProvider.tsx", import.meta.url), "utf8"),
    readFile(new URL("../../app/lib/christmas-mode.ts", import.meta.url), "utf8"),
  ]);

  assert.match(provider, /useState\(false\)/);
  assert.doesNotMatch(provider, /useEffect|StorageEvent|localStorage|sessionStorage|ss_christmas_mode/);
  assert.doesNotMatch(helper, /localStorage|sessionStorage|ss_christmas_mode|Bootstrap/);
});

test("the root layout does not bootstrap Christmas mode before hydration", async () => {
  const layout = await readFile(new URL("../../app/layout.tsx", import.meta.url), "utf8");

  assert.match(layout, /<ChristmasModeProvider>/);
  assert.match(layout, /__html: localeBootstrap/);
  assert.doesNotMatch(layout, /christmasModeBootstrapScript|ss_christmas_mode|data-christmas/);
});

test("the same accessible toggle is wired into sign-in and app navigation", async () => {
  const [toggle, login, nav, header, css, publicCss] = await Promise.all([
    readFile(new URL("../../app/components/ChristmasModeToggle.tsx", import.meta.url), "utf8"),
    readFile(new URL("../../app/login/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../../app/components/BottomNav.tsx", import.meta.url), "utf8"),
    readFile(new URL("../../app/components/AppHeader.tsx", import.meta.url), "utf8"),
    readFile(new URL("../../app/globals.css", import.meta.url), "utf8"),
    readFile(new URL("../../app/components/public-site/public-site.css", import.meta.url), "utf8"),
  ]);

  assert.match(toggle, /aria-pressed=\{enabled\}/);
  assert.match(login, /placement="login"/);
  assert.match(nav, /placement="sidebar"/);
  assert.doesNotMatch(header, /ChristmasModeToggle/);
  assert.match(css, /html\[data-christmas="true"\]/);
<<<<<<< HEAD
  assert.doesNotMatch(publicCss, /html\[data-christmas="true"\]/);
=======
  assert.match(publicCss, /html\[data-christmas="true"\]/);
>>>>>>> 6b59bb1 (feat: complete Christmas mode UI and functionality)
  assert.match(css, /\.christmas-mode-toggle--sidebar/);
});
