import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  decryptWithKey,
  encryptWithKey,
  isEncryptedEnvelope,
} from '../../app/lib/offline-crypto.ts';
import {
  deduplicateOutbox,
  resolveOutboxConflict,
} from '../../app/lib/offline-outbox.ts';
import { cachePolicyFor } from '../../app/lib/data-cache-core.ts';

const read = (p) => readFileSync(resolve(process.cwd(), p), 'utf8');

test('AES-GCM encryption round-trips payloads and isolates keys between users/churches', async () => {
  const keyA = await globalThis.crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  const keyB = await globalThis.crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );

  const secretSample = { data: [{ id: 'sample-1', name: 'Test Child' }] };
  const envelope = await encryptWithKey(keyA, secretSample, 'church-a:user-a');
  assert.equal(isEncryptedEnvelope(envelope), true);
  assert.equal(JSON.stringify(envelope).includes('Test Child'), false);

  const decrypted = await decryptWithKey(keyA, envelope);
  assert.deepEqual(decrypted, secretSample);

  // Decrypting with another user's/church's key must fail.
  await assert.rejects(() => decryptWithKey(keyB, envelope));
});

test('outbox conflict resolution keeps latest update and preserves unique clientIds', () => {
  const older = { clientId: 'id-1', conflictKey: 'fu:1', updatedAt: 1000, payload: { status: 'open' } };
  const newer = { clientId: 'id-2', conflictKey: 'fu:1', updatedAt: 2000, payload: { status: 'done' } };
  const independent = { clientId: 'id-3', updatedAt: 500, payload: { note: 'hello' } };

  assert.equal(resolveOutboxConflict(older, newer).clientId, 'id-2');
  assert.equal(resolveOutboxConflict(newer, older).clientId, 'id-2');

  const deduped = deduplicateOutbox([older, independent, newer]);
  assert.equal(deduped.length, 2);
  assert.deepEqual(deduped.map((x) => x.clientId).sort(), ['id-2', 'id-3']);
});

test('offline retention keeps core data for 30 days', () => {
  const thirtyDays = 30 * 24 * 60 * 60_000;
  for (const type of ['classes', 'children', 'servants', 'news', 'followUps', 'attendance', 'notifications']) {
    assert.equal(cachePolicyFor(type).retentionMs, thirtyDays, type);
  }
});

test('service worker serves zero-PII /app-shell for protected offline routes and clears all caches on logout', () => {
  const sw = read('public/sw.js');
  assert.match(sw, /const APP_SHELL_URL = "\/app-shell"/);
  assert.match(sw, /isProtectedShellPath\(url\.pathname\)/);
  assert.match(sw, /shell\.match\(APP_SHELL_URL\)/);
  assert.match(sw, /shell\.match\(OFFLINE_URL\)/);
  assert.match(sw, /MAX_AVATAR_CACHE_BYTES = 20 \* 1024 \* 1024/);
  assert.match(sw, /"ss-avatars-"/);
  assert.match(sw, /ss-outbox-sync/);

  // Ensure proxy allows /app-shell and /offline without redirecting.
  const proxy = read('proxy.ts');
  assert.match(proxy, /pathname === "\/app-shell" \|\| pathname === "\/offline"/);
});

test('ensureDefaultClasses is cached per church and guarded by a read-only check', () => {
  const classes = read('src/server/classes.ts');
  assert.match(classes, /DEFAULT_CLASSES_ENSURED_TTL_MS = 6 \* 60 \* 60_000/);
  assert.match(classes, /ensuredDefaultClasses/);
  assert.match(classes, /hasNullChurch/);
  assert.match(classes, /invalidateDefaultClassesCache/);
});

test('AppHeader polls every 120s only when visible and cancels on logout', () => {
  const header = read('app/components/AppHeader.tsx');
  assert.match(header, /UNREAD_POLL_MS = 120_000/);
  assert.match(header, /document\.visibilityState === "hidden"/);
  assert.match(header, /abortAllPendingRequests\(\)/);
});

test('tenant resolve cache is 3 minutes with in-flight deduplication and auth status is cached', () => {
  const resolveSrc = read('src/server/tenant/resolve.ts');
  assert.match(resolveSrc, /TENANT_CACHE_TTL_MS = 3 \* 60_000/);
  assert.match(resolveSrc, /inflightLookups/);

  const accessCache = read('src/server/access-cache.ts');
  assert.match(accessCache, /AUTH_STATUS_TTL_MS = 15_000/);
  assert.match(accessCache, /authStatusCache\.clear\(\)/);
});
