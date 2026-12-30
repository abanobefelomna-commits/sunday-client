import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  authorizeMediaCategory,
  authorizeMediaUpload,
  createUploadToken,
  formatR2Ref,
  getSignedUploadUrl,
  hasLibraryStorageColumns,
  hasMediaObjectsTable,
  resetMediaSchemaCacheForTests,
  resetR2ClientForTests,
  serveTenantMediaImage,
  setMediaSchemaProbeForTests,
  setR2AdapterForTests,
  sha256HexBuffer,
  verifyUploadedObject,
  verifyUploadedObjectBytes,
  verifyUploadToken,
} from '../../src/server/media/index.ts';
import {
  resetNewsVideoSchemaCacheForTests,
  setNewsVideoSchemaProbeForTests,
  supportsNewsVideo,
} from '../../src/server/news-schema.ts';
import { runWithTenant } from '../../src/server/tenant/context.ts';
import { mediaCategoryForLibraryCategory } from '../../src/server/class-library.ts';

const CHURCH_A = '11111111-1111-4111-8111-111111111111';
const CHURCH_B = '22222222-2222-4222-8222-222222222222';
const OBJ_ID = '33333333-3333-4333-8333-333333333333';
const CLASS_ID = '44444444-4444-4444-8444-444444444444';
const OTHER_CLASS_ID = '55555555-5555-4555-8555-555555555555';

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const MP4_BYTES = Buffer.from([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32,
]);

function tenant(churchId) {
  return {
    churchId,
    slug: `church-${churchId.slice(0, 4)}`,
    name: 'Test Church',
    status: 'active',
    verificationStatus: 'verified',
    isLifetimeFree: false,
    connectionString: `postgres://user:pass@example.test/${churchId}`,
    databaseName: null,
    databaseHost: null,
    timezone: 'UTC',
  };
}

function withEnv(overrides, fn) {
  const saved = {};
  for (const key of Object.keys(overrides)) {
    saved[key] = process.env[key];
    if (overrides[key] === undefined) delete process.env[key];
    else process.env[key] = overrides[key];
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const key of Object.keys(overrides)) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
      resetR2ClientForTests();
    });
}

function createMockAdapter(store = new Map()) {
  const calls = [];
  return {
    calls,
    store,
    adapter: {
      bucketName: 'test-bucket',
      requestTimeoutMs: 5000,
      maxRetries: 1,
      signedUrlTtlSeconds: 300,
      async send(command, abortSignal) {
        const name = command?.constructor?.name ?? 'Unknown';
        const input = command?.input ?? {};
        calls.push({ name, input, aborted: abortSignal.aborted });
        if (name === 'GetObjectCommand') {
          const item = store.get(input.Key);
          if (!item) {
            const err = new Error('Not found');
            err.name = 'NoSuchKey';
            err.$metadata = { httpStatusCode: 404 };
            throw err;
          }
          return {
            Body: { transformToByteArray: async () => new Uint8Array(item.body) },
            ContentType: item.contentType,
            ContentLength: item.body.length,
            ETag: item.etag ?? '"mock-etag"',
            LastModified: new Date('2026-01-01T00:00:00Z'),
          };
        }
        if (name === 'HeadObjectCommand') {
          const item = store.get(input.Key);
          if (!item) {
            const err = new Error('Not found');
            err.name = 'NotFound';
            err.$metadata = { httpStatusCode: 404 };
            throw err;
          }
          return {
            ContentType: item.contentType,
            ContentLength: item.body.length,
            ETag: item.etag ?? '"mock-etag"',
            LastModified: new Date('2026-01-01T00:00:00Z'),
            Metadata: item.metadata ?? {},
          };
        }
        throw new Error(`Unexpected command: ${name}`);
      },
      async sign(command, expiresInSeconds) {
        return `https://signed.example.test/${command?.input?.Key}?expires=${expiresInSeconds}`;
      },
    },
  };
}

test('media schema probes cache per verified tenant with TTL, dedupe, isolation, and non-cached failures', async () => {
  resetMediaSchemaCacheForTests();
  try {
    const seen = [];
    setMediaSchemaProbeForTests(async ({ capability, churchId }) => {
      seen.push({ capability, churchId });
      await new Promise((r) => setTimeout(r, 5));
      return capability === 'media_objects' && churchId === CHURCH_A;
    });

    const concurrent = await runWithTenant(tenant(CHURCH_A), () =>
      Promise.all([hasMediaObjectsTable(), hasMediaObjectsTable()]),
    );
    assert.deepEqual(concurrent, [true, true]);
    assert.deepEqual(seen, [{ capability: 'media_objects', churchId: CHURCH_A }]);

    // Cached hit does not invoke the probe again.
    assert.equal(await runWithTenant(tenant(CHURCH_A), () => hasMediaObjectsTable()), true);
    assert.equal(seen.length, 1);

    // Different tenant gets its own key and result, never sharing A's cache.
    const across = await Promise.all([
      runWithTenant(tenant(CHURCH_A), () => hasLibraryStorageColumns()),
      runWithTenant(tenant(CHURCH_B), () => hasMediaObjectsTable()),
      runWithTenant(tenant(CHURCH_B), () => hasLibraryStorageColumns()),
    ]);
    assert.deepEqual(across, [false, false, false]);
    assert.deepEqual(
      seen.slice(1).sort((a, b) => `${a.churchId}:${a.capability}`.localeCompare(`${b.churchId}:${b.capability}`)),
      [
        { capability: 'library_storage', churchId: CHURCH_A },
        { capability: 'library_storage', churchId: CHURCH_B },
        { capability: 'media_objects', churchId: CHURCH_B },
      ],
    );

    // Transient probe failure returns false but is not cached as a negative.
    resetMediaSchemaCacheForTests();
    let attempts = 0;
    setMediaSchemaProbeForTests(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('transient');
      return true;
    });
    assert.equal(await runWithTenant(tenant(CHURCH_A), () => hasMediaObjectsTable()), false);
    assert.equal(await runWithTenant(tenant(CHURCH_A), () => hasMediaObjectsTable()), true);
    assert.equal(attempts, 2);

    // Simulated migration order: pending before 029, present after cache reset.
    resetMediaSchemaCacheForTests();
    let migrated = false;
    setMediaSchemaProbeForTests(async () => migrated);
    assert.equal(await runWithTenant(tenant(CHURCH_A), () => hasLibraryStorageColumns()), false);
    migrated = true;
    resetMediaSchemaCacheForTests();
    setMediaSchemaProbeForTests(async () => migrated);
    assert.equal(await runWithTenant(tenant(CHURCH_A), () => hasLibraryStorageColumns()), true);
  } finally {
    resetMediaSchemaCacheForTests();
  }
});

test('news video schema probe is tenant-keyed, deduped, and failures are not cached', async () => {
  resetNewsVideoSchemaCacheForTests();
  try {
    const seen = [];
    setNewsVideoSchemaProbeForTests(async (churchId) => {
      seen.push(churchId);
      await new Promise((r) => setTimeout(r, 5));
      return churchId === CHURCH_A;
    });

    const a = await runWithTenant(tenant(CHURCH_A), () =>
      Promise.all([supportsNewsVideo(), supportsNewsVideo()]),
    );
    assert.deepEqual(a, [true, true]);
    assert.deepEqual(seen, [CHURCH_A]);

    const b = await runWithTenant(tenant(CHURCH_B), () => supportsNewsVideo());
    assert.equal(b, false);
    assert.deepEqual(seen, [CHURCH_A, CHURCH_B]);

    resetNewsVideoSchemaCacheForTests();
    let attempts = 0;
    setNewsVideoSchemaProbeForTests(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('transient');
      return true;
    });
    assert.equal(await runWithTenant(tenant(CHURCH_A), () => supportsNewsVideo()), false);
    assert.equal(await runWithTenant(tenant(CHURCH_A), () => supportsNewsVideo()), true);
    assert.equal(attempts, 2);
  } finally {
    resetNewsVideoSchemaCacheForTests();
  }
});

test('presigned PUT URL has no empty-body CRC32 checksum and binds expected headers/metadata', async () => {
  await withEnv(
    {
      NODE_ENV: 'test',
      R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
      R2_ACCESS_KEY_ID: 'test-access-key-id',
      R2_SECRET_ACCESS_KEY: 'test-secret-access-key',
      R2_BUCKET_NAME: 'test-media-bucket',
      R2_ENDPOINT: 'https://account.r2.cloudflarestorage.com',
      R2_REGION: 'auto',
    },
    async () => {
      const signed = await getSignedUploadUrl({
        churchId: CHURCH_A,
        category: 'videos',
        contentType: 'video/mp4',
        ext: 'mp4',
        contentLength: MP4_BYTES.length,
        expiresInSeconds: 300,
      });
      const url = new URL(signed.url);
      const params = new Map(
        [...url.searchParams.entries()].map(([key, value]) => [key.toLowerCase(), value]),
      );

      assert.equal(params.has('x-amz-checksum-crc32'), false);
      assert.equal(params.has('x-amz-sdk-checksum-algorithm'), false);
      assert.equal(
        [...params.keys()].some((key) => key.startsWith('x-amz-checksum-')),
        false,
      );
      assert.equal(signed.url.includes('AAAAAA'), false);
      assert.equal(params.get('x-amz-meta-church-id'), CHURCH_A);
      assert.equal(params.get('x-amz-meta-media-category'), 'videos');

      const signedHeaders = String(params.get('x-amz-signedheaders') ?? '')
        .toLowerCase()
        .split(';')
        .filter(Boolean);
      assert.ok(signedHeaders.includes('host'));
      assert.ok(signedHeaders.includes('content-length'));
      assert.equal(signedHeaders.includes('content-type'), false);
      assert.equal(signedHeaders.includes('cache-control'), false);
      assert.equal(params.has('x-amz-acl'), false);
    },
  );
});

test('upload category authorization is explicit, class-scoped, and verifies active tenant class', async () => {
  const base = {
    privileged: false,
    classIds: [CLASS_ID],
    userId: 'user-1',
    role: 'servant',
    servantId: null,
    servantRole: null,
    permissions: [],
  };

  for (const category of ['classes', 'children', 'lessons', 'documents']) {
    const missing = authorizeMediaCategory(base, category, null);
    assert.equal(missing.allowed, false);
    assert.equal(missing.code, 'CLASS_ID_REQUIRED');

    const forbidden = authorizeMediaCategory(base, category, OTHER_CLASS_ID);
    assert.equal(forbidden.allowed, false);
    assert.equal(forbidden.code, 'CLASS_FORBIDDEN');

    const allowed = authorizeMediaCategory(base, category, CLASS_ID);
    assert.deepEqual(allowed, { allowed: true, requiresActiveClass: true });
  }

  assert.equal(authorizeMediaCategory(base, 'news', null).code, 'FORBIDDEN');
  assert.equal(
    authorizeMediaCategory({ ...base, permissions: ['news.write'] }, 'news', null).allowed,
    true,
  );
  assert.equal(authorizeMediaCategory({ ...base, privileged: true }, 'videos', null).allowed, true);
  assert.equal(authorizeMediaCategory(base, 'avatars', null).code, 'FORBIDDEN');
  assert.equal(
    authorizeMediaCategory({ ...base, permissions: ['users.write'] }, 'avatars', null).allowed,
    true,
  );
  assert.equal(
    authorizeMediaCategory({ ...base, permissions: ['servants.write'] }, 'avatars', null).allowed,
    true,
  );
  assert.equal(authorizeMediaCategory(base, 'unknown', null).allowed, false);

  let calls = 0;
  const inactive = await authorizeMediaUpload({
    access: base,
    category: 'documents',
    classId: CLASS_ID,
    churchId: CHURCH_A,
    isClassActive: async (churchId, classId) => {
      calls += 1;
      assert.equal(churchId, CHURCH_A);
      assert.equal(classId, CLASS_ID);
      return false;
    },
  });
  assert.equal(inactive.allowed, false);
  assert.equal(inactive.code, 'CLASS_NOT_FOUND');
  assert.equal(calls, 1);

  const news = await authorizeMediaUpload({
    access: { ...base, permissions: ['news.write'] },
    category: 'news',
    classId: null,
    churchId: CHURCH_A,
    isClassActive: async () => {
      calls += 1;
      return true;
    },
  });
  assert.equal(news.allowed, true);
  assert.equal(calls, 1);
});

test('upload finalization token binds tenant, user, key, expiry, and signature', async () => {
  await withEnv({ R2_SECRET_ACCESS_KEY: 'token-signing-secret' }, async () => {
    const key = `uploads/${CHURCH_A}/videos/${OBJ_ID}.mp4`;
    const nowSeconds = 1_800_000_000;
    const token = createUploadToken({
      churchId: CHURCH_A,
      category: 'videos',
      key,
      userId: 'user-1',
      sizeBytes: MP4_BYTES.length,
      contentType: 'video/mp4',
      originalFileName: 'clip.mp4',
      classId: null,
      sha256: sha256HexBuffer(MP4_BYTES),
      ttlSeconds: 300,
      nowSeconds,
    });

    const verified = verifyUploadToken(token, { nowSeconds: nowSeconds + 10 });
    assert.ok(verified);
    assert.equal(verified.churchId, CHURCH_A);
    assert.equal(verified.userId, 'user-1');
    assert.equal(verified.key, key);
    assert.equal(verified.category, 'videos');
    assert.equal(verified.sizeBytes, MP4_BYTES.length);

    assert.equal(verifyUploadToken(token, { nowSeconds: nowSeconds + 301 }), null);
    assert.equal(verifyUploadToken(token, { nowSeconds, secret: 'wrong-secret' }), null);
    assert.equal(verifyUploadToken('v1.not-valid.signature', { nowSeconds }), null);
    assert.equal(verifyUploadToken(token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A'), { nowSeconds }), null);

    const mismatched = createUploadToken({
      churchId: CHURCH_A,
      category: 'news',
      key,
      userId: 'user-1',
      sizeBytes: MP4_BYTES.length,
      contentType: 'video/mp4',
      originalFileName: 'clip.mp4',
      ttlSeconds: 300,
      nowSeconds,
    });
    assert.equal(verifyUploadToken(mismatched, { nowSeconds }), null);
  });
});

test('finalize verification rejects foreign keys, missing objects, wrong size/type, bad signature, and bad SHA-256', async () => {
  const mock = createMockAdapter();
  setR2AdapterForTests(mock.adapter);
  try {
    const videoKey = `uploads/${CHURCH_A}/videos/${OBJ_ID}.mp4`;
    const sha = sha256HexBuffer(MP4_BYTES);
    mock.store.set(videoKey, {
      body: MP4_BYTES,
      contentType: 'video/mp4',
      metadata: { 'church-id': CHURCH_A, 'media-category': 'videos', sha256: sha },
    });

    const ok = await verifyUploadedObject({
      churchId: CHURCH_A,
      category: 'videos',
      key: videoKey,
      expected: {
        sizeBytes: MP4_BYTES.length,
        contentType: 'video/mp4',
        originalFileName: 'clip.mp4',
        sha256: sha,
      },
    });
    assert.equal(ok.ok, true);
    assert.equal(ok.sha256, sha);
    assert.equal(ok.contentType, 'video/mp4');

    const foreignKey = `uploads/${CHURCH_B}/videos/${OBJ_ID}.mp4`;
    const foreign = await verifyUploadedObject({
      churchId: CHURCH_A,
      category: 'videos',
      key: foreignKey,
      expected: { sizeBytes: MP4_BYTES.length, contentType: 'video/mp4', originalFileName: 'clip.mp4' },
    });
    assert.equal(foreign.ok, false);
    assert.equal(foreign.code, 'INVALID_KEY');

    const wrongCategory = await verifyUploadedObject({
      churchId: CHURCH_A,
      category: 'news',
      key: videoKey,
      expected: { sizeBytes: MP4_BYTES.length, contentType: 'image/png', originalFileName: 'a.png' },
    });
    assert.equal(wrongCategory.ok, false);
    assert.equal(wrongCategory.code, 'INVALID_KEY');

    const missingKey = `uploads/${CHURCH_A}/videos/66666666-6666-4666-8666-666666666666.mp4`;
    const missing = await verifyUploadedObject({
      churchId: CHURCH_A,
      category: 'videos',
      key: missingKey,
      expected: { sizeBytes: MP4_BYTES.length, contentType: 'video/mp4', originalFileName: 'clip.mp4' },
    });
    assert.equal(missing.ok, false);
    assert.equal(missing.code, 'OBJECT_NOT_FOUND');

    const wrongSize = await verifyUploadedObject({
      churchId: CHURCH_A,
      category: 'videos',
      key: videoKey,
      expected: { sizeBytes: MP4_BYTES.length + 1, contentType: 'video/mp4', originalFileName: 'clip.mp4' },
    });
    assert.equal(wrongSize.ok, false);
    assert.equal(wrongSize.code, 'SIZE_MISMATCH');

    const wrongType = await verifyUploadedObject({
      churchId: CHURCH_A,
      category: 'videos',
      key: videoKey,
      expected: { sizeBytes: MP4_BYTES.length, contentType: 'video/webm', originalFileName: 'clip.webm' },
    });
    assert.equal(wrongType.ok, false);
    assert.equal(wrongType.code, 'CONTENT_TYPE_MISMATCH');

    const wrongSha = await verifyUploadedObject({
      churchId: CHURCH_A,
      category: 'videos',
      key: videoKey,
      expected: {
        sizeBytes: MP4_BYTES.length,
        contentType: 'video/mp4',
        originalFileName: 'clip.mp4',
        sha256: '0'.repeat(64),
      },
    });
    assert.equal(wrongSha.ok, false);
    assert.equal(wrongSha.code, 'SHA256_MISMATCH');

    // Declared video type but actual bytes are a PNG -> signature mismatch.
    mock.store.set(videoKey, {
      body: PNG_BYTES,
      contentType: 'video/mp4',
      metadata: { sha256: sha256HexBuffer(PNG_BYTES) },
    });
    const badSignature = await verifyUploadedObject({
      churchId: CHURCH_A,
      category: 'videos',
      key: videoKey,
      expected: { sizeBytes: PNG_BYTES.length, contentType: 'video/mp4', originalFileName: 'clip.mp4' },
    });
    assert.equal(badSignature.ok, false);
    assert.equal(badSignature.code, 'SIGNATURE_MISMATCH');

    const sniff = verifyUploadedObjectBytes({
      category: 'documents',
      expectedContentType: 'application/pdf',
      originalFileName: 'x.pdf',
      body: Buffer.from('%PDF-1.7\n'),
    });
    assert.equal(sniff.ok, true);
    assert.equal(sniff.detectedMimeType, 'application/pdf');
  } finally {
    setR2AdapterForTests(null);
  }
});

test('serveTenantMediaImage answers matching conditional requests from HEAD metadata without GET', async () => {
  const mock = createMockAdapter();
  setR2AdapterForTests(mock.adapter);
  try {
    const key = `uploads/${CHURCH_A}/children/${OBJ_ID}.png`;
    const sha = sha256HexBuffer(PNG_BYTES);
    const ref = formatR2Ref(key);
    mock.store.set(key, {
      body: PNG_BYTES,
      contentType: 'image/png',
      etag: '"r2-object-etag"',
      metadata: { 'church-id': CHURCH_A, 'media-category': 'children', sha256: sha },
    });
    const expectedEtag = `"img-${sha.slice(0, 20)}"`;

    const req304 = new Request('https://church.example.test/api/children/x/avatar?v=1', {
      headers: { 'if-none-match': expectedEtag },
    });
    const res304 = await serveTenantMediaImage(req304, ref, CHURCH_A, '1');
    assert.equal(res304?.status, 304);
    assert.equal(res304?.headers.get('etag'), expectedEtag);
    assert.equal(res304?.headers.get('content-type'), 'image/png');
    assert.deepEqual(
      mock.calls.map((call) => call.name),
      ['HeadObjectCommand'],
    );

    mock.calls.length = 0;
    const req200 = new Request('https://church.example.test/api/children/x/avatar?v=1', {
      headers: { 'if-none-match': '"different-etag"' },
    });
    const res200 = await serveTenantMediaImage(req200, ref, CHURCH_A, '1');
    assert.equal(res200?.status, 200);
    assert.equal(res200?.headers.get('etag'), expectedEtag);
    assert.deepEqual(
      mock.calls.map((call) => call.name),
      ['HeadObjectCommand', 'GetObjectCommand'],
    );

    // Unsafe head content type cannot be trusted for a metadata-only 304.
    mock.calls.length = 0;
    mock.store.set(key, {
      body: PNG_BYTES,
      contentType: 'text/html',
      metadata: { sha256: sha },
    });
    const resUnsafe = await serveTenantMediaImage(req304, ref, CHURCH_A, '1');
    assert.equal(resUnsafe?.status, 200);
    assert.equal(resUnsafe?.headers.get('content-type'), 'image/png');
    assert.deepEqual(
      mock.calls.map((call) => call.name),
      ['HeadObjectCommand', 'GetObjectCommand'],
    );
  } finally {
    setR2AdapterForTests(null);
  }
});

test('library media category mapping is explicit and finalize route performs server-side verification', () => {
  assert.equal(mediaCategoryForLibraryCategory('lesson'), 'lessons');
  for (const category of ['worksheet', 'activity', 'exam', 'reference', 'other']) {
    assert.equal(mediaCategoryForLibraryCategory(category), 'documents');
  }

  const route = readFileSync(resolve(process.cwd(), 'app/api/media/finalize/route.ts'), 'utf8');
  assert.match(route, /withTenant\(POSTHandler\)/);
  assert.match(route, /verifyUploadToken/);
  assert.match(route, /authorizeMediaUpload/);
  assert.match(route, /verifyUploadedObject/);
  assert.match(route, /attachUploadedClassLibraryFile/);
  assert.match(route, /requireTenantContext/);
  assert.doesNotMatch(route, /body\.churchId/);
  assert.match(route, /verified: true/);
  assert.match(route, /attached: false/);

  const library = readFileSync(resolve(process.cwd(), 'src/server/class-library.ts'), 'utf8');
  assert.match(library, /attachUploadedClassLibraryFile/);
  assert.match(library, /parsedKey\.category !== mediaCategory/);
  assert.match(library, /storageProvider", "storageKey", "sha256"/);
});
