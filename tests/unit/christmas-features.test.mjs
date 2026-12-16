import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) =>
  readFile(new URL(`../../${path}`, import.meta.url), "utf8");

test("dashboard values animate via the localized count-up helper", async () => {
  const ui = await read("app/components/ui/index.tsx");

  assert.match(ui, /formatCountUpText/);
  assert.match(ui, /data-xmas-count=/);
  assert.match(ui, /data-xmas-bar=/);
  assert.match(ui, /useChristmasModeOptional/);
});

test("Winter Wonderland interactions are wired to the shared audio engine", async () => {
  const [attendance, classes, chrome, sound, chromeCss] = await Promise.all([
    read("app/attendance/page.tsx"),
    read("app/classes/page.tsx"),
    read("app/components/ChristmasAppChrome.tsx"),
    read("app/components/ChristmasSoundButton.tsx"),
    read("app/components/christmas-neo-brutal.css"),
  ]);

  assert.match(attendance, /xmas-stamp--/);
  assert.match(attendance, /playSfx\("stamp"\)/);
  assert.match(attendance, /stampTimerRef/);
  assert.match(classes, /xmas-lock-shake/);
  assert.match(classes, /playSfx\("lock"\)/);
  assert.match(classes, /event\.key === "Enter" \|\| event\.key === " "/);
  assert.match(chrome, /xmas-assistant-fab/);
  assert.match(chrome, /pathname !== "\/assistant"/);
  assert.match(sound, /subscribeBeat/);
  assert.match(sound, /xmas-music-pulse/);
  assert.match(chromeCss, /@keyframes xmas-music-pulse/);
  assert.match(chromeCss, /\.xmas-assistant-fab/);
  assert.match(chromeCss, /prefers-reduced-motion: reduce/);
});

test("Seasonal theme uses Winter Wonderland tokens, removes Brutalism, and preserves reduced-motion rules", async () => {
  const [css, winterCss, chromeCss] = await Promise.all([
    read("app/globals.css"),
    read("app/styles/winter-wonderland.css"),
    read("app/components/christmas-neo-brutal.css"),
  ]);

  assert.match(css, /@import "\.\/styles\/winter-wonderland\.css";/);
  assert.doesNotMatch(winterCss, /--nb-bd:\s*3px solid #1a0f2e/);
  assert.doesNotMatch(winterCss, /--nb-sh:\s*6px 6px 0 #1a0f2e/);
  assert.match(winterCss, /--ww-glass:/);
  assert.match(winterCss, /\[data-winter-phase="coptic_nativity"\]/);
  assert.match(winterCss, /\[data-winter-phase="extended_winter"\]/);
  assert.match(winterCss, /prefers-reduced-motion: reduce/);
  assert.match(chromeCss, /prefers-reduced-motion: reduce/);
});

test("Christmas login CSS has a valid SVG namespace and scoped pulse", async () => {
  const css = await read("app/components/auth/ChristmasLogin.css");

  assert.match(css, /xmlns='http:\/\/www\.w3\.org\/2000\/svg'/);
  assert.doesNotMatch(css, /xmas-w3\.xmas-org/);
  assert.match(css, /\.xmas-sound-btn--login\.xmas-music-pulse/);
});
