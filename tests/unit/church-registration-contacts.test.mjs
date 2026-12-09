import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  normalizeChurchContactDetails,
  RegistrationError,
} from '../../src/server/platform/churches.ts';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

test('optional church contact details normalize empty values to null', () => {
  assert.deepEqual(normalizeChurchContactDetails('', ''), {
    contactEmail: null,
    contactPhone: null,
  });
  assert.deepEqual(normalizeChurchContactDetails(null, undefined), {
    contactEmail: null,
    contactPhone: null,
  });
});

test('provided church contact details are normalized and validated', () => {
  assert.deepEqual(
    normalizeChurchContactDetails('  Office@Example.org  ', ' +20 12345678 '),
    {
      contactEmail: 'office@example.org',
      contactPhone: '+20 12345678',
    },
  );
  assert.throws(
    () => normalizeChurchContactDetails('not-an-email', ''),
    RegistrationError,
  );
  assert.throws(
    () => normalizeChurchContactDetails('', '12'),
    RegistrationError,
  );
});

test('church contact inputs are optional while administrator account inputs remain required', () => {
  const form = read('app/register/church/register-church-flow.tsx');
  const service = read('src/server/platform/churches.ts');

  assert.match(form, /name="contactEmail" type="email"[^>]*\/>/);
  assert.match(form, /name="contactPhone" type="tel"[^>]*\/>/);
  assert.doesNotMatch(form, /name="contact(?:Email|Phone)"[^>]*required/);
  assert.match(form, /name="adminEmail" type="email"[^>]*required/);
  assert.match(service, /if \(!validEmail\(adminEmail\)\)/);
});

test('platform migration preserves existing contact data and only relaxes email nullability', () => {
  const migration = read('db/platform/010_optional_church_contact_email.sql');

  assert.match(
    migration,
    /ALTER COLUMN "contactEmail" DROP NOT NULL/,
  );
  assert.doesNotMatch(migration, /\b(UPDATE|DELETE|TRUNCATE|DROP TABLE)\b/i);
});
