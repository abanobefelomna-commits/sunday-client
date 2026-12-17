import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

const provider = read('app/components/ChristmasModeProvider.tsx');
const login = read('app/login/page.tsx');
const experience = read('app/components/auth/ChristmasLoginExperience.tsx');
const registration = read('app/components/auth/RegistrationExperience.tsx');
const styles = read('app/components/auth/ChristmasLogin.css');

test('Christmas Mode starts off by default and the real login is rendered by default', () => {
  assert.match(provider, /useState<ChristmasModePreference>\(null\)/);
  assert.match(provider, /useSyncExternalStore\(/);
  assert.match(provider, /CHRISTMAS_MODE_STORAGE_KEY/);
  assert.match(login, /<ChristmasModeToggle placement="login" \/>/);
  assert.match(login, /if \(christmasMode\.enabled\)/);
  assert.match(login, /<ChristmasLoginExperience[\s\S]*onSubmit=\{handleSubmit\}/);
  assert.match(login, /loginUser\(identifier\.trim\(\), password\)/);
});

test('Santa discovers visible field groups in DOM order and submits last', () => {
  assert.match(experience, /querySelectorAll<HTMLElement>\("\[data-christmas-field\], \[data-christmas-submit\]"\)/);
  assert.match(experience, /element\.closest\("\[hidden\], \[inert\]"\)/);
  assert.match(experience, /getComputedStyle\(element\)\.display === "none"/);
  assert.match(experience, /const submit = visible\.filter\(\(element\) => element\.hasAttribute\("data-christmas-submit"\)\)/);
  assert.match(experience, /return \[\.\.\.visible\.filter\(\(element\) => !element\.hasAttribute\("data-christmas-submit"\)\), \.\.\.submit\]/);
  assert.match(experience, /animatedGroupsRef\.current\.has\(group\)/);
  assert.match(experience, /animatedGroupsRef\.current\.add\(item\)/);
  assert.match(experience, /onAnimationStageChange=\{handleRegistrationStage\}/);
  assert.match(experience, /registerStageRun/);
});

test('Christmas CSS is scoped to its login root and declares Christmas fonts with fallbacks', () => {
  assert.match(styles, /^\[data-christmas-login\]/m);
  assert.doesNotMatch(styles, /(?:^|,)\s*(?:html|body|:root|\.root)(?:\s|[.#[:{])/m);
  assert.doesNotMatch(styles, /@import\s+url\(["']?https?:/i);
  assert.match(styles, /Bagel Fat One/);
  assert.match(styles, /Lalezar/);
  assert.match(styles, /Cairo/);
  assert.match(styles, /system-ui/);
});

test('embedded registration marks all visible sections for Santa without replacing its real form', () => {
  assert.match(registration, /embedded\?: boolean/);
  assert.match(registration, /onAnimationStageChange\?: \(stage: string\) => void/);
  assert.match(registration, /data-christmas-field/);
  assert.match(registration, /data-christmas-submit/);
  for (const fieldId of ['name', 'email', 'phone', 'password', 'confirmPassword']) {
    assert.match(registration, new RegExp(`id="${fieldId}"`));
  }
  assert.match(registration, /registerUser\(/);
  assert.doesNotMatch(registration, /demo|fake|placeholder-api/i);
});
