import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

test('the login intro is shown only on the first visit to this device', () => {
  const layout = read('app/layout.tsx');
  const login = read('app/login/page.tsx');
  const css = read('app/styles/sunday-school-auth.css');
  assert.match(login, /ss_intro_seen=1; Max-Age=31536000; Path=\/; SameSite=Lax/);
  assert.match(layout, /cookieStore\.get\("ss_intro_seen"\)/);
  assert.match(layout, /data-intro-seen/);
  assert.match(css, /:root\[data-intro-seen\] \.ssa-intro\s*\{\s*display: none;/);
});

test('signing up has one path: the login page links to /register', () => {
  const login = read('app/login/page.tsx');
  assert.doesNotMatch(login, /registerUser|handleRegister/);
  assert.match(login, /withChurchParam\("\/register", church\.slug\)/);
});
