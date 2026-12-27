import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const { documentation } = await import('../../app/components/public-site/documentation.ts');

test('the documentation page is public and linked from both footers', () => {
  assert.match(read('app/documentation/page.tsx'), /DocumentationNotice/);
  for (const file of ['app/components/public-site/PublicLanding.tsx', 'app/components/public-site/PublicFlowShell.tsx']) {
    assert.match(read(file), /href="\/documentation"/, file);
  }
  assert.match(read('app/lib/api.ts'), /'\/documentation',/);
});

test('it names the developer and matches in both languages', () => {
  assert.match(JSON.stringify(documentation.ar), /بفضل الله\. المطوّر: فيلوباتير مينا فهمي/);
  assert.equal(documentation.ar.sections.length, documentation.en.sections.length);
});

test('the privacy policy no longer denies the offline copy the app keeps', () => {
  const policies = read('app/components/public-site/policies.ts');
  assert.doesNotMatch(policies, /لا تخزّن المنصة بيانات الخدمة على جهازك|does not currently store ministry data on your device/);
});
