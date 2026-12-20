#!/usr/bin/env node
/**
 * Read-only latency and availability smoke test.
 *
 *   node scripts/smoke-latency.mjs https://sunday-client-j4yj.vercel.app
 *   node scripts/smoke-latency.mjs https://... --samples 15
 *
 * Safe by design: only GET requests to public endpoints, no login, no
 * registration, no cookies, no data written, ~3 requests per second at most.
 * It reports first-request (cold) versus warm latency, p50/p95/max, status
 * codes, the Vercel region that served the request and the Server-Timing header.
 */
const args = process.argv.slice(2);
const base = (args.find((a) => /^https?:\/\//.test(a)) || 'http://localhost:3000').replace(/\/$/, '');
const samplesIdx = args.indexOf('--samples');
const samples = Math.max(3, Math.min(30, Number(samplesIdx >= 0 ? args[samplesIdx + 1] : 10) || 10));

const expectIdx = args.indexOf('--expect-sha');
const expectSha = expectIdx >= 0 ? String(args[expectIdx + 1] || '').slice(0, 7) : '';

const targets = [
  ['health', '/api/health'],
  ['login page', '/login'],
  ['register church page', '/register/church'],
  ['public preview', '/api/public/preview'],
  ['public churches list', '/api/public/churches'],
  ['seasonal theme', '/api/public/seasonal-theme'],
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];

async function hit(path) {
  const started = performance.now();
  try {
    const res = await fetch(base + path, { redirect: 'manual', signal: AbortSignal.timeout(30_000), cache: 'no-store' });
    await res.arrayBuffer();
    return {
      ms: performance.now() - started,
      status: res.status,
      region: (res.headers.get('x-vercel-id') || '').split('::')[0] || '-',
      timing: res.headers.get('server-timing') || '',
    };
  } catch (error) {
    return { ms: performance.now() - started, status: 0, error: error?.name || 'error', region: '-', timing: '' };
  }
}

console.log(`Target: ${base}   samples per endpoint: ${samples}\n`);
const problems = [];

// Which commit is the live site running? (use --expect-sha <git short sha>)
try {
  const res = await fetch(`${base}/api/version`, { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
  const info = await res.json();
  console.log(`Deployed commit: ${info.sha || 'unknown'}   built: ${info.builtAt || '-'}`);
  if (expectSha && info.sha !== expectSha) {
    problems.push(`live site runs ${info.sha || 'unknown'} but you expected ${expectSha}: the deploy is not finished or failed`);
  }
} catch {
  console.log('Deployed commit: could not read /api/version');
}
console.log('');
for (const [name, path] of targets) {
  const results = [];
  for (let i = 0; i < samples; i += 1) {
    results.push(await hit(path));
    await sleep(350);
  }
  const ok = results.filter((r) => r.status >= 200 && r.status < 400);
  const failed = results.length - ok.length;
  const warm = ok.slice(1).map((r) => r.ms).sort((a, b) => a - b);
  const first = results[0];
  const statuses = [...new Set(results.map((r) => r.status || r.error))].join(',');
  console.log(
    `${name.padEnd(22)} ${path.padEnd(30)} status=${statuses.padEnd(8)} ` +
      `first=${Math.round(first.ms)}ms  p50=${warm.length ? Math.round(pct(warm, 50)) : '-'}ms  ` +
      `p95=${warm.length ? Math.round(pct(warm, 95)) : '-'}ms  max=${warm.length ? Math.round(warm[warm.length - 1]) : '-'}ms  ` +
      `region=${first.region}${first.timing ? `  timing=${first.timing.slice(0, 80)}` : ''}`,
  );
  if (failed > 0) problems.push(`${name}: ${failed}/${samples} failed (${statuses})`);
  if (warm.length && pct(warm, 95) > 2500) problems.push(`${name}: p95 is ${Math.round(pct(warm, 95))}ms (slow)`);
  if (first.ms > 6000) problems.push(`${name}: first request took ${Math.round(first.ms)}ms (cold start)`);
}
console.log(problems.length ? `\nPROBLEMS:\n- ${problems.join('\n- ')}` : '\nNo availability or latency problems found.');
process.exit(problems.length ? 1 : 0);
