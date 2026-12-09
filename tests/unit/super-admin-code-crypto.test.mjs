import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decryptChurchCreationCode,
  encryptChurchCreationCode,
} from '../../src/server/super-admin/code-crypto.ts';

const originalTenantSecret = process.env.TENANT_SECRET_KEY;

test('church creation code ciphertext round-trips with authenticated encryption', () => {
  process.env.TENANT_SECRET_KEY = '4f'.repeat(32);
  const code = 'CC-TEST-7X9K-PQ2M';
  const ciphertext = encryptChurchCreationCode(code);

  assert.match(ciphertext, /^v1:/);
  assert.notEqual(ciphertext, encryptChurchCreationCode(code));
  assert.equal(decryptChurchCreationCode(ciphertext), code);
});

test('church creation code ciphertext rejects tampering and key changes', () => {
  process.env.TENANT_SECRET_KEY = '4f'.repeat(32);
  const ciphertext = encryptChurchCreationCode('CC-TEST-7X9K-PQ2M');
  const parts = ciphertext.split(':');
  parts[2] = `${parts[2][0] === 'A' ? 'B' : 'A'}${parts[2].slice(1)}`;
  assert.throws(() => decryptChurchCreationCode(parts.join(':')));

  process.env.TENANT_SECRET_KEY = '5a'.repeat(32);
  assert.throws(() => decryptChurchCreationCode(ciphertext));
});

test.after(() => {
  if (originalTenantSecret === undefined) delete process.env.TENANT_SECRET_KEY;
  else process.env.TENANT_SECRET_KEY = originalTenantSecret;
});
