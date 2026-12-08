import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { APP_BRAND, brandFor } from '../../app/lib/branding.ts';
import { detectLocaleFromAcceptLanguage } from '../../app/lib/locale-detect.ts';
import {
  NAV_ITEMS,
  canSeeNavItem,
  visibleNavItems,
  visiblePrimaryNav,
  visibleSecondaryNav,
} from '../../app/lib/navigation.ts';

const OFFICIAL_NAME = 'Sunday for Coptic Orthodox Churches';

test('branding keeps the official English name verbatim in every locale', () => {
  assert.equal(APP_BRAND.en.name, OFFICIAL_NAME);
  assert.equal(APP_BRAND.en.englishName, OFFICIAL_NAME);
  assert.equal(APP_BRAND.ar.englishName, OFFICIAL_NAME);
  assert.match(APP_BRAND.ar.full, /Sunday for Coptic Orthodox Churches/);
});

test('brandFor falls back to Arabic and switches to English explicitly', () => {
  assert.equal(brandFor('en').name, OFFICIAL_NAME);
  assert.equal(brandFor('ar').name, 'مدارس الأحد');
  assert.equal(brandFor(null).name, 'مدارس الأحد');
  assert.equal(brandFor('fr').name, 'مدارس الأحد');
});

test('detectLocaleFromAcceptLanguage honours browser order and fallback', () => {
  assert.equal(detectLocaleFromAcceptLanguage('en-US,en;q=0.9'), 'en');
  assert.equal(detectLocaleFromAcceptLanguage('ar-EG,ar;q=0.9,en;q=0.8'), 'ar');
  assert.equal(detectLocaleFromAcceptLanguage('fr-FR,fr;q=0.9,en;q=0.8'), 'en');
  assert.equal(detectLocaleFromAcceptLanguage('fr-FR'), 'ar');
  assert.equal(detectLocaleFromAcceptLanguage(null), 'ar');
  assert.equal(detectLocaleFromAcceptLanguage(''), 'ar');
});

test('all roles share the same navigation and omit standalone notification, Synaxarium, and seasonal links', () => {
  const hrefs = NAV_ITEMS.map((item) => item.href);
  assert.ok(!hrefs.includes('/notifications'));
  assert.ok(!hrefs.includes('/class-problems'));
  assert.ok(!hrefs.includes('/synaxarium'));
  assert.ok(!hrefs.includes('/settings/seasonal-theme'));
  assert.equal(NAV_ITEMS[NAV_ITEMS.length - 1]?.href, '/news');
  const admin = visibleNavItems({ id: 'a1', name: 'Admin', role: 'admin' });
  const priest = visibleNavItems({ id: 'p1', name: 'Priest', role: 'priest' });
  const servant = visibleNavItems({ id: 's1', name: 'Servant', role: 'servant', permissions: [] });
  assert.deepEqual(priest, admin);
  assert.deepEqual(servant, admin);
});

test('removed seasonal and Synaxarium pages redirect to existing application surfaces', () => {
  const synaxariumPage = readFileSync(new URL('../../app/synaxarium/page.tsx', import.meta.url), 'utf8');
  const seasonalPage = readFileSync(new URL('../../app/settings/seasonal-theme/page.tsx', import.meta.url), 'utf8');
  const notifications = readFileSync(new URL('../../src/server/notifications.ts', import.meta.url), 'utf8');
  assert.match(synaxariumPage, /redirect\('\/notifications'\)/);
  assert.match(seasonalPage, /redirect\('\/dashboard'\)/);
  assert.match(notifications, /'synaxarium', '\/notifications'/);
  assert.match(notifications, /copticDateAr/);
  assert.match(notifications, /summaryAr/);
});

test('class problem box stays linked inside individual class pages and APIs remain intact', () => {
  const classPage = readFileSync(new URL('../../app/classes/[id]/page.tsx', import.meta.url), 'utf8');
  const classProblemsPage = readFileSync(new URL('../../app/classes/[id]/problems/page.tsx', import.meta.url), 'utf8');
  assert.match(classPage, /\/classes\/\$\{classData\.id\}\/problems/);
  assert.match(classProblemsPage, /getClassProblems/);
  assert.match(classProblemsPage, /createClassProblem/);
  assert.match(classProblemsPage, /updateClassProblem/);
});

test('expired access token refreshes for /api/auth/me so active church identity is recovered', () => {
  const api = readFileSync(new URL('../../app/lib/api.ts', import.meta.url), 'utf8');
  assert.match(api, /AUTH_NO_REFRESH_ENDPOINTS/);
  assert.doesNotMatch(api, /AUTH_NO_REFRESH_ENDPOINTS\s*=\s*new Set\(\[[^\]]*'\/api\/auth\/me'/);
  assert.match(api, /!AUTH_NO_REFRESH_ENDPOINTS\.has\(endpointPath\)/);
});

test('shared navigation includes role-specific pages while action visibility remains permission-aware', () => {
  const member = { id: 'u1', name: 'Member', role: 'servant', permissions: ['children.read'] };
  const hrefs = visibleNavItems(member).map((item) => item.href);
  assert.ok(hrefs.includes('/dashboard'));
  assert.ok(hrefs.includes('/children'));
  assert.ok(hrefs.includes('/servants'));
  assert.ok(hrefs.includes('/analytics'));
  assert.equal(canSeeNavItem(member, { href: '/servants', key: 'nav.servants', icon: 'servants', permission: 'servants.read' }), false);
});

test('privileged accounts see every navigation route', () => {
  const admin = { id: 'a1', name: 'Admin', role: 'admin' };
  assert.equal(visibleNavItems(admin).length, NAV_ITEMS.length);
});

test('legacy accounts without a permission array keep broad visibility', () => {
  const legacy = { id: 'l1', name: 'Legacy', role: 'servant' };
  assert.ok(canSeeNavItem(legacy, { href: '/servants', key: 'nav.servants', icon: 'servants', permission: 'servants.read' }));
});

test('an account with an empty RBAC grant list sees no permissioned routes', () => {
  const ungranted = { id: 'u3', name: 'Unassigned', role: 'servant', permissions: [] };
  assert.equal(canSeeNavItem(ungranted, { href: '/analytics', key: 'nav.analytics', icon: 'analytics', permission: 'reports.read' }), false);
});

test('Home displays only the church identity returned by the active tenant endpoint', () => {
  const dashboard = readFileSync(new URL('../../app/dashboard/page.tsx', import.meta.url), 'utf8');
  const identityCard = readFileSync(new URL('../../app/components/ChurchIdentityCard.tsx', import.meta.url), 'utf8');
  const endpoint = readFileSync(new URL('../../app/api/auth/me/route.ts', import.meta.url), 'utf8');
  assert.match(dashboard, /setActiveChurch\(fresh\.church \?\? null\)/);
  assert.match(dashboard, /church=\{activeChurch\}/);
  assert.match(endpoint, /church: \{ id: tenant\.churchId, slug: tenant\.slug, name: tenant\.name \}/);
  assert.match(identityCard, /church\?\.name\?\.trim\(\)/);
  assert.match(identityCard, /t\("church\.identityFallback"\)/);
});

test('class-write gate requires classes.write when RBAC is present', () => {
  const item = { href: '/promotion', key: 'nav.promotion', icon: 'promotion', requiresClassWrite: true };
  assert.equal(canSeeNavItem({ id: '1', name: 'n', role: 'servant', permissions: ['classes.write'] }, item), true);
  assert.equal(canSeeNavItem({ id: '2', name: 'n', role: 'servant', permissions: ['classes.read'] }, item), false);
});

test('primary and secondary navigation partition the same visible set', () => {
  const user = { id: 'u2', name: 'Servant', role: 'servant', permissions: [] };
  const primary = visiblePrimaryNav(user);
  const secondary = visibleSecondaryNav(user);
  const all = visibleNavItems(user);
  assert.equal(primary.length + secondary.length, all.length);
  assert.ok(primary.every((item) => ['/dashboard', '/children', '/attendance', '/follow-ups', '/analytics'].includes(item.href)));
});

test('anonymous visitors see no authenticated navigation', () => {
  assert.equal(visibleNavItems(null).length, 0);
  assert.equal(visibleNavItems(undefined).length, 0);
});
