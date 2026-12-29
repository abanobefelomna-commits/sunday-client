import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const login = () => read('app/login/page.tsx');
const register = () => read('app/components/auth/RegistrationExperience.tsx');

test('the login intro plays on every visit, except when arriving from registration', () => {
  assert.doesNotMatch(login() + read('app/layout.tsx'), /ss_intro_seen|data-intro-seen/);
  assert.doesNotMatch(read('app/styles/sunday-school-auth.css'), /data-intro-seen/);
  assert.match(login(), /useArrivedBySwitch\(\)/);
  assert.match(login(), /useState\(!arrivedBySwitch\)/);
});

test('sign-in and registration switch with the sliding panel', () => {
  assert.ok(existsSync(new URL('../../app/components/auth/auth-switch.tsx', import.meta.url)));
  assert.match(login(), /<AuthSwitchLink\s+to="signup"/);
  assert.equal(register().match(/<AuthSwitchLink\s+to="login"/g)?.length, 2);
});

test('signing up still has one path: the login page links to /register', () => {
  assert.doesNotMatch(login(), /registerUser|handleRegister/);
  assert.match(login(), /withChurchParam\("\/register", church\.slug\)/);
});
