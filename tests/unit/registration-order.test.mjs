import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

const page = read('app/components/auth/RegistrationExperience.tsx');
const route = read('app/api/auth/register/route.ts');
const services = read('src/server/services.ts');
const joinServiceRoute = read('app/api/service-memberships/join/route.ts');

function sliceBetween(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.ok(start >= 0, `missing ${startMarker}`);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.ok(end > start, `missing ${endMarker}`);
  return source.slice(start, end);
}

test('multi-service registration renders the service step before the role step', () => {
  assert.match(page, /const \[selectedServiceKey, setSelectedServiceKey\] = useState\(""\);/);
  assert.match(page, /const \[serviceConfirmed, setServiceConfirmed\] = useState\(false\);/);
  assert.match(page, /const needsServiceChoice = services\.length > 1;/);
  assert.match(page, /const serviceStepRequired = needsServiceChoice;/);
  assert.match(page, /const serviceReady = !serviceStepRequired \|\| serviceConfirmed;/);

  const serviceStep = sliceBetween(page, 'const showServiceSelection = Boolean(', 'const showRoleSelection = Boolean(');
  assert.match(serviceStep, /serviceStepRequired/);
  assert.match(serviceStep, /!serviceConfirmed/);
  assert.match(serviceStep, /!selectedRole/);

  const roleStep = sliceBetween(page, 'const showRoleSelection = Boolean(', 'const showCodeEntry =');
  assert.match(roleStep, /serviceReady/);
  assert.match(roleStep, /!selectedRole/);

  // In the rendered form the service section appears before the role section.
  const serviceRender = page.indexOf('{showServiceSelection && (');
  const roleRender = page.indexOf('{showRoleSelection && (');
  assert.ok(serviceRender > 0 && roleRender > serviceRender, 'service step must render before role step');

  // Code entry and the form are gated on the confirmed service.
  assert.match(page, /const showCodeEntry =\s*\(selectedRole === "admin" \|\| selectedRole === "priest"\) && serviceReady;/);
  assert.match(page, /\(\(selectedRole === "servant" \|\| selectedRole === "class_leader"\) && serviceReady\)/);
});

test('no service is auto-selected; the applicant must choose and confirm one', () => {
  const directoryEffect = sliceBetween(page, 'const loadDirectory = async () => {', 'const validateChurchCode = async () => {');
  assert.doesNotMatch(directoryEffect, /nextServices\[0\]/);
  assert.doesNotMatch(directoryEffect, /setSelectedServiceKey\([^)]*nextServices/);
  assert.match(
    directoryEffect,
    /setSelectedServiceKey\(\(current\) =>\s*current && nextServices\.some\(\(service\) => service\.key === current\) \? current : ""/,
  );

  assert.match(page, /const chooseService = \(key: string\) => \{/);
  assert.match(page, /onClick=\{\(\) => chooseService\(service\.key\)\}/);
  assert.match(page, /disabled=\{!selectedServiceKey \|\| classesLoading\}/);
  assert.match(page, /data-service-continue/);

  const confirmService = sliceBetween(page, 'const confirmService = () => {', 'const changeService = () => {');
  assert.match(confirmService, /if \(!selectedServiceKey\)/);
  assert.match(confirmService, /setServiceConfirmed\(true\)/);
});

test('choosing a role keeps the confirmed service; changing service returns to the service step', () => {
  const selectRole = sliceBetween(page, 'const selectRole = (role: RegistrationRole) => {', 'const chooseService = (key: string) => {');
  assert.doesNotMatch(selectRole, /setServiceConfirmed\(false\)/);
  assert.doesNotMatch(selectRole, /setSelectedServiceKey\(/);

  const changeService = sliceBetween(page, 'const changeService = () => {', 'const returnToRoleSelection = () => {');
  assert.match(changeService, /setSelectedRole\(null\)/);
  assert.match(changeService, /setServiceConfirmed\(false\)/);
  assert.match(page, /onClick=\{changeService\}/);
  assert.match(page, /data-change-service/);

  const returnToRole = sliceBetween(page, 'const returnToRoleSelection = () => {', 'const returnFromRegistration = () => {');
  assert.match(returnToRole, /setSelectedRole\(null\)/);
  assert.doesNotMatch(returnToRole, /setServiceConfirmed\(false\)/);
  assert.doesNotMatch(returnToRole, /setSelectedServiceKey\(/);
});

test('registration payload sends serviceKey for servants/leaders/admins but never for priests', () => {
  const payload = sliceBetween(page, 'const result = await registerUser({', '\n      });');
  assert.match(
    payload,
    /serviceKey:\s*serviceStepRequired && selectedRole !== "priest" \? selectedServiceKey : undefined/,
  );
  assert.doesNotMatch(payload, /^\s*role\s*:/m);
  assert.doesNotMatch(payload, /^\s*grades\s*:/m);
});

test('server requires a valid service in multi-service churches and auto-assigns a single service', () => {
  assert.match(
    route,
    /const activeServices = authorizedRole === 'priest' \|\| roleRequest === 'priest'\s*\?\s*\[\]\s*:\s*await listActiveServices\(\);/,
  );
  assert.match(
    route,
    /const serviceScopedRegistration = activeServices\.length > 1 && authorizedRole !== 'priest';/,
  );
  assert.match(
    route,
    /if \(serviceScopedRegistration\) \{\s*const match = activeServices\.find\(\s*\(service\) => service\.key === requestedServiceKeyInput,\s*\);\s*if \(!match\) \{\s*return badRequest\('اختر الخدمة التي تريد الانضمام إليها'\);\s*\}\s*requestedServiceKey = match\.key;/,
  );
  assert.match(route, /else if \(activeServices\.length === 1\) \{\s*requestedServiceKey = activeServices\[0\]\.key;/);

  // Priest registration creates no service membership at all.
  assert.match(route, /if \(authorizedRole === 'admin'\) \{/);
  assert.match(route, /else if \(!isPrivileged\) \{/);
  assert.match(route, /role: leadershipRequestIntent \? 'class_leader' : 'servant',\s*status: 'pending'/);
  assert.match(route, /await grantSingleActiveServiceMembership\(user\.id, 'servant'\)/);
});

test('server validates admin code service, class service, and duplicate accounts', () => {
  assert.match(
    route,
    /if \(requestedServiceKeyInput && requestedServiceKeyInput !== adminCodeService\) \{\s*return badRequest\('رمز المسؤول مخصص لخدمة أخرى غير التي اخترتها'\);/,
  );
  assert.match(route, /JOIN "services" s ON s\."id" = c\."serviceId"/);
  assert.match(route, /if \(!inService\?\.present\) \{\s*return badRequest\('الفصل المختار لا يتبع الخدمة المحددة'\);/);

  assert.match(route, /const \[existing, emailTakenGlobally\] = await Promise\.all\(\[/);
  assert.match(route, /if \(existing \|\| emailTakenGlobally\) \{\s*return conflict\(/);
});

test('existing service memberships are preserved when joining or registering for a service', () => {
  assert.match(services, /ON CONFLICT \("userId", "serviceId"\) DO UPDATE/);
  assert.match(services, /ON CONFLICT \("userId", "serviceId"\) DO NOTHING/);
  assert.doesNotMatch(route, /DELETE FROM "user_service_memberships"/);
  assert.match(joinServiceRoute, /A new service never creates a new account: it adds one membership/);
  assert.match(joinServiceRoute, /if \(target\.membership\?\.status === 'pending'\)/);
  assert.match(joinServiceRoute, /if \(target\.membership\?\.status === 'active' && role !== 'admin'\)/);
  assert.match(joinServiceRoute, /createServiceMembershipRequest\(/);
});
