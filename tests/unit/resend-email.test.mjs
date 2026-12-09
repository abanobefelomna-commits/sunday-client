import test from 'node:test';
import assert from 'node:assert/strict';
import { isEmailDeliveryConfigured, sendOtpEmail } from '../../src/server/email.ts';

function restoreEnv(previous) {
  for (const [name, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

test('Resend receives a server-authenticated verification email with a safe HTML link', async () => {
  const previous = {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    RESEND_FROM_EMAIL: process.env.RESEND_FROM_EMAIL,
    EMAIL_DELIVERY_ENABLED: process.env.EMAIL_DELIVERY_ENABLED,
  };
  const originalFetch = globalThis.fetch;
  let request;
  process.env.RESEND_API_KEY = 'unit-test-resend-key';
  process.env.RESEND_FROM_EMAIL = 'Sunday School <onboarding@resend.dev>';
  process.env.EMAIL_DELIVERY_ENABLED = 'true';
  globalThis.fetch = async (input, init) => {
    request = {
      url: String(input),
      authorization: new Headers(init?.headers).get('authorization'),
      payload: JSON.parse(String(init?.body)),
    };
    return new Response(JSON.stringify({ id: 'email_test_123' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  try {
    assert.equal(isEmailDeliveryConfigured(), true);
    assert.equal(
      await sendOtpEmail(
        'member@example.test',
        '123456',
        'email_verification',
        'https://school.example.test/verify-email?token=abc&church=abu-sefein',
      ),
      true,
    );
    assert.match(request.url, /^https:\/\/api\.resend\.com\/emails$/);
    assert.equal(request.authorization, 'Bearer unit-test-resend-key');
    assert.equal(request.payload.from, 'Sunday School <onboarding@resend.dev>');
    assert.equal(request.payload.to, 'member@example.test');
    assert.match(request.payload.subject, /تأكيد البريد الإلكتروني/);
    assert.match(request.payload.html, /&amp;church=abu-sefein/);
    assert.doesNotMatch(JSON.stringify(request.payload), /unit-test-resend-key/);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(previous);
  }
});

test('Resend errors fail closed and missing configuration never makes a request', async () => {
  const previous = {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    RESEND_FROM_EMAIL: process.env.RESEND_FROM_EMAIL,
    EMAIL_DELIVERY_ENABLED: process.env.EMAIL_DELIVERY_ENABLED,
  };
  const originalFetch = globalThis.fetch;
  const originalError = console.error;
  const originalWarn = console.warn;
  let requestCount = 0;
  const loggedErrors = [];
  globalThis.fetch = async () => {
    requestCount += 1;
    return new Response(JSON.stringify({
      statusCode: 422,
      name: 'validation_error',
      message: 'private provider response',
    }), {
      status: 422,
      headers: { 'content-type': 'application/json' },
    });
  };
  console.error = (...args) => loggedErrors.push(args.join(' '));
  console.warn = () => {};

  try {
    process.env.RESEND_API_KEY = 'unit-test-resend-key';
    process.env.RESEND_FROM_EMAIL = 'onboarding@resend.dev';
    delete process.env.EMAIL_DELIVERY_ENABLED;
    assert.equal(await sendOtpEmail('member@example.test', '123456'), false);
    assert.equal(requestCount, 0);

    process.env.EMAIL_DELIVERY_ENABLED = 'true';
    assert.equal(await sendOtpEmail('member@example.test', '123456'), false);
    assert.equal(requestCount, 1);
    assert.doesNotMatch(loggedErrors.join('\n'), /private provider response|unit-test-resend-key/);

    delete process.env.RESEND_API_KEY;
    assert.equal(isEmailDeliveryConfigured(), false);
    assert.equal(await sendOtpEmail('member@example.test', '123456'), false);
    assert.equal(requestCount, 1);
  } finally {
    globalThis.fetch = originalFetch;
    console.error = originalError;
    console.warn = originalWarn;
    restoreEnv(previous);
  }
});
