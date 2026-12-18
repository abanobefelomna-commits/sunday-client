import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {
  compressImageBuffer,
  mediaDescriptorFromMeta,
  parseDataUrlImage,
  serveBinaryImage,
  toMediaDescriptor,
} from '../../src/server/upload.ts';

test('media descriptors never return base64 data URLs and keep 50-servant list payload far under 100KB', () => {
  // Simulate 50 servants each with a 1MB raw base64 avatar stored in DB.
  const hugeDataUrl = `data:image/jpeg;base64,${'A'.repeat(1_000_000)}`;
  const beforePayload = Array.from({ length: 50 }, (_, i) => ({
    id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    name: `Servant ${i}`,
    role: 'خادم',
    avatar: hugeDataUrl,
  }));
  const beforeBytes = Buffer.byteLength(JSON.stringify({ data: beforePayload }), 'utf8');

  const afterPayload = beforePayload.map((s) => {
    const desc = toMediaDescriptor(s.avatar, `/api/servants/${s.id}/avatar`, 1700000000);
    assert.equal(desc.hasMedia, true);
    assert.ok(desc.url && desc.url.startsWith(`/api/servants/${s.id}/avatar?v=`));
    assert.doesNotMatch(desc.url, /^data:/);
    return {
      id: s.id,
      name: s.name,
      role: s.role,
      avatar: desc.url,
      hasAvatar: desc.hasMedia,
      avatarVersion: desc.version,
    };
  });
  const afterBytes = Buffer.byteLength(JSON.stringify({ data: afterPayload }), 'utf8');

  assert.ok(beforeBytes > 45 * 1024 * 1024, `expected huge baseline, got ${beforeBytes}`);
  assert.ok(afterBytes < 100 * 1024, `expected <100KB list response, got ${afterBytes}`);
  assert.equal(mediaDescriptorFromMeta({ hasMedia: false }, '/api/servants/x/avatar').url, null);
  assert.equal(
    mediaDescriptorFromMeta({ hasMedia: true, externalUrl: 'https://cdn.example/a.jpg' }, '/api/servants/x/avatar').url,
    'https://cdn.example/a.jpg',
  );
});

test('compressImageBuffer shrinks a large avatar PNG to <=256px WebP under 150KB', async () => {
  const rawPng = await sharp({
    create: { width: 1024, height: 1024, channels: 4, background: { r: 40, g: 80, b: 160, alpha: 1 } },
  })
    .png()
    .toBuffer();

  const compressed = await compressImageBuffer(rawPng, 'image/png', 'avatar');
  assert.equal(compressed.mime, 'image/webp');
  assert.ok(compressed.buffer.length <= 150 * 1024, `expected <=150KB, got ${compressed.buffer.length}`);
  const meta = await sharp(compressed.buffer).metadata();
  assert.ok((meta.width ?? 9999) <= 256);
  assert.ok((meta.height ?? 9999) <= 256);
});

test('serveBinaryImage emits immutable private caching, ETag, and 304 Not Modified', async () => {
  const webp = await sharp({
    create: { width: 16, height: 16, channels: 3, background: { r: 10, g: 20, b: 30 } },
  })
    .webp()
    .toBuffer();
  const dataUrl = `data:image/webp;base64,${webp.toString('base64')}`;

  const parsed = parseDataUrlImage(dataUrl);
  assert.ok(parsed);
  assert.equal(parsed.mime, 'image/webp');

  const req = new Request('https://example.test/api/servants/1/avatar?v=1700000000');
  const res = serveBinaryImage(req, dataUrl, '1700000000');
  assert.ok(res);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/webp');
  assert.equal(res.headers.get('cache-control'), 'private, max-age=86400, immutable');
  const etag = res.headers.get('etag');
  assert.ok(etag);

  const req304 = new Request('https://example.test/api/servants/1/avatar?v=1700000000', {
    headers: { 'if-none-match': etag },
  });
  const res304 = serveBinaryImage(req304, dataUrl, '1700000000');
  assert.ok(res304);
  assert.equal(res304.status, 304);
});
