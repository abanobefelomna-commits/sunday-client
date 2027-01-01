import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  SENTRY_DATA_COLLECTION,
  getSentryTracesSampleRate,
  sanitizeSentryBreadcrumb,
  sanitizeSentryEvent,
  sanitizeSentryLog,
  sanitizeSentryPath,
  sanitizeSentrySpan,
  sanitizeSentryText,
  sanitizeSentryTransaction,
} from '../../app/lib/sentry-privacy.ts';

const CHILD_ID = '17d5aa93-434f-4c5e-911c-2724d1d04a97';
const SECRET_NAME = 'ZkChildName9f3';
const JWT =
  'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEyMyJ9.c2lnbmF0dXJlLXNlY3JldC12YWx1ZQ';
const LONG_TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789AbCd';

test('dataCollection disables every collection category', () => {
  assert.deepEqual(SENTRY_DATA_COLLECTION, {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
    graphQL: { document: false, variables: false },
    genAI: { inputs: false, outputs: false },
    mcp: { inputs: false, outputs: false },
    databaseQueryData: false,
    queues: false,
    stackFrameVariables: false,
    frameContextLines: 0,
    hostName: false,
  });
});

test('trace sample rate is full outside production and sampled in production', () => {
  assert.equal(getSentryTracesSampleRate('production'), 0.1);
  assert.equal(getSentryTracesSampleRate('development'), 1.0);
  assert.equal(getSentryTracesSampleRate('test'), 1.0);
  assert.equal(getSentryTracesSampleRate(undefined), 1.0);
});

test('sanitizeSentryText redacts sensitive patterns but keeps diagnostics', () => {
  const input = [
    'Failed for parent@example.com',
    `phone 01012345678 / +20 101 234 5678`,
    `postgres://user:pass@db.example.com:5432/church?sslmode=require`,
    'https://app.example.com/children/123?name=Mary#notes',
    `Authorization: Bearer ${JWT}`,
    'password=supersecret&api_key=abc123',
    'SENTRY_AUTH_TOKEN=some-token-value',
    `DETAIL: Key (email)=(parent@example.com) already exists.`,
    `child ${CHILD_ID} token ${LONG_TOKEN}`,
    'path C:\\Users\\DELL\\project\\app\\page.tsx',
  ].join(' | ');

  const output = sanitizeSentryText(input);

  for (const forbidden of [
    'parent@example.com',
    '01012345678',
    '+20 101 234 5678',
    'postgres://',
    'db.example.com',
    'app.example.com',
    'name=Mary',
    'eyJhbGciOiJIUzI1NiJ9',
    'supersecret',
    'abc123',
    'some-token-value',
    'Key (email)',
    CHILD_ID,
    LONG_TOKEN,
    'DELL',
  ]) {
    assert.equal(output.includes(forbidden), false, `leaked: ${forbidden}`);
  }
  assert.match(output, /parent@example\.com|\[email\]/);
  assert.match(output, /\[email\]/);
  assert.match(output, /\[phone\]/);
  assert.match(output, /\[database-url\]/);
  assert.match(output, /\[url\]/);
  assert.match(output, /\[redacted\]/);
  assert.match(output, /\[database-detail\]/);
  assert.match(output, /\[id\]/);
  assert.match(output, /\[token\]/);
  assert.match(output, /\[user\]/);
  assert.equal(sanitizeSentryText('TypeError: Cannot read properties of undefined'), 'TypeError: Cannot read properties of undefined');
  assert.equal(sanitizeSentryText(null), '');
  assert.equal(sanitizeSentryText(undefined), '');
});

test('sanitizeSentryPath keeps only path and replaces identifiers', () => {
  assert.equal(
    sanitizeSentryPath(`https://app.example.com/children/${CHILD_ID}?name=Mary#notes`),
    '/children/[id]',
  );
  assert.equal(sanitizeSentryPath(`/children/${CHILD_ID}/profile`), '/children/[id]/profile');
  assert.equal(sanitizeSentryPath('/classes/123/students/98765'), '/classes/[id]/students/[id]');
  assert.equal(sanitizeSentryPath('/chunks/abcdef1234567890.js'), '/chunks/[id]');
  assert.equal(sanitizeSentryPath('/files/' + 'A'.repeat(24)), '/files/[id]');
  assert.equal(sanitizeSentryPath('/files/%D9%85%D8%B1%D9%8A%D9%85'), '/files/[id]');
  assert.equal(sanitizeSentryPath('/files/مريم'), '/files/[id]');
  assert.equal(sanitizeSentryPath('/children/[childId]/profile'), '/children/[childId]/profile');
  assert.equal(sanitizeSentryPath('/api/children?token=abc'), '/api/children');
  assert.equal(sanitizeSentryPath('children?x=1'), '/children');
  assert.equal(sanitizeSentryPath(''), '/');
  assert.equal(sanitizeSentryPath('http://[invalid'), '/');
  assert.equal(sanitizeSentryPath('javascript:alert(1)'), '/');
});

test('sanitizeSentryBreadcrumb keeps only path-only network and navigation crumbs', () => {
  assert.equal(
    sanitizeSentryBreadcrumb({ type: 'console', category: 'console', message: 'child Mary' }),
    null,
  );
  assert.equal(
    sanitizeSentryBreadcrumb({ type: 'default', category: 'ui.click', message: 'click Mary' }),
    null,
  );
  assert.equal(
    sanitizeSentryBreadcrumb({ type: 'default', category: 'sentry.event', message: 'event' }),
    null,
  );

  const fetchCrumb = sanitizeSentryBreadcrumb({
    type: 'fetch',
    category: 'fetch',
    level: 'error',
    timestamp: 123,
    message: `POST https://app.example.com/api/children/${CHILD_ID}?name=Mary`,
    data: {
      method: 'POST',
      url: `https://app.example.com/api/children/${CHILD_ID}?name=Mary#x`,
      status_code: 500,
      request_body_size: 42,
      response_body_size: 13,
      'url.query': 'name=Mary',
      request: { body: `{"name":"${SECRET_NAME}"}` },
      headers: { cookie: 'session=secret' },
    },
  });

  assert.deepEqual(fetchCrumb, {
    type: 'fetch',
    category: 'fetch',
    level: 'error',
    timestamp: 123,
    message: 'POST /api/children/[id]',
    data: {
      method: 'POST',
      status_code: 500,
      url: '/api/children/[id]',
    },
  });

  const navCrumb = sanitizeSentryBreadcrumb({
    type: 'navigation',
    category: 'navigation',
    data: {
      from: `/children/${CHILD_ID}?tab=notes`,
      to: '/dashboard?name=Mary#top',
    },
  });
  assert.deepEqual(navCrumb, {
    type: 'navigation',
    category: 'navigation',
    message: '/children/[id] -> /dashboard',
    data: { from: '/children/[id]', to: '/dashboard' },
  });

  assert.deepEqual(
    sanitizeSentryBreadcrumb({
      type: 'xhr',
      category: 'xhr',
      data: { method: 'get', url: '/api/me?x=1', status_code: 200 },
    }),
    {
      type: 'xhr',
      category: 'xhr',
      message: 'GET /api/me',
      data: { method: 'GET', status_code: 200, url: '/api/me' },
    },
  );

  assert.equal(sanitizeSentryBreadcrumb({ type: 'http' })?.type, 'http');
});

test('sanitizeSentrySpan drops sensitive attributes and sanitizes URLs/names', () => {
  const span = sanitizeSentrySpan({
    trace_id: 'abcdef0123456789abcdef0123456789',
    span_id: 'abcdef0123456789',
    parent_span_id: '1111111111111111',
    name: `GET https://app.example.com/api/children/${CHILD_ID}?name=Mary`,
    start_timestamp: 100,
    end_timestamp: 250,
    status: 'error',
    is_segment: false,
    links: [{ trace_id: 'x', span_id: 'y' }],
    attributes: {
      'http.request.method': 'GET',
      'url.full': `https://app.example.com/api/children/${CHILD_ID}?name=Mary`,
      'http.route': '/api/children/[childId]',
      'http.response.status_code': 500,
      'server.address': 'app.example.com',
      'client.address': '203.0.113.7',
      'http.request.header.cookie': 'session=secret',
      'http.request.header.authorization': `Bearer ${JWT}`,
      'http.request.body': `{"name":"${SECRET_NAME}"}`,
      'url.query': 'name=Mary',
      'db.query.text': `select * from children where name = '${SECRET_NAME}'`,
      'gen_ai.prompt': `Tell me about ${SECRET_NAME}`,
      'user.id': 'user-1',
      'input.value': SECRET_NAME,
      'output.value': SECRET_NAME,
      'custom.email': 'parent@example.com',
      'custom.phone': '01012345678',
      'sentry.op': 'http.client',
      'next.route': '/children/[childId]/page',
      'custom.note': 'Contact parent@example.com or 01012345678',
      'custom.typed': { value: '01012345678', type: 'string', unit: 'millisecond' },
      'custom.count': 5,
      'custom.flag': true,
      'custom.object': { nested: SECRET_NAME },
    },
  });

  assert.deepEqual(span, {
    trace_id: 'abcdef0123456789abcdef0123456789',
    span_id: 'abcdef0123456789',
    parent_span_id: '1111111111111111',
    name: 'GET /api/children/[id]',
    start_timestamp: 100,
    end_timestamp: 250,
    status: 'error',
    is_segment: false,
    attributes: {
      'http.request.method': 'GET',
      'url.full': '/api/children/[id]',
      'http.route': '/api/children/[childId]',
      'http.response.status_code': 500,
      'sentry.op': 'http.client',
      'next.route': '/children/[childId]/page',
      'custom.note': 'Contact [email] or [phone]',
      'custom.typed': { value: '[phone]', type: 'string', unit: 'millisecond' },
      'custom.count': 5,
      'custom.flag': true,
    },
  });
  assert.equal(JSON.stringify(span).includes(SECRET_NAME), false);
  assert.equal(JSON.stringify(span).includes('secret'), false);
  assert.equal('links' in span, false);
});

test('sanitizeSentryLog sanitizes message and attributes', () => {
  const log = sanitizeSentryLog({
    level: 'error',
    message: `Failed for parent@example.com phone 01012345678 child ${CHILD_ID}`,
    severityNumber: 17,
    attributes: {
      'user.id': 'u1',
      'child.name': SECRET_NAME,
      'http.request.header.cookie': 'session=secret',
      'custom.note': 'call +20 101 234 5678',
      'custom.count': 3,
    },
  });

  assert.deepEqual(log, {
    level: 'error',
    message: 'Failed for [email] phone [phone] child [id]',
    severityNumber: 17,
    attributes: {
      'custom.note': 'call [phone]',
      'custom.count': 3,
    },
  });
  assert.equal(sanitizeSentryLog({ level: 'verbose', message: 'x' }), null);
});

test('sanitizeSentryEvent reconstructs only safe fields', () => {
  const rawEvent = {
    event_id: '1234567890abcdef1234567890abcdef',
    timestamp: 1700000000,
    platform: 'javascript',
    release: 'sunday-client@1.0.0',
    environment: 'production',
    transaction: `/children/${CHILD_ID}?tab=notes`,
    user: {
      id: 'user-1',
      email: 'parent@example.com',
      ip_address: '203.0.113.7',
      name: SECRET_NAME,
    },
    request: {
      url: `https://app.example.com/children/${CHILD_ID}?name=Mary`,
      method: 'POST',
      headers: { cookie: 'session=secret', authorization: `Bearer ${JWT}` },
      data: { childName: SECRET_NAME, phone: '01012345678' },
      query_string: 'name=Mary',
      cookies: { session: 'secret' },
    },
    server_name: 'prod-host-1',
    extra: { childName: SECRET_NAME, address: '123 Secret Street' },
    tags: { child: SECRET_NAME, church: 'Secret Church' },
    modules: { secret: '1.0.0' },
    threads: { values: [{ stacktrace: { frames: [{ vars: { name: SECRET_NAME } }] } }] },
    fingerprint: [SECRET_NAME],
    sdkProcessingMetadata: { normalizedRequest: { headers: { cookie: 'secret' } } },
    message: `Failed processing child ${CHILD_ID} for parent@example.com`,
    logentry: { message: 'Child failed', params: [SECRET_NAME, '01012345678'] },
    contexts: {
      browser: { name: 'Chrome', version: '120' },
      os: { name: 'Windows' },
      device: { name: 'PC' },
      culture: { locale: 'ar-EG' },
      response: { headers: { 'set-cookie': 'session=secret' } },
      state: { state: { type: 'custom', value: { name: SECRET_NAME } } },
      profile: { profile_id: 'abc' },
      flags: { values: { secret: true } },
      trace: {
        trace_id: 'abcdef0123456789abcdef0123456789',
        span_id: 'abcdef0123456789',
        parent_span_id: '1111111111111111',
        op: 'http.server',
        status: 'ok',
        origin: 'auto.http.nextjs',
        data: { 'http.request.header.cookie': 'session=secret' },
      },
      nextjs: {
        routePath: '/children/[childId]',
        routeType: 'render',
        routerKind: 'App Router',
        renderSource: 'react-server-components',
        requestPath: `/children/${CHILD_ID}?name=Mary`,
        route: `/children/${CHILD_ID}`,
        privateNote: SECRET_NAME,
      },
      runtime: { name: 'node', version: '24.0.0' },
    },
    exception: {
      values: [
        {
          type: 'Error',
          value: `Failed for parent@example.com phone 01012345678 child ${CHILD_ID} password=secret Bearer ${JWT}`,
          module: 'app/api/children/route.ts',
          mechanism: {
            type: 'auto.function.nextjs',
            handled: false,
            data: { email: 'parent@example.com', name: SECRET_NAME },
          },
          stacktrace: {
            frames: [
              {
                filename: `https://app.example.com/_next/static/chunks/app/children/page-abc123.js?token=secret#x`,
                function: 'loadChild',
                module: 'app/children/page.tsx',
                platform: 'javascript',
                lineno: 42,
                colno: 7,
                in_app: true,
                debug_id: '12345678-1234-1234-1234-123456789012',
                vars: { childName: SECRET_NAME, phone: '01012345678' },
                context_line: `const name = "${SECRET_NAME}";`,
                pre_context: [`// ${SECRET_NAME}`],
                post_context: [`// ${SECRET_NAME}`],
                abs_path: '/Users/parent/project/app/children/page.tsx',
                module_metadata: { secret: SECRET_NAME },
              },
              {
                filename: 'C:\\Users\\DELL\\project\\app\\api\\children\\route.ts',
                function: 'GET',
                lineno: 10,
                colno: 1,
                in_app: true,
              },
              {
                filename: 'D:/private-checkout/app/api/children/route.ts',
                function: 'POST',
                lineno: 12,
                colno: 2,
                in_app: true,
              },
            ],
          },
        },
        {
          type: 'TypeError',
          value: "Cannot read properties of undefined (reading 'foo')",
          stacktrace: {
            frames: [{ filename: 'webpack-internal:///./app/dashboard/page.tsx', lineno: 5 }],
          },
        },
      ],
    },
    debug_meta: {
      images: [
        {
          type: 'sourcemap',
          code_file: `https://app.example.com/_next/static/chunks/app/children/page-abc123.js?v=1`,
          debug_id: '12345678-1234-1234-1234-123456789012',
          debug_file: '/Users/parent/private/source.js',
          secret: SECRET_NAME,
        },
      ],
    },
    breadcrumbs: [
      {
        type: 'console',
        category: 'console',
        message: `child ${SECRET_NAME} 01012345678`,
        data: { arguments: [SECRET_NAME, '01012345678'] },
      },
      {
        type: 'default',
        category: 'ui.click',
        message: `clicked ${SECRET_NAME}`,
      },
      {
        type: 'fetch',
        category: 'fetch',
        data: {
          method: 'POST',
          url: `https://app.example.com/api/children/${CHILD_ID}?name=${SECRET_NAME}`,
          status_code: 500,
          headers: { cookie: 'session=secret' },
          body: `{"name":"${SECRET_NAME}"}`,
        },
      },
      {
        type: 'navigation',
        category: 'navigation',
        data: {
          from: `/children/${CHILD_ID}?name=${SECRET_NAME}`,
          to: '/dashboard',
        },
      },
    ],
  };

  const sanitized = sanitizeSentryEvent(rawEvent);
  assert.ok(sanitized);

  for (const key of [
    'user',
    'request',
    'server_name',
    'extra',
    'tags',
    'modules',
    'threads',
    'fingerprint',
    'sdkProcessingMetadata',
  ]) {
    assert.equal(key in sanitized, false, `unexpected field: ${key}`);
  }

  assert.equal(JSON.stringify(sanitized).includes(SECRET_NAME), false);
  assert.equal(JSON.stringify(sanitized).includes('parent@example.com'), false);
  assert.equal(JSON.stringify(sanitized).includes('01012345678'), false);
  assert.equal(JSON.stringify(sanitized).includes('session=secret'), false);
  assert.equal(JSON.stringify(sanitized).includes('Secret Street'), false);
  assert.equal(JSON.stringify(sanitized).includes('Secret Church'), false);
  assert.equal(JSON.stringify(sanitized).includes('DELL'), false);
  assert.equal(JSON.stringify(sanitized).includes('/Users/parent'), false);

  assert.deepEqual(Object.keys(sanitized.contexts).sort(), ['nextjs', 'runtime', 'trace']);
  assert.equal(sanitized.contexts.trace.data, undefined);
  assert.equal(sanitized.contexts.nextjs.requestPath, '/children/[id]');
  assert.equal(sanitized.contexts.nextjs.route, '/children/[id]');
  assert.equal(sanitized.contexts.nextjs.routeType, 'render');
  assert.equal(sanitized.contexts.nextjs.privateNote, undefined);
  assert.equal(sanitized.contexts.runtime.version, '24.0.0');

  assert.equal(sanitized.transaction, '/children/[id]');
  assert.equal(sanitized.transaction.includes(CHILD_ID), false);
  assert.equal(sanitized.message.includes('parent@example.com'), false);
  assert.equal(sanitized.logentry.params, undefined);

  const exception = sanitized.exception.values[0];
  assert.equal(exception.type, 'Error');
  assert.equal(exception.value.includes('parent@example.com'), false);
  assert.equal(exception.value.includes('01012345678'), false);
  assert.equal(exception.value.includes(CHILD_ID), false);
  assert.equal(exception.value.includes('password=secret'), false);
  assert.equal(exception.value.includes(JWT), false);
  assert.deepEqual(exception.mechanism, { type: 'auto.function.nextjs', handled: false });

  const [frame, windowsFrame] = exception.stacktrace.frames;
  assert.equal(frame.filename, '/_next/static/chunks/app/children/page-abc123.js');
  assert.equal(frame.lineno, 42);
  assert.equal(frame.colno, 7);
  assert.equal(frame.in_app, true);
  assert.equal(frame.debug_id, '12345678-1234-1234-1234-123456789012');
  assert.equal(frame.vars, undefined);
  assert.equal(frame.context_line, undefined);
  assert.equal(frame.pre_context, undefined);
  assert.equal(frame.post_context, undefined);
  assert.equal(frame.abs_path, undefined);
  assert.equal(frame.module_metadata, undefined);
  assert.equal(windowsFrame.filename.startsWith('[user]'), true);
  assert.equal(windowsFrame.filename.includes('DELL'), false);
  assert.equal(exception.stacktrace.frames[2].filename, '[root]/route.ts');
  assert.equal(exception.stacktrace.frames[2].filename.includes('private-checkout'), false);

  const secondFrame = sanitized.exception.values[1].stacktrace.frames[0];
  assert.equal(secondFrame.filename, '/app/dashboard/page.tsx');

  assert.deepEqual(sanitized.debug_meta, {
    images: [
      {
        type: 'sourcemap',
        code_file: '/_next/static/chunks/app/children/page-abc123.js',
        debug_id: '12345678-1234-1234-1234-123456789012',
        debug_file: '[user]/private/source.js',
      },
    ],
  });

  assert.equal(sanitized.breadcrumbs.length, 2);
  assert.equal(sanitized.breadcrumbs[0].type, 'fetch');
  assert.equal(sanitized.breadcrumbs[0].data.url, '/api/children/[id]');
  assert.equal(sanitized.breadcrumbs[0].data.status_code, 500);
  assert.equal(sanitized.breadcrumbs[0].data.headers, undefined);
  assert.equal(sanitized.breadcrumbs[0].data.body, undefined);
  assert.equal(sanitized.breadcrumbs[1].type, 'navigation');
  assert.equal(sanitized.breadcrumbs[1].data.from, '/children/[id]');
  assert.equal(sanitized.breadcrumbs[1].data.to, '/dashboard');
});

test('sanitizeSentryEvent drops non-error/non-transaction and empty events', () => {
  assert.equal(sanitizeSentryEvent({ type: 'replay_event', exception: { values: [] } }), null);
  assert.equal(sanitizeSentryEvent({ type: 'feedback', message: 'hello' }), null);
  assert.equal(sanitizeSentryEvent({ type: 'profile', message: 'hello' }), null);
  assert.equal(
    sanitizeSentryEvent({
      user: { id: 'u1' },
      extra: { childName: SECRET_NAME },
      tags: { child: SECRET_NAME },
    }),
    null,
  );
});

test('sanitizeSentryTransaction keeps type and sanitizes static spans', () => {
  const transaction = sanitizeSentryTransaction({
    type: 'transaction',
    event_id: '1234567890abcdef1234567890abcdef',
    transaction: `GET /api/children/${CHILD_ID}`,
    user: { id: 'u1' },
    exception: undefined,
    spans: [
      {
        span_id: 'abcdef0123456789',
        trace_id: 'abcdef0123456789abcdef0123456789',
        parent_span_id: '1111111111111111',
        op: 'http.client',
        description: `GET https://app.example.com/api/children/${CHILD_ID}?name=Mary`,
        start_timestamp: 1,
        timestamp: 2,
        status: 'ok',
        origin: 'auto.http.browser',
        is_segment: false,
        data: {
          'http.request.header.cookie': 'session=secret',
          'url.full': `https://app.example.com/api/children/${CHILD_ID}?name=Mary`,
          'custom.note': 'parent@example.com',
        },
        links: [{ trace_id: 'x' }],
        measurements: { lcp: { value: 1234, unit: 'millisecond' } },
      },
    ],
  });

  assert.ok(transaction);
  assert.equal(transaction.type, 'transaction');
  assert.equal('user' in transaction, false);
  assert.equal(transaction.transaction.includes(CHILD_ID), false);
  assert.equal(transaction.spans.length, 1);
  const span = transaction.spans[0];
  assert.equal(span.description.includes(CHILD_ID), false);
  assert.deepEqual(span.data, {
    'url.full': '/api/children/[id]',
    'custom.note': '[email]',
  });
  assert.equal(span.links, undefined);
  assert.equal(span.measurements, undefined);
});

test('sanitizeSentryText and attributes redact R2/AWS access keys and signed URL parameters', () => {
  const accessKeyId = 'AKIAIOSFODNN7EXAMPLE';
  const secretAccessKey = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
  const sessionToken = 'FwoGZXIvYXdzEBYaDExampleSessionToken1234567890';
  const signature = 'deadbeefcafebabe0123456789abcdef0123456789abcdef0123456789abcdef';
  const text = sanitizeSentryText(
    [
      `accessKeyId=${accessKeyId}`,
      `aws_secret_access_key=${secretAccessKey}`,
      `X-Amz-Signature=${signature}&X-Amz-Credential=${accessKeyId}%2F20261229%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Security-Token=${sessionToken}`,
      `x-amz-session-token: ${sessionToken}`,
      'failed to presign r2 object',
    ].join(' | '),
  );

  for (const forbidden of [accessKeyId, secretAccessKey, sessionToken, signature]) {
    assert.equal(text.includes(forbidden), false, `leaked: ${forbidden}`);
  }
  assert.match(text, /accessKeyId=\[redacted\]/);
  assert.match(text, /X-Amz-Signature=\[redacted\]/);
  assert.match(text, /failed to presign r2 object/);

  const span = sanitizeSentrySpan({
    trace_id: 'abcdef0123456789abcdef0123456789',
    span_id: 'abcdef0123456789',
    parent_span_id: '1111111111111111',
    name: 'PUT r2 object',
    start_timestamp: 1,
    end_timestamp: 2,
    status: 'error',
    is_segment: false,
    attributes: {
      'r2.access_key_id': accessKeyId,
      'r2.secret_access_key': secretAccessKey,
      'aws.security_token': sessionToken,
      'x-amz-signature': signature,
      'sentry.op': 'r2.put',
    },
  });
  assert.deepEqual(span.attributes, { 'sentry.op': 'r2.put' });
  assert.equal(JSON.stringify(span).includes(accessKeyId), false);
  assert.equal(JSON.stringify(span).includes(signature), false);

  const log = sanitizeSentryLog({
    level: 'error',
    message: `R2 presign failed access_key=${accessKeyId}`,
    severityNumber: 17,
    attributes: {
      'r2.accessKeyId': accessKeyId,
      'x-amz-signature': signature,
      'custom.count': 1,
    },
  });
  assert.equal(log.message.includes(accessKeyId), false);
  assert.deepEqual(log.attributes, { 'custom.count': 1 });
});

test('Sentry wiring follows the privacy-safe setup', () => {
  const root = resolve(import.meta.dirname, '../..');
  const read = (file) => readFileSync(resolve(root, file), 'utf8');

  const serverConfig = read('sentry.server.config.ts');
  const clientConfig = read('app/lib/sentry-client.ts');
  const clientEntry = read('instrumentation-client.ts');
  const instrumentation = read('instrumentation.ts');
  const globalError = read('app/global-error.tsx');
  const nextConfig = read('next.config.ts');

  const stripComments = (source) =>
    source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

  assert.match(stripComments(serverConfig), /NEXT_PUBLIC_SENTRY_DSN/);
  assert.match(stripComments(clientEntry), /NEXT_PUBLIC_SENTRY_DSN/);
  for (const source of [serverConfig, clientConfig]) {
    const code = stripComments(source);
    assert.match(code, /SENTRY_DATA_COLLECTION/);
    assert.match(code, /sanitizeSentryEvent/);
    assert.match(code, /sanitizeSentryBreadcrumb/);
    assert.match(code, /sanitizeSentrySpan/);
    assert.match(code, /sanitizeSentryLog/);
    assert.doesNotMatch(code, /replayIntegration|replaysSessionSampleRate|feedbackIntegration/);
    assert.doesNotMatch(code, /consoleLoggingIntegration/);
    assert.doesNotMatch(code, /sendDefaultPii/);
    assert.doesNotMatch(code, /beforeSendTransaction/);
    assert.doesNotMatch(code, /ingest\.sentry\.io|ingest\.[a-z]+\.sentry\.io|https:\/\/[0-9a-f]+@/i);
  }

  assert.match(serverConfig, /tracePropagationTargets: \[\]/);
  assert.match(serverConfig, /includeServerName: false/);
  assert.match(serverConfig, /agentSetupComplete: true/);
  assert.match(clientConfig, /tracePropagationTargets: \[\/\^\\\/api\/\]/);
  assert.match(clientEntry, /export function onRouterTransitionStart/);
  assert.match(clientEntry, /captureRouterTransitionStart\(href, navigationType\)/);
  assert.match(instrumentation, /NEXT_RUNTIME === "nodejs"/);
  assert.match(instrumentation, /await import\("\.\/sentry\.server\.config"\)/);
  assert.match(instrumentation, /export async function onRequestError/);
  assert.match(instrumentation, /captureRequestError\(\.\.\.args\)/);
  assert.match(globalError, /"use client"/);
  assert.match(globalError, /captureException\(error\)/);
  assert.match(globalError, /<html/);
  assert.match(globalError, /<body/);
  assert.doesNotMatch(globalError, /generateMetadata|metadata\s*=/);
  assert.match(nextConfig, /withSentryConfig/);
  assert.match(nextConfig, /org: "f-9e"/);
  assert.match(nextConfig, /project: "sunday-client"/);
  assert.match(nextConfig, /authToken: process\.env\.SENTRY_AUTH_TOKEN/);
  assert.match(nextConfig, /process\.env\.NEXT_PUBLIC_SENTRY_DSN/);
  assert.doesNotMatch(nextConfig, /https:\/\/[0-9a-f]+@/i);
});

test('Sentry SDK is downloaded only when a DSN is configured', () => {
  const root = resolve(import.meta.dirname, '../..');
  const read = (file) => readFileSync(resolve(root, file), 'utf8');

  // A static value import puts the SDK in every page and every cold start,
  // even when Sentry is switched off.
  const staticImport = /^import\s+(?!type\b)[^;]*?from\s+["']@sentry\/nextjs["']/m;
  for (const file of ['instrumentation-client.ts', 'instrumentation.ts', 'app/global-error.tsx']) {
    assert.doesNotMatch(read(file), staticImport, file);
  }

  assert.match(read('instrumentation-client.ts'), /if \(dsn\) \{[\s\S]*import\("\.\/app\/lib\/sentry-client"\)/);
  assert.match(read('instrumentation.ts'), /NEXT_PUBLIC_SENTRY_DSN/);
});
