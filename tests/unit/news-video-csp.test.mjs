import test from 'node:test';
import assert from 'node:assert/strict';
import { previewNewsVideoUrl } from '../../app/lib/news-video.ts';
import nextConfig from '../../next.config.ts';

async function cspDirectives() {
  const rules = await nextConfig.headers();
  const header = rules
    .flatMap((rule) => rule.headers)
    .find((item) => item.key === 'Content-Security-Policy');
  return new Map(
    header.value.split(';').map((part) => {
      const [name, ...values] = part.trim().split(/\s+/);
      return [name, values];
    }),
  );
}

test('the CSP allows the hosts the news video player actually loads', async () => {
  const csp = await cspDirectives();
  const youtube = previewNewsVideoUrl('https://www.youtube.com/watch?v=abcdefghijk');
  const vimeo = previewNewsVideoUrl('https://vimeo.com/123456789');

  assert.ok(csp.get('img-src').includes(new URL(youtube.thumbnailUrl).origin), 'YouTube thumbnail');
  assert.ok(csp.get('frame-src').includes(new URL(youtube.embedUrl).origin), 'YouTube player');
  assert.ok(csp.get('frame-src').includes(new URL(vimeo.embedUrl).origin), 'Vimeo player');
  assert.ok(csp.get('media-src')?.includes('https:'), 'direct mp4/webm links');
});

test('the CSP stays closed for everything else', async () => {
  const csp = await cspDirectives();
  assert.deepEqual(csp.get('default-src'), ["'self'"]);
  assert.deepEqual(csp.get('object-src'), ["'none'"]);
  assert.ok(!csp.get('frame-src').includes('https:'));
  assert.ok(!csp.get('img-src').includes('https:'));
});
