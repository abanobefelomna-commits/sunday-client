import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

const globals = read('app/globals.css');
const christmas = read('app/styles/christmas-snowy.css');
const bottomNav = read('app/components/BottomNav.tsx');

test('navigation links have hover feedback only on hover-capable devices', () => {
  const hoverBlocks = [...globals.matchAll(/@media \(hover: hover\) \{([\s\S]*?)\n\}/g)].map((m) => m[1]);
  assert.ok(hoverBlocks.length >= 2, 'expected hover media blocks in globals.css');
  const hoverCss = hoverBlocks.join('\n');

  assert.match(hoverCss, /\.tb2 a:not\(\.on\):hover \{[^}]*background: color-mix\(/);
  assert.match(hoverCss, /\.tb2 a:not\(\.on\):hover \{[^}]*color: var\(--ink\)/);
  assert.match(hoverCss, /\.tb2 a:not\(\.on\):hover \.nav-item-icon \{[^}]*color: var\(--pri\)/);
  assert.match(hoverCss, /\.tb2 a\.on:hover \{[^}]*background: color-mix\(/);
  assert.match(hoverCss, /\.nav-more:hover \{[^}]*color: var\(--pri\)/);

  // Hover selectors must not leak outside the media query.
  const outsideHover = globals.replace(/@media \(hover: hover\) \{[\s\S]*?\n\}/g, '');
  assert.doesNotMatch(outsideHover, /\.tb2 a:hover/);
  assert.doesNotMatch(outsideHover, /\.tb2 a:not\(\.on\):hover/);
  assert.doesNotMatch(outsideHover, /\.nav-more:hover/);
});

test('navigation has visible keyboard focus and an active state', () => {
  assert.match(
    globals,
    /\.tb2 a:focus-visible,\s*\.nav-more:focus-visible \{\s*outline: 2px solid var\(--pri\);\s*outline-offset: -2px;\s*\}/,
  );
  assert.match(globals, /\.tb2 a\.on \{[^}]*color: var\(--pri\)/);
  assert.match(globals, /\.nav-active-indicator \{/);
});

test('Christmas navigation hover and active states cover light and dark themes', () => {
  const hoverBlocks = [...christmas.matchAll(/@media \(hover: hover\) \{([\s\S]*?)\n\}/g)].map((m) => m[1]);
  assert.ok(hoverBlocks.length >= 1, 'expected Christmas hover media block');
  const hoverCss = hoverBlocks.join('\n');

  assert.match(hoverCss, /html\[data-christmas="true"\] \.tb2 a:hover/);
  assert.match(hoverCss, /html\[data-christmas="true"\] \.tb2 \.nav-more:hover/);
  assert.match(hoverCss, /html\[data-christmas="true"\]\[data-theme="dark"\] \.tb2 a:not\(\.on\):hover/);
  assert.match(hoverCss, /html\[data-christmas="true"\]\[data-theme="dark"\] \.tb2 \.nav-more:hover/);
  assert.match(hoverCss, /html\[data-christmas="true"\] \.tb2 a\.on:hover/);

  const outsideHover = christmas.replace(/@media \(hover: hover\) \{[\s\S]*?\n\}/g, '');
  assert.doesNotMatch(outsideHover, /\.tb2 a:hover/);
  assert.doesNotMatch(outsideHover, /\.tb2 \.nav-more:hover/);

  assert.match(christmas, /html\[data-christmas="true"\] \.tb2 a\.on \{/);
  assert.match(christmas, /html\[data-christmas="true"\] \.tb2 a\.on \.nav-item-icon \{/);
});

test('BottomNav marks the active page and exposes keyboard-accessible controls', () => {
  assert.match(bottomNav, /const active = isActive\(item\.href\);/);
  assert.match(bottomNav, /className=\{`\$\{secondaryStyle \? "secondary" : ""\} \$\{active \? "on" : ""\}`\.trim\(\)\}/);
  assert.match(bottomNav, /aria-current=\{active \? "page" : undefined\}/);
  assert.match(bottomNav, /className="nav-item-icon"/);
  assert.match(bottomNav, /className="nav-more"/);
  assert.match(bottomNav, /aria-expanded=\{moreOpen\}/);
  assert.match(bottomNav, /aria-label=\{t\("nav\.moreAria"\)\}/);
});
