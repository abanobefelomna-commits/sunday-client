import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  DEFAULT_CLASSES,
  PREPARATORY_CLASSES,
  DEFAULT_GRADE_ORDER,
  PREPARATORY_GRADE_ORDER,
  isPreparatoryFinalGrade,
  isPreparatoryGrade,
  nextDefaultGrade,
  SERVICE_DEFAULT_CLASSES,
} from '../../src/server/class-defaults.ts';
import {
  SERVICE_SELECTION_COOKIE,
  explicitServiceKeyFromRequest,
  serviceKeyFromCookieHeader,
  serviceKeyFromRequest,
} from '../../src/server/service-selection.ts';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

test('C1: preparatory defaults are exactly the three preparatory grades', () => {
  assert.deepEqual(
    PREPARATORY_CLASSES.map((item) => item.grade),
    ['prep_first', 'prep_second', 'prep_third'],
  );
  assert.deepEqual(PREPARATORY_GRADE_ORDER, ['prep_first', 'prep_second', 'prep_third']);
  assert.deepEqual(SERVICE_DEFAULT_CLASSES.preparatory, PREPARATORY_CLASSES);
  assert.deepEqual(SERVICE_DEFAULT_CLASSES.sunday_school, DEFAULT_CLASSES);
  assert.equal(new Set(PREPARATORY_CLASSES.map((item) => item.sortOrder)).size, 3);
});

test('C2: Sunday promotion chain is unchanged and preparatory ends at prep_third', () => {
  assert.deepEqual(DEFAULT_GRADE_ORDER, [
    'nursery',
    'first',
    'second',
    'third',
    'fourth',
    'fifth',
    'sixth',
    'general',
  ]);
  assert.equal(nextDefaultGrade('nursery'), 'first');
  assert.equal(nextDefaultGrade('sixth'), 'general');
  assert.equal(nextDefaultGrade('general'), null);

  assert.equal(nextDefaultGrade('prep_first'), 'prep_second');
  assert.equal(nextDefaultGrade('prep_second'), 'prep_third');
  assert.equal(nextDefaultGrade('prep_third'), null);
  assert.equal(nextDefaultGrade(' PREP_SECOND '), 'prep_third');

  assert.equal(nextDefaultGrade(null), null);
  assert.equal(nextDefaultGrade(undefined), null);
  assert.equal(nextDefaultGrade('unknown'), null);

  assert.equal(isPreparatoryFinalGrade('prep_third'), true);
  assert.equal(isPreparatoryFinalGrade('PREP_THIRD'), true);
  assert.equal(isPreparatoryFinalGrade('prep_second'), false);
  assert.equal(isPreparatoryGrade('prep_first'), true);
  assert.equal(isPreparatoryGrade('general'), false);
});

test('C3: preparatory defaults are seeded automatically, keyed by service', () => {
  const classes = read('src/server/classes.ts');
  const provisioning = read('src/server/platform/provisioning.ts');

  assert.match(classes, /for \(const key of \['preparatory', 'secondary'\] as const\)/);
  assert.match(classes, /await ensureOtherServiceClasses\(\)/);
  assert.match(provisioning, /await seedTenantServices\(sql, input\.churchId\)/);

  assert.match(classes, /export async function ensureServiceDefaultClasses/);
  assert.match(classes, /SERVICE_DEFAULT_CLASSES\[serviceKey\]/);
  assert.match(classes, /existing\."serviceId" = \$2/);
  assert.match(classes, /ON CONFLICT DO NOTHING/);
  assert.match(classes, /WHERE "churchId" = \$2 AND "serviceId" IS NULL/);
});

test('C4: promotion accepts a finished-service destination only from a final service class', () => {
  const route = read('app/api/promotion/route.ts');
  const page = read('app/promotion/page.tsx');

  assert.match(route, /isFinalServiceGrade/);
  assert.match(route, /toClassId: string \| null/);
  assert.match(route, /finished: boolean/);
  assert.match(route, /promotion\.toClassId === null/);
  assert.match(route, /إنهاء الخدمة متاح فقط من الصف الأخير في الخدمة/);
  assert.match(route, /SET "classId" = \$1/);

  assert.match(page, /FINISHED_DESTINATION/);
  assert.match(page, /منتهي الخدمة/);
  assert.match(page, /toClassId: null, finished: true/);
  assert.match(page, /isFinalServiceGrade/);
  assert.match(page, /isPreparatoryFinalGrade/);
  assert.match(page, /row\.toClassId === null/);
});

test('C5: request-scoped service selection parses query, header and cookie', () => {
  const query = new Request('http://localhost/api/children?service=preparatory');
  const header = new Request('http://localhost/api/children', {
    headers: { 'x-service-key': 'sunday_school' },
  });
  const cookie = new Request('http://localhost/api/children', {
    headers: { cookie: `theme=dark; ${SERVICE_SELECTION_COOKIE}=secondary` },
  });
  const both = new Request('http://localhost/api/children?service=preparatory', {
    headers: { cookie: `${SERVICE_SELECTION_COOKIE}=secondary` },
  });
  const none = new Request('http://localhost/api/children');

  assert.equal(serviceKeyFromRequest(query), 'preparatory');
  assert.equal(explicitServiceKeyFromRequest(query), 'preparatory');
  assert.equal(serviceKeyFromRequest(header), 'sunday_school');
  assert.equal(serviceKeyFromRequest(cookie), 'secondary');
  assert.equal(serviceKeyFromRequest(both), 'preparatory');
  assert.equal(serviceKeyFromRequest(none), null);
  assert.equal(serviceKeyFromCookieHeader(null), null);
  assert.equal(serviceKeyFromCookieHeader('ss_service='), null);
});

test('C5: the request service narrows class scope and reports switcher options', () => {
  const context = read('src/server/tenant/context.ts');
  const tenantRoute = read('src/server/tenant/route.ts');
  const middleware = read('src/server/middleware.ts');

  assert.match(context, /requestedServiceKey\?: string \| null/);
  assert.match(tenantRoute, /serviceKeyFromRequest/);
  assert.match(tenantRoute, /withServiceSelection/);
  assert.match(middleware, /getTenantContext\(\)\?\.requestedServiceKey/);
  assert.match(middleware, /loadServiceClassIds\(\[selectedServiceId\]\)/);
  assert.match(middleware, /classIds = classIds\.filter/);
  assert.match(middleware, /availableServices/);
  assert.match(middleware, /readExplicitServiceKey\(req\)/);
});

test('C6: registration selects a service and creates a pending membership', () => {
  const route = read('app/api/auth/register/route.ts');
  const publicClasses = read('app/api/public/church-classes/route.ts');
  const page = read('app/components/auth/RegistrationExperience.tsx');

  assert.match(route, /listActiveServices\(\)/);
  assert.match(route, /normalizeServiceKey\(body\.serviceKey\)/);
  assert.match(route, /serviceScopedRegistration/);
  assert.match(route, /status: 'pending'/);
  assert.match(route, /requestedServiceKey/);
  assert.match(route, /الفصل المختار لا يتبع الخدمة المحددة/);

  assert.match(publicClasses, /listActiveServices\(\)/);
  assert.match(publicClasses, /services: services\.map/);
  assert.match(publicClasses, /serviceId/);

  assert.match(page, /interface PublicService/);
  assert.match(page, /chooseServiceTitle/);
  // The service is sent only when the service step applies to the chosen role
  // (a priest registers once for the whole church).
  assert.match(
    page,
    /serviceKey:\s*serviceStepRequired && selectedRole !== "priest" \? selectedServiceKey : undefined/,
  );
  assert.match(page, /selectedServiceKey/);
});

test('C7: pending service approvals are scoped to administered services', () => {
  const route = read('app/api/service-memberships/route.ts');
  const tools = read('app/servants/church-membership-tools.tsx');

  assert.match(route, /user_service_memberships/);
  assert.match(route, /m\."status" = 'pending'/);
  assert.match(route, /access\.adminServiceIds/);
  assert.match(route, /service_membership\.approved/);
  assert.match(route, /service_membership\.rejected/);
  assert.match(route, /service-membership-result/);

  assert.match(tools, /\/api\/service-memberships/);
  assert.match(tools, /decideServiceRequest/);
  assert.match(tools, /service-membership-requests/);
});

test('C8: class-leader tools stay inside the active service scope', () => {
  const requests = read('app/api/class-leader-requests/route.ts');
  const invitations = read('app/api/class-leader-invitations/route.ts');

  // Requests are visible/decidable only for classes of the selected service
  // AND of services the reviewer administers; a foreign request is reported
  // as missing.
  assert.match(requests, /classScope !== null && !classScope\.includes\(candidate\.classId\)/);
  assert.match(requests, /loadServiceClassIds\(access\.adminServiceIds \?\? \[\]\)/);
  assert.match(requests, /access\.classIds\.filter\(\(id\) => administered\.has\(id\)\)/);
  assert.match(requests, /canReviewMembershipRequests/);
  assert.match(requests, /c\."id" = ANY\(\$5::uuid\[\]\)/);
  assert.match(requests, /c\."id" = ANY\(\$4::uuid\[\]\)/);

  assert.match(invitations, /isClassInServiceScope\(access, target\.id\)/);
  assert.match(invitations, /classScope/);
  assert.match(invitations, /"id" = ANY\(\$2::uuid\[\]\)/);
});

test('C9: a class without serviceId is still Sunday school', () => {
  const services = read('src/server/services.ts');
  const publicClasses = read('app/api/public/church-classes/route.ts');

  assert.match(services, /s\."key" = 'sunday_school' AND s\."id" = ANY\(\$1::uuid\[\]\)/);
  assert.match(services, /"serviceId" IS NULL/);

  assert.match(publicClasses, /sundayServiceId/);
  assert.match(publicClasses, /"serviceId" IS NULL AND \$2::uuid IS NOT NULL/);
  assert.match(publicClasses, /'sunday_school'/);
});

test('C10: the header switcher persists the choice and offers every service', () => {
  const header = read('app/components/AppHeader.tsx');

  assert.match(header, /selectedServiceKey/);
  assert.match(header, /`ss_service=\$\{serviceKey\}; path=\/; max-age=31536000; samesite=lax`/);
  assert.match(header, /"ss_service=; path=\/; max-age=0; samesite=lax"/);
  assert.match(header, /كل الخدمات/);
});

