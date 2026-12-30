import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  assertKeyBelongsToChurch,
  buildObjectKey,
  deleteMediaObject,
  formatR2Ref,
  getMediaObject,
  getR2ConfigStatus,
  getSignedDownloadUrl,
  getSignedUploadUrl,
  headMediaObject,
  isR2Configured,
  isValidObjectKey,
  loadR2Config,
  MediaStorageError,
  parseObjectKey,
  parseR2Ref,
  resetR2ClientForTests,
  sanitizeOriginalFilename,
  serveTenantMediaImage,
  setR2AdapterForTests,
  sniffVideoMime,
  uploadMediaObject,
  validatePresignedUploadRequest,
} from '../../src/server/media/index.ts';
import {
  mediaDescriptorFromMeta,
  toMediaDescriptor,
} from '../../src/server/upload.ts';

const CHURCH_A = '11111111-1111-4111-8111-111111111111';
const CHURCH_B = '22222222-2222-4222-8222-222222222222';
const OBJ_ID = '33333333-3333-4333-8333-333333333333';

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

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

function createMockAdapter(store = new Map(), overrides = {}) {
  const calls = [];
  return {
    calls,
    store,
    adapter: {
      bucketName: 'test-bucket',
      requestTimeoutMs: 5000,
      maxRetries: 2,
      signedUrlTtlSeconds: 300,
      async send(command, abortSignal) {
        const name = command?.constructor?.name ?? 'Unknown';
        const input = command?.input ?? {};
        calls.push({ name, input, aborted: abortSignal.aborted });
        if (overrides.send) return overrides.send(command, abortSignal, name, input, store);

        if (name === 'PutObjectCommand') {
          store.set(input.Key, {
            body: Buffer.from(input.Body),
            contentType: input.ContentType,
            metadata: input.Metadata ?? {},
            etag: '"mock-etag"',
          });
          return { ETag: '"mock-etag"' };
        }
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
            ETag: item.etag,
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
            ETag: item.etag,
            Metadata: item.metadata,
          };
        }
        if (name === 'DeleteObjectCommand') {
          store.delete(input.Key);
          return {};
        }
        throw new Error(`Unexpected command: ${name}`);
      },
      async sign(command, expiresInSeconds) {
        const input = command?.input ?? {};
        calls.push({ name: 'SIGN', command: command?.constructor?.name, input, expiresInSeconds });
        return `https://signed.example.test/${input.Key}?expires=${expiresInSeconds}`;
      },
    },
  };
}

test('R2 config reports missing variables without throwing or leaking secrets', async () => {
  await withEnv(
    {
      R2_ACCOUNT_ID: undefined,
      R2_ACCESS_KEY_ID: undefined,
      R2_SECRET_ACCESS_KEY: undefined,
      R2_BUCKET_NAME: undefined,
      R2_ENDPOINT: undefined,
    },
    async () => {
      const status = getR2ConfigStatus();
      assert.equal(status.configured, false);
      assert.deepEqual(status.missing, [
        'R2_ACCOUNT_ID',
        'R2_ACCESS_KEY_ID',
        'R2_SECRET_ACCESS_KEY',
        'R2_BUCKET_NAME',
      ]);
      assert.equal(isR2Configured(), false);
      assert.throws(() => loadR2Config(), (err) => err instanceof MediaStorageError && err.code === 'R2_NOT_CONFIGURED');
    },
  );
});

test('object key generation enforces prefixes, UUIDs, and safe filenames', () => {
  const key = buildObjectKey({
    churchId: CHURCH_A,
    category: 'children',
    ext: 'WEBP',
    objectId: OBJ_ID,
  });
  assert.equal(key, `uploads/${CHURCH_A}/children/${OBJ_ID}.webp`);
  assert.equal(isValidObjectKey(key), true);

  const parsed = parseObjectKey(key);
  assert.deepEqual(parsed, {
    churchId: CHURCH_A,
    category: 'children',
    fileName: `${OBJ_ID}.webp`,
  });

  const ref = formatR2Ref(key);
  assert.equal(ref, `r2:${key}`);
  assert.equal(parseR2Ref(ref), key);

  assert.equal(sanitizeOriginalFilename('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeOriginalFilename('درس الأحد <1>.pdf'), 'درس الأحد 1.pdf');
  assert.throws(() => buildObjectKey({ churchId: 'not-a-uuid', category: 'avatars', ext: 'png' }));
  assert.throws(() => buildObjectKey({ churchId: CHURCH_A, category: 'avatars', ext: 'png/../../evil' }));
});

test('path traversal and cross-tenant object keys are rejected', () => {
  const badKeys = [
    `../${CHURCH_A}/avatars/${OBJ_ID}.png`,
    `uploads/${CHURCH_A}/avatars/../../${CHURCH_B}/avatars/${OBJ_ID}.png`,
    `uploads/${CHURCH_A}/avatars/${OBJ_ID}.png\\evil`,
    `/uploads/${CHURCH_A}/avatars/${OBJ_ID}.png`,
    `uploads/${CHURCH_A}/avatars/%2e%2e/${OBJ_ID}.png`,
    `uploads/${CHURCH_A}/unknown/${OBJ_ID}.png`,
    `uploads/${CHURCH_A}/avatars/${OBJ_ID}.png\n`,
    '',
  ];
  for (const key of badKeys) {
    assert.equal(isValidObjectKey(key), false, `expected invalid key: ${key}`);
    assert.throws(
      () => assertKeyBelongsToChurch(key, CHURCH_A),
      (err) => err instanceof MediaStorageError && err.code === 'R2_KEY_INVALID',
    );
  }

  const foreignKey = buildObjectKey({ churchId: CHURCH_B, category: 'avatars', ext: 'png', objectId: OBJ_ID });
  assert.throws(
    () => assertKeyBelongsToChurch(foreignKey, CHURCH_A),
    (err) => err instanceof MediaStorageError && err.code === 'R2_KEY_FORBIDDEN' && err.status === 403,
  );
});

test('mocked R2 lifecycle: upload, head, get, missing object, delete, and cross-tenant blocking', async () => {
  const mock = createMockAdapter();
  setR2AdapterForTests(mock.adapter);
  try {
    const uploaded = await uploadMediaObject({
      churchId: CHURCH_A,
      category: 'avatars',
      body: PNG_BYTES,
      contentType: 'image/png',
      ext: 'png',
      objectId: OBJ_ID,
      originalFileName: 'avatar.png',
    });
    assert.equal(uploaded.key, `uploads/${CHURCH_A}/avatars/${OBJ_ID}.png`);
    assert.equal(uploaded.sizeBytes, PNG_BYTES.length);
    assert.equal(uploaded.sha256.length, 64);

    const head = await headMediaObject({ churchId: CHURCH_A, key: uploaded.key });
    assert.ok(head);
    assert.equal(head.contentLength, PNG_BYTES.length);
    assert.equal(head.metadata['church-id'], CHURCH_A);

    const retrieved = await getMediaObject({ churchId: CHURCH_A, key: uploaded.key });
    assert.ok(retrieved);
    assert.deepEqual(retrieved.body, PNG_BYTES);

    // Cross-tenant read, delete, and signed URL must all fail with 403.
    await assert.rejects(
      () => getMediaObject({ churchId: CHURCH_B, key: uploaded.key }),
      (err) => err instanceof MediaStorageError && err.code === 'R2_KEY_FORBIDDEN',
    );
    await assert.rejects(
      () => deleteMediaObject({ churchId: CHURCH_B, key: uploaded.key }),
      (err) => err instanceof MediaStorageError && err.code === 'R2_KEY_FORBIDDEN',
    );
    await assert.rejects(
      () => getSignedDownloadUrl({ churchId: CHURCH_B, key: uploaded.key }),
      (err) => err instanceof MediaStorageError && err.code === 'R2_KEY_FORBIDDEN',
    );

    // Signed URLs clamp TTL to 60..3600 seconds.
    const signedShort = await getSignedDownloadUrl({
      churchId: CHURCH_A,
      key: uploaded.key,
      expiresInSeconds: 5,
      fileName: 'ملف.png',
    });
    assert.equal(signedShort.expiresInSeconds, 60);
    assert.match(signedShort.url, /expires=60$/);

    const signedUpload = await getSignedUploadUrl({
      churchId: CHURCH_A,
      category: 'videos',
      contentType: 'video/mp4',
      ext: 'mp4',
      contentLength: 1024,
      expiresInSeconds: 99999,
    });
    assert.equal(signedUpload.expiresInSeconds, 3600);
    assert.match(signedUpload.key, new RegExp(`^uploads/${CHURCH_A}/videos/[0-9a-f-]+\\.mp4$`));

    // Delete is idempotent.
    await deleteMediaObject({ churchId: CHURCH_A, key: uploaded.key });
    const afterDelete = await getMediaObject({ churchId: CHURCH_A, key: uploaded.key });
    assert.equal(afterDelete, null);
    await deleteMediaObject({ churchId: CHURCH_A, key: uploaded.key });
  } finally {
    setR2AdapterForTests(null);
  }
});

test('transient R2 failures retry and unavailable outages map cleanly to 503', async () => {
  let attempts = 0;
  const mockRetry = createMockAdapter(new Map(), {
    async send(command, _sig, name, input, store) {
      if (name === 'PutObjectCommand') {
        attempts += 1;
        if (attempts === 1) {
          const err = new Error('Transient outage');
          err.name = 'ServiceUnavailable';
          err.$metadata = { httpStatusCode: 503 };
          throw err;
        }
        store.set(input.Key, { body: Buffer.from(input.Body), contentType: input.ContentType, metadata: {} });
        return { ETag: '"ok"' };
      }
      throw new Error(`Unexpected ${name}`);
    },
  });
  setR2AdapterForTests(mockRetry.adapter);
  try {
    const res = await uploadMediaObject({
      churchId: CHURCH_A,
      category: 'news',
      body: PNG_BYTES,
      contentType: 'image/png',
      ext: 'png',
    });
    assert.equal(attempts, 2);
    assert.ok(res.key.startsWith(`uploads/${CHURCH_A}/news/`));
  } finally {
    setR2AdapterForTests(null);
  }

  const mockDown = createMockAdapter(new Map(), {
    async send() {
      const err = new Error('Service unavailable');
      err.name = 'ServiceUnavailable';
      err.$metadata = { httpStatusCode: 503 };
      throw err;
    },
  });
  setR2AdapterForTests(mockDown.adapter);
  try {
    await assert.rejects(
      () =>
        uploadMediaObject({
          churchId: CHURCH_A,
          category: 'news',
          body: PNG_BYTES,
          contentType: 'image/png',
          ext: 'png',
        }),
      (err) => err instanceof MediaStorageError && err.code === 'R2_UPLOAD_FAILED' && err.status === 503,
    );
  } finally {
    setR2AdapterForTests(null);
  }
});

test('serveTenantMediaImage supports both R2 objects (with ETag/304) and legacy Base64 data URLs', async () => {
  const mock = createMockAdapter();
  setR2AdapterForTests(mock.adapter);
  try {
    const uploaded = await uploadMediaObject({
      churchId: CHURCH_A,
      category: 'children',
      body: PNG_BYTES,
      contentType: 'image/png',
      ext: 'png',
      objectId: OBJ_ID,
    });
    const ref = formatR2Ref(uploaded.key);

    // Media descriptor hides raw r2: key and returns same-origin endpoint.
    const desc = toMediaDescriptor(ref, '/api/children/x/avatar', 1700000000);
    assert.equal(desc.url, '/api/children/x/avatar?v=1700000000');
    assert.equal(desc.hasMedia, true);
    assert.equal(
      mediaDescriptorFromMeta({ hasMedia: true, externalUrl: ref, version: 1700000000 }, '/api/children/x/avatar').url,
      '/api/children/x/avatar?v=1700000000',
    );

    const req = new Request('https://church.example.test/api/children/x/avatar?v=1700000000');
    const res = await serveTenantMediaImage(req, ref, CHURCH_A, '1700000000');
    assert.ok(res);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/png');
    assert.equal(res.headers.get('x-storage-provider'), 'r2');
    assert.equal(res.headers.get('cache-control'), 'private, max-age=86400, immutable');
    const etag = res.headers.get('etag');
    assert.ok(etag);

    const req304 = new Request('https://church.example.test/api/children/x/avatar?v=1700000000', {
      headers: { 'if-none-match': etag },
    });
    const res304 = await serveTenantMediaImage(req304, ref, CHURCH_A, '1700000000');
    assert.equal(res304?.status, 304);

    // Cross-tenant ref in another church fails closed with 403.
    await assert.rejects(
      () => serveTenantMediaImage(req, ref, CHURCH_B, '1700000000'),
      (err) => err instanceof MediaStorageError && err.code === 'R2_KEY_FORBIDDEN',
    );

    // Legacy Base64 data URL continues to serve cleanly.
    const legacy = `data:image/png;base64,${PNG_BYTES.toString('base64')}`;
    const legacyRes = await serveTenantMediaImage(req, legacy, CHURCH_A, '1700000000');
    assert.equal(legacyRes?.status, 200);
    assert.equal(legacyRes?.headers.get('content-type'), 'image/png');
  } finally {
    setR2AdapterForTests(null);
  }
});

test('video signature sniffing and presigned upload validation reject unsafe types and oversized files', () => {
  const mp4 = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]);
  const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81]);
  assert.equal(sniffVideoMime(mp4), 'video/mp4');
  assert.equal(sniffVideoMime(webm), 'video/webm');
  assert.equal(sniffVideoMime(Buffer.from('<html>')), null);

  assert.equal(
    validatePresignedUploadRequest({ category: 'videos', contentType: 'video/mp4', sizeBytes: 1024 }).ext,
    'mp4',
  );
  assert.throws(
    () => validatePresignedUploadRequest({ category: 'avatars', contentType: 'image/svg+xml', sizeBytes: 100 }),
    (err) => err instanceof MediaStorageError && err.code === 'R2_VALIDATION_FAILED',
  );
  assert.throws(
    () => validatePresignedUploadRequest({ category: 'news', contentType: 'image/png', sizeBytes: 10 * 1024 * 1024 }),
    (err) => err instanceof MediaStorageError && err.status === 413,
  );
});

test('API routes never expose raw r2: refs or R2 secrets to clients', () => {
  const listRoutes = [
    'app/api/auth/me/route.ts',
    'app/api/children/route.ts',
    'app/api/classes/route.ts',
    'app/api/classes/directory/route.ts',
    'app/api/classes/[id]/route.ts',
    'app/api/news/route.ts',
    'app/api/news/[id]/route.ts',
    'app/api/news/[id]/comments/route.ts',
    'app/api/servants/route.ts',
    'app/api/servants/[id]/route.ts',
    'app/api/users/[id]/route.ts',
  ];
  for (const rel of listRoutes) {
    const src = readFileSync(resolve(process.cwd(), rel), 'utf8');
    assert.match(src, /r2:/, `${rel} must guard against leaking raw r2: refs`);
  }

  const uploadUrlRoute = readFileSync(resolve(process.cwd(), 'app/api/media/upload-url/route.ts'), 'utf8');
  assert.match(uploadUrlRoute, /getAuthUser/);
  assert.match(uploadUrlRoute, /rateLimitDurable/);
  assert.match(uploadUrlRoute, /requireTenantContext/);
  assert.doesNotMatch(uploadUrlRoute, /body\.churchId/);
});

test('migration 029 is additive, idempotent, and ledger-tracked', () => {
  const sql = readFileSync(resolve(process.cwd(), 'db/tenant/029_r2_media_storage.sql'), 'utf8');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS "media_objects"/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS "storageProvider"/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS "storageKey"/);
  assert.match(sql, /DROP NOT NULL/);
  assert.match(sql, /INSERT INTO "tenant_migrations" \("name"\) VALUES \('029_r2_media_storage'\)/);
  assert.doesNotMatch(sql, /\b(DROP\s+TABLE|TRUNCATE|DELETE\s+FROM)\b/i);
});
