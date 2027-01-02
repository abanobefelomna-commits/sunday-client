import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

const snowy = read('app/styles/christmas-snowy.css');
const phoneNav = read('app/styles/christmas-phone-nav.css');
const styles = read('app/components/ChristmasSnowyStyles.tsx');
const navigation = read('app/lib/navigation.ts');

test('RTL drawer does not re-flip logical properties (enters and leaves on the right)', () => {
  const rtl = snowy.match(
    /html\[data-christmas="true"\]\[dir="rtl"\] \.tb2,\s*html\[data-christmas="true"\]\[dir="rtl"\] body:has\(\.dashboard-page\) \.tb2 \{([\s\S]*?)\n\}/,
  );
  assert.ok(rtl, 'RTL .tb2 block not found');
  const body = rtl[1].replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(body, /inset-inline-(start|end)/);
  assert.doesNotMatch(body, /border-inline-(start|end)/);
  assert.match(body, /transform:\s*translateX\(104%\)/);
});

test('off-canvas drawer is tablet-only; phones use the bottom bar', () => {
  assert.match(snowy, /@media \(min-width: 768px\) and \(max-width: 1023px\) \{[\s\S]*?\.xmas-menu-btn/);
  assert.match(phoneNav, /@media \(max-width: 767px\)/);
  assert.match(phoneNav, /\.xmas-menu-btn[\s\S]*?display:\s*none/);
});

test('phone nav stylesheet is imported last', () => {
  const imports = [...styles.matchAll(/import "\.\.\/styles\/([\w-]+\.css)"/g)].map((m) => m[1]);
  assert.equal(imports.at(-1), 'christmas-phone-nav.css');
});

test('primary nav keeps four items and moves analytics to More', () => {
  const m = navigation.match(/PRIMARY_NAV_HREFS[^=]*=\s*\[([^\]]*)\]/);
  assert.ok(m, 'PRIMARY_NAV_HREFS not found');
  const hrefs = [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
  assert.equal(hrefs.length, 4);
  assert.ok(!hrefs.includes('/analytics'));
});
