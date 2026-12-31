import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  NEWS_SERVICE_JOIN,
  audienceServiceIds,
  canManageNewsPostService,
  canReadServicePost,
  newsAudienceFromAccess,
  publishableServices,
  resetNewsServiceSchemaCacheForTests,
  resolveNewsPublishService,
  setNewsServiceSchemaProbeForTests,
  toServiceBadge,
} from '../../src/server/news-service.ts';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

const SUNDAY = '11111111-1111-4111-8111-111111111111';
const PREP = '22222222-2222-4222-8222-222222222222';
const SECONDARY = '33333333-3333-4333-8333-333333333333';

const SERVICES = [
  { id: SUNDAY, key: 'sunday_school', name: 'مدارس الأحد' },
  { id: PREP, key: 'preparatory', name: 'إعدادي' },
  { id: SECONDARY, key: 'secondary', name: 'ثانوي' },
];

const KEY_BY_ID = {
  [SUNDAY]: 'sunday_school',
  [PREP]: 'preparatory',
  [SECONDARY]: 'secondary',
};

function access(overrides = {}) {
  return {
    privileged: false,
    classIds: [],
    userId: 'user-1',
    role: 'servant',
    servantId: null,
    servantRole: null,
    permissions: [],
    serviceScoped: true,
    allServices: false,
    serviceIds: [],
    adminServiceIds: [],
    serviceKeyById: KEY_BY_ID,
    availableServices: SERVICES,
    selectedServiceId: null,
    ...overrides,
  };
}

const priest = () =>
  access({
    privileged: true,
    role: 'priest',
    allServices: true,
    serviceIds: [SUNDAY, PREP, SECONDARY],
    adminServiceIds: [SUNDAY, PREP, SECONDARY],
  });

const prepAdmin = (overrides = {}) =>
  access({
    privileged: true,
    role: 'admin',
    serviceIds: [PREP],
    adminServiceIds: [PREP],
    ...overrides,
  });

const request = (path = '/api/news') => new Request(`https://church.test${path}`, { method: 'POST' });

async function withNewsServiceSchema(present, run) {
  resetNewsServiceSchemaCacheForTests();
  setNewsServiceSchemaProbeForTests(async () => present);
  try {
    return await run();
  } finally {
    resetNewsServiceSchemaCacheForTests();
  }
}

test('priest reads Sunday school, preparatory and secondary posts in one audience', () => {
  const audience = newsAudienceFromAccess(priest());
  assert.deepEqual(audience, { restricted: false });
  assert.equal(audienceServiceIds(audience), null);

  const posts = [
    { id: 'p-sunday', serviceId: SUNDAY },
    { id: 'p-prep', serviceId: PREP },
    { id: 'p-secondary', serviceId: SECONDARY },
    { id: 'p-legacy', serviceId: null },
  ];
  assert.deepEqual(
    posts.filter((post) => canReadServicePost(audience, post.serviceId)).map((post) => post.id),
    ['p-sunday', 'p-prep', 'p-secondary', 'p-legacy'],
  );
});

test('each service account reads only its active authorized service(s)', () => {
  const sundayOnly = newsAudienceFromAccess(access({ serviceIds: [SUNDAY] }));
  const prepAdminAudience = newsAudienceFromAccess(prepAdmin());
  const secondaryMember = newsAudienceFromAccess(access({ serviceIds: [SECONDARY] }));
  const prepAndSecondary = newsAudienceFromAccess(
    access({ serviceIds: [PREP, SECONDARY] }),
  );

  assert.deepEqual(sundayOnly, { restricted: true, serviceIds: [SUNDAY] });
  assert.deepEqual(prepAdminAudience, { restricted: true, serviceIds: [PREP] });
  assert.deepEqual(secondaryMember, { restricted: true, serviceIds: [SECONDARY] });

  // Sunday school / preparatory / secondary combination is intersected with
  // the account's own memberships, never unioned with other services.
  assert.equal(canReadServicePost(sundayOnly, SUNDAY), true);
  assert.equal(canReadServicePost(sundayOnly, PREP), false);
  assert.equal(canReadServicePost(sundayOnly, SECONDARY), false);
  assert.equal(canReadServicePost(sundayOnly, null), false);

  assert.equal(canReadServicePost(prepAdminAudience, PREP), true);
  assert.equal(canReadServicePost(prepAdminAudience, SUNDAY), false);
  assert.equal(canReadServicePost(prepAdminAudience, SECONDARY), false);

  assert.equal(canReadServicePost(prepAndSecondary, PREP), true);
  assert.equal(canReadServicePost(prepAndSecondary, SECONDARY), true);
  assert.equal(canReadServicePost(prepAndSecondary, SUNDAY), false);
});

test('empty or missing service scope reads nothing in a multi-service church', () => {
  const noMembership = newsAudienceFromAccess(access({ serviceIds: [] }));
  assert.deepEqual(noMembership, { restricted: true, serviceIds: [] });
  assert.deepEqual(audienceServiceIds(noMembership), []);
  assert.equal(canReadServicePost(noMembership, SUNDAY), false);
  assert.equal(canReadServicePost(noMembership, PREP), false);
  assert.equal(canReadServicePost(noMembership, null), false);

  const missingMembership = newsAudienceFromAccess(access({ serviceIds: undefined }));
  assert.deepEqual(missingMembership, { restricted: true, serviceIds: [] });
});

test('duplicate memberships never duplicate the service filter', () => {
  const audience = newsAudienceFromAccess(access({ serviceIds: [PREP, PREP, PREP] }));
  assert.deepEqual(audience, { restricted: true, serviceIds: [PREP] });
});

test('legacy and single-service churches keep the unfiltered feed', () => {
  for (const legacy of [
    access({ serviceScoped: false, serviceIds: [] }),
    access({ serviceScoped: false, serviceIds: [SUNDAY] }),
    access({ serviceScoped: undefined, serviceIds: [] }),
  ]) {
    const audience = newsAudienceFromAccess(legacy);
    assert.deepEqual(audience, { restricted: false });
    assert.equal(audienceServiceIds(audience), null);
    assert.equal(canReadServicePost(audience, SUNDAY), true);
    assert.equal(canReadServicePost(audience, null), true);
  }
});

test('service badges resolve from the owning service and keep the three service keys', () => {
  assert.deepEqual(toServiceBadge(SUNDAY, 'sunday_school', 'مدارس الأحد'), {
    id: SUNDAY,
    key: 'sunday_school',
    name: 'مدارس الأحد',
  });
  assert.deepEqual(toServiceBadge(PREP, 'preparatory', null), {
    id: PREP,
    key: 'preparatory',
    name: 'preparatory',
  });
  assert.deepEqual(toServiceBadge(SECONDARY, 'secondary', 'ثانوي'), {
    id: SECONDARY,
    key: 'secondary',
    name: 'ثانوي',
  });
  assert.equal(toServiceBadge(null, 'preparatory', 'إعدادي'), null);
  assert.equal(toServiceBadge(PREP, 'unknown', 'إعدادي'), null);
  assert.equal(toServiceBadge(PREP, null, 'إعدادي'), null);
});

test('feed join resolves missing legacy serviceId to Sunday school and is one-to-one', () => {
  assert.match(NEWS_SERVICE_JOIN, /LEFT JOIN "services" ns/);
  assert.match(NEWS_SERVICE_JOIN, /ns\."id" = COALESCE\(/);
  assert.match(NEWS_SERVICE_JOIN, /n\."serviceId"/);
  assert.match(NEWS_SERVICE_JOIN, /WHERE "key" = 'sunday_school' LIMIT 1/);
  assert.doesNotMatch(NEWS_SERVICE_JOIN, /news_likes|news_comments|user_service_memberships/);
});

test('editing or deleting another post requires authority over its own service', () => {
  assert.equal(canManageNewsPostService(access({ serviceScoped: false }), SUNDAY), true);
  assert.equal(canManageNewsPostService(access({ serviceScoped: false }), null), true);
  assert.equal(canManageNewsPostService(priest(), SUNDAY), true);
  assert.equal(canManageNewsPostService(priest(), SECONDARY), true);

  const admin = prepAdmin();
  assert.equal(canManageNewsPostService(admin, PREP), true);
  assert.equal(canManageNewsPostService(admin, SUNDAY), false);
  assert.equal(canManageNewsPostService(admin, SECONDARY), false);
  assert.equal(canManageNewsPostService(admin, null), false);

  const writer = access({
    serviceIds: [PREP],
    permissions: ['news.write'],
  });
  assert.equal(canManageNewsPostService(writer, PREP), false);
  assert.equal(canManageNewsPostService(writer, SUNDAY), false);
});

test('publishable services are limited to what the server allows the account to publish', () => {
  assert.deepEqual(publishableServices(access({ serviceScoped: false })), []);
  assert.deepEqual(
    publishableServices(priest()).map((service) => service.key),
    ['sunday_school', 'preparatory', 'secondary'],
  );
  assert.deepEqual(
    publishableServices(prepAdmin()).map((service) => service.key),
    ['preparatory'],
  );
  assert.deepEqual(
    publishableServices(
      access({
        serviceIds: [PREP, SECONDARY],
        permissions: ['news.write'],
      }),
    ).map((service) => service.key),
    ['preparatory', 'secondary'],
  );
  // A plain member without news.write or admin membership cannot publish.
  assert.deepEqual(publishableServices(access({ serviceIds: [PREP] })), []);
  // An administered service that is not in the available services stays hidden.
  assert.deepEqual(
    publishableServices(prepAdmin({ availableServices: SERVICES.slice(0, 1) })),
    [],
  );
});

test('publishing resolves the client hint against trusted service access', async () => {
  await withNewsServiceSchema(true, async () => {
    // Priest: any active service is allowed.
    const priestChoice = await resolveNewsPublishService(priest(), request(), 'secondary');
    assert.deepEqual(priestChoice, { ok: true, serviceId: SECONDARY });
    const priestSelected = await resolveNewsPublishService(
      access({
        ...priest(),
        selectedServiceId: PREP,
      }),
      request(),
    );
    assert.deepEqual(priestSelected, { ok: true, serviceId: PREP });
    const priestAmbiguous = await resolveNewsPublishService(priest(), request());
    assert.equal(priestAmbiguous.ok, false);
    assert.equal(priestAmbiguous.status, 400);

    // Service admin: only the administered service, even when a member elsewhere.
    const adminMemberElsewhere = prepAdmin({ serviceIds: [PREP, SUNDAY] });
    assert.deepEqual(
      await resolveNewsPublishService(adminMemberElsewhere, request(), 'preparatory'),
      { ok: true, serviceId: PREP },
    );
    const crossService = await resolveNewsPublishService(
      adminMemberElsewhere,
      request(),
      'sunday_school',
    );
    assert.equal(crossService.ok, false);
    assert.equal(crossService.status, 403);
    const forgedSelected = await resolveNewsPublishService(
      prepAdmin({ serviceIds: [PREP, SUNDAY], selectedServiceId: SUNDAY }),
      request(),
    );
    assert.equal(forgedSelected.ok, false);
    assert.equal(forgedSelected.status, 403);
    const ambiguous = await resolveNewsPublishService(adminMemberElsewhere, request());
    assert.equal(ambiguous.ok, false);
    assert.equal(ambiguous.status, 400);

    // Account with news.write publishes only inside its own active services.
    const writer = access({
      serviceIds: [PREP],
      permissions: ['news.write'],
    });
    assert.deepEqual(await resolveNewsPublishService(writer, request(), 'preparatory'), {
      ok: true,
      serviceId: PREP,
    });
    const writerDefault = await resolveNewsPublishService(writer, request());
    assert.deepEqual(writerDefault, { ok: true, serviceId: PREP });
    const writerCross = await resolveNewsPublishService(writer, request(), 'secondary');
    assert.equal(writerCross.ok, false);
    assert.equal(writerCross.status, 403);

    // Plain member cannot publish even to its own service.
    const member = access({ serviceIds: [PREP] });
    const memberAttempt = await resolveNewsPublishService(member, request(), 'preparatory');
    assert.equal(memberAttempt.ok, false);
    assert.equal(memberAttempt.status, 403);

    // A query string hint cannot bypass the same server-side checks.
    const queryBypass = await resolveNewsPublishService(
      prepAdmin(),
      request('/api/news?service=secondary'),
    );
    assert.equal(queryBypass.ok, false);
    assert.equal(queryBypass.status, 403);

    const invalidKey = await resolveNewsPublishService(prepAdmin(), request(), 'unknown');
    assert.equal(invalidKey.ok, false);
    assert.equal(invalidKey.status, 403);
  });
});

test('legacy churches without migration 030 accept the legacy publish path', async () => {
  await withNewsServiceSchema(false, async () => {
    assert.deepEqual(
      await resolveNewsPublishService(access({ serviceIds: [] }), request(), 'secondary'),
      { ok: true, serviceId: null },
    );
    assert.equal(
      (await resolveNewsPublishService(access({ serviceScoped: false }), request())).ok,
      true,
    );
  });
});

test('feed query filters on server-derived service scope and orders deterministically', () => {
  const route = read('app/api/news/route.ts');
  assert.match(route, /const access = await getAccessContext\(auth\);/);
  assert.match(route, /audienceServiceIds\(await resolveNewsAudience\(access\)\)/);
  assert.match(route, /const serviceParam = hasService \? params\.push\(serviceIds\) : 0;/);
  assert.match(route, /ns\."id" = ANY\(\$\$\{serviceParam\}::uuid\[\]\)/);
  assert.match(route, /ORDER BY n\."createdAt" DESC, n\."id" DESC/);
  assert.match(route, /publishableServices: hasService \? publishableServices\(access\) : \[\]/);
  assert.match(route, /service: toServiceBadge\(r\.serviceId, r\.serviceKey, r\.serviceName\)/);
  assert.match(route, /resolveNewsPublishService\(access, req, rawServiceKey\)/);
  // Client-supplied service/church ids are never used as feed filters.
  assert.doesNotMatch(route, /searchParams\.get\(['"]service['"]\)/);
  assert.doesNotMatch(route, /req\.headers\.get\(['"]x-church-id['"]\)/);
  assert.doesNotMatch(route, /body\.churchId/);
});

test('every per-post route enforces the service scope before returning or mutating', () => {
  const routes = [
    ['app/api/news/[id]/route.ts', 3],
    ['app/api/news/[id]/image/route.ts', 1],
    ['app/api/news/[id]/like/route.ts', 2],
    ['app/api/news/[id]/comments/route.ts', 2],
    ['app/api/news/[id]/comments/[commentId]/route.ts', 1],
  ];
  for (const [file, minimumCalls] of routes) {
    const source = read(file);
    const calls = source.match(/checkNewsPostScope\(access, id\)/g) ?? [];
    assert.ok(
      calls.length >= minimumCalls,
      `${file} must call checkNewsPostScope for each handler (${calls.length}/${minimumCalls})`,
    );
    assert.match(source, /if \(!scope\.visible\) return notFound|if \(!\(await checkNewsPostScope\(access, id\)\)\.visible\) return notFound/);
    assert.doesNotMatch(source, /scope\.visible\) return forbidden/);
  }

  const itemRoute = read('app/api/news/[id]/route.ts');
  assert.match(itemRoute, /const canManage = canManageNewsPostService\(access, scope\.serviceId\);/);
  assert.match(itemRoute, /isServiceAdmin\(access, scope\.serviceId\)/);
  // Both PATCH and DELETE gate on the post's own service authority.
  assert.equal((itemRoute.match(/const canManage = canManageNewsPostService/g) ?? []).length, 2);
});

test('migration 030 is additive, backfills legacy posts, and registers the feed index', () => {
  const migration = read('db/tenant/030_news_service.sql');
  assert.match(migration, /ALTER TABLE "news" ADD COLUMN IF NOT EXISTS "serviceId" uuid/);
  assert.match(
    migration,
    /ADD CONSTRAINT "FK_news_service"[\s\S]*FOREIGN KEY \("serviceId"\) REFERENCES "services"\("id"\) ON DELETE SET NULL/,
  );
  assert.match(migration, /UPDATE "news"[\s\S]*WHERE "serviceId" IS NULL/);
  assert.match(migration, /WHERE "key" = 'sunday_school' LIMIT 1/);
  assert.match(migration, /CREATE INDEX IF NOT EXISTS "IDX_news_service_created"/);
  assert.match(migration, /ON "news" \("serviceId", "createdAt" DESC, "id" DESC\)/);
  assert.match(migration, /VALUES \('030_news_service'\)/);
  assert.match(migration, /ON CONFLICT \("name"\) DO NOTHING/);
  assert.match(migration, /requires migration 023/i);
  assert.doesNotMatch(migration, /\b(DROP|TRUNCATE|DELETE\s+FROM)\b/i);

  const runner = read('scripts/migrate-tenant.mjs');
  assert.match(runner, /'030_news_service'/);
  assert.match(runner, /name === '030_news_service'/);
  assert.match(runner, /IDX_news_service_created/);
  assert.match(runner, /FK_news_service/);
  assert.match(runner, /030_news_service requires migration 023_services_foundation/);

  const bundle = read('src/server/tenant/schema.generated.ts');
  assert.match(bundle, /030_news_service/);
  assert.match(bundle, /IDX_news_service_created/);
});

test('publishing notifications are scoped to the post service audience', () => {
  const route = read('app/api/news/route.ts');
  assert.match(route, /const recipientIds = createdId && hasService\s*\?\s*await loadNewsRecipientIds\(serviceId\)/);
  assert.match(route, /notifyNewsPublishedInApp\(\{[\s\S]*?recipientIds,/);
  assert.match(route, /sendNewsPublished\(\s*\{[\s\S]*?recipientIds,/);
  assert.match(route, /excludeUserId: authorId/);

  const notifications = read('src/server/notifications.ts');
  assert.match(notifications, /recipientIds\?: string\[\] \| null;/);
  assert.match(notifications, /input\.recipientIds \?\? null/);
  assert.match(notifications, /\$6::uuid\[\] IS NULL OR u\."id" = ANY\(\$6::uuid\[\]\)/);
  assert.match(notifications, /COALESCE\(p\."newsPublished", true\) = true/);
  assert.match(notifications, /ON CONFLICT \("userId", "dedupeKey"\) WHERE "dedupeKey" IS NOT NULL DO NOTHING/);
  assert.match(notifications, /RETURNING "id"/);
  assert.match(notifications, /return rows\.length/);

  const service = read('src/server/news-service.ts');
  assert.match(service, /export async function loadNewsRecipientIds\(serviceId: string \| null\)/);
  assert.match(service, /u\."isActive" = true/);
  assert.match(service, /u\."role"::text = 'priest'/);
  assert.match(service, /m\."serviceId" = \$1 AND m\."status" = 'active'/);
  // Tenant isolation comes from the request-bound tenant database; no caller
  // supplied church id selects recipients.
  assert.doesNotMatch(service, /loadNewsRecipientIds\([^)]*church/i);
});

test('Unified Community Feed renders one chronological list with service badges and lazy media', () => {
  const feed = read('app/components/NewsFeed.tsx');
  // One list: no per-service tabs, sections, or parallel feeds.
  assert.doesNotMatch(feed, /\b(serviceTabs|activeServiceTab|serviceSections|serviceFilter)\b/);
  assert.match(feed, /const news = \[\.\.\.\(newsQuery\.data\?\.data \?\? \[\]\), \.\.\.additionalNews\];/);
  assert.match(feed, /news\.map\(\(item, index\) =>/);
  assert.match(feed, /SERVICE_BADGE_STYLES/);
  assert.match(feed, /serviceDisplayName\(item\.service\)/);
  assert.match(feed, /title=\{t\("news\.postService"\)\}/);

  // Media uses the existing authenticated image route with lazy loading and
  // the existing external video player.
  assert.match(feed, /loading="lazy"/);
  assert.match(feed, /decoding="async"/);
  assert.match(feed, /imageUrl && \(\s*<button[\s\S]*?<img[\s\S]*?src=\{imageUrl\}/);
  assert.match(feed, /<NewsVideoPlayer video=\{video\} title=\{item\.title\} posterUrl=\{imageUrl\} \/>/);
  assert.match(feed, /getImageUrl\(item\.image\)/);
  assert.match(feed, /setLightboxImage\(imageUrl\)/);

  const imageRoute = read('app/api/news/[id]/image/route.ts');
  assert.match(imageRoute, /checkNewsPostScope\(access, id\)/);
  assert.match(imageRoute, /serveTenantMediaImage/);

  // The composer service chooser only uses server-provided publishable services.
  assert.match(feed, /const publishableServices = useMemo\(/);
  assert.match(feed, /publishableServices\.map\(\(service\)/);
  assert.match(feed, /publishableServices\.length > 1/);
  assert.match(feed, /editingPost\?\.service/);
});

test('Arabic and English tables carry the unified feed and service labels', () => {
  const i18n = read('app/lib/app-i18n.ts');
  for (const key of [
    'news.communityFeed',
    'news.service.sunday_school',
    'news.service.preparatory',
    'news.service.secondary',
    'news.publishAs',
    'news.publishServiceHint',
    'news.publishServiceRequired',
    'news.postService',
    'news.feedHint',
  ]) {
    const occurrences = i18n.split(`"${key}"`).length - 1;
    assert.equal(occurrences, 2, `${key} must exist in both ar and en tables`);
  }
  assert.match(i18n, /"news\.subtitle": "[^"]*خدمات/);
  assert.match(i18n, /"news\.subtitle": "Posts and announcements from every church service/);
  assert.match(i18n, /"news\.service\.sunday_school": "مدارس الأحد"/);
  assert.match(i18n, /"news\.service\.sunday_school": "Sunday School"/);
});

test('feed styles include a light entry animation and reduced-motion fallback', () => {
  const css = read('app/globals.css');
  assert.match(css, /@keyframes news-card-in/);
  assert.match(css, /\.news-card-in\s*\{/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.news-card-in[\s\S]*?animation: none;/);
});
