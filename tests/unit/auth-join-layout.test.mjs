import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

const authLayouts = [
  'app/login/layout.tsx',
  'app/register/layout.tsx',
  'app/forgot-password/layout.tsx',
  'app/reset-password/layout.tsx',
  'app/join/layout.tsx',
];

test('/join carries the same auth CSS and font variables as every other auth route', () => {
  assert.equal(existsSync(resolve(process.cwd(), 'app/join/layout.tsx')), true);

  for (const path of authLayouts) {
    const layout = read(path);
    assert.match(
      layout,
      /import \{ authScreensFontVariables \} from "\.\.\/components\/auth\/auth-screens-fonts";/,
      `${path} must load the auth font variables`,
    );
    assert.match(layout, /import "\.\.\/styles\/auth-screens\.css";/, `${path} must import auth-screens.css`);
    assert.match(
      layout,
      /import "\.\.\/styles\/sunday-school-auth\.css";/,
      `${path} must import sunday-school-auth.css`,
    );
    assert.match(
      layout,
      /<div className=\{authScreensFontVariables\}>\{children\}<\/div>/,
      `${path} must scope the auth font variables to its children`,
    );
  }

  const joinLayout = read('app/join/layout.tsx');
  const registerLayout = read('app/register/layout.tsx');
  assert.equal(
    joinLayout.replace('JoinLayout', 'RegisterLayout'),
    registerLayout,
    '/join must render the same styled shell as /register',
  );
});

test('/join renders the registration experience and keeps the selected church', () => {
  const joinPage = read('app/join/page.tsx');
  const joinFlow = read('app/join/join-church-flow.tsx');
  const registerPage = read('app/register/page.tsx');
  const directory = read('app/churches/church-directory-flow.tsx');
  const churchContext = read('app/components/auth/ChurchContextBar.tsx');
  const registration = read('app/components/auth/RegistrationExperience.tsx');

  assert.match(joinPage, /import JoinChurchFlow from "\.\/join-church-flow"/);
  assert.match(joinPage, /<JoinChurchFlow \/>/);
  assert.match(joinFlow, /import RegisterPage from "\.\.\/register\/page"/);
  assert.match(joinFlow, /<RegisterPage \/>/);
  assert.match(registerPage, /<RegistrationExperience \/>/);

  // Browse Churches links to /join?church=<slug>.
  assert.match(directory, /href=\{`\/join\?church=\$\{encodeURIComponent\(church\.slug\)\}`\}/);

  // The auth screen resolves ?church= into the shared church context and
  // forwards it to the directory lookup, registration payload, and login link.
  assert.match(churchContext, /resolveChurchSlug\(window\.location\.search\)/);
  assert.match(churchContext, /rememberChurchSlug\(fromUrl\)/);
  assert.match(churchContext, /lookupBySlug\(fromUrl\)/);
  assert.match(registration, /const params = new URLSearchParams\(window\.location\.search\);/);
  assert.match(registration, /const initialSlug = params\.get\("church"\)\?\.trim\(\)\.toLowerCase\(\) \|\| "";/);
  assert.match(registration, /if \(\/\^\[a-z0-9-\]\{2,63\}\$\/\.test\(initialSlug\)\) setRequestedChurchSlug\(initialSlug\);/);
  assert.match(registration, /const activeChurchSlug = church\.slug \|\| requestedChurchSlug \|\| churchSlug;/);
  assert.match(registration, /const query = slug \? `\?church=\$\{encodeURIComponent\(slug\)\}` : "";/);
  assert.match(registration, /churchSlug: activeChurchSlug \|\| undefined/);
  assert.match(registration, /href=\{withChurchParam\("\/login", activeChurchSlug\)\}/);
});

test('Arabic and RTL are preserved on the registration route', () => {
  const rootLayout = read('app/layout.tsx');
  const registration = read('app/components/auth/RegistrationExperience.tsx');
  const hero = read('app/components/auth/SundaySchoolAuth.tsx');

  assert.match(rootLayout, /dir=\{localeDirection\(locale\)\}/);
  assert.match(rootLayout, /lang=\{locale\}/);
  assert.match(registration, /const \{ t, locale, setLocale, direction \} = useI18n\(\);/);
  assert.match(registration, /const BackIcon = direction === "rtl" \? ArrowRight : ArrowLeft;/);
  assert.match(registration, /const isAr = locale === "ar";/);
  assert.match(registration, /onToggleLocale=\{\(\) => setLocale\(isAr \? "en" : "ar"\)\}/);
  assert.match(hero, /className="ssa-hero"/);
  assert.match(hero, /dir="auto"/);
});
