import test from 'node:test';
import assert from 'node:assert/strict';

const { normalizePhone, samePhone, PHONE_COUNTRIES } = await import('../../app/lib/phone.ts');

test('Egyptian mobiles keep the local 01 form used by existing accounts', () => {
  for (const input of ['01012345678', '+201012345678', '00201012345678', '+20 010 1234-5678', '٠١٠١٢٣٤٥٦٧٨']) {
    assert.equal(normalizePhone(input), '01012345678', input);
  }
  assert.equal(normalizePhone('1012345678', 'EG'), '01012345678');
});

test('other countries are stored as E.164', () => {
  assert.equal(normalizePhone('0412 345 678', 'AU'), '+61412345678');
  assert.equal(normalizePhone('(415) 555-2671', 'US'), '+14155552671');
  assert.equal(normalizePhone('+61 412 345 678'), '+61412345678');
  assert.equal(normalizePhone('0044 7911 123456'), '+447911123456');
});

test('a typed international prefix wins over the selected country', () => {
  assert.equal(normalizePhone('+61412345678', 'EG'), '+61412345678');
});

test('invalid numbers are rejected', () => {
  for (const [input, iso] of [['', 'EG'], ['abc', 'EG'], ['123', 'US'], ['0101234567', 'EG'], ['+2012', undefined], ['+1234567890123456', undefined], ['01012345678x', 'EG']]) {
    assert.equal(normalizePhone(input, iso), null, input);
  }
});

test('samePhone compares different spellings of one number', () => {
  assert.equal(samePhone('01012345678', '+201012345678'), true);
  assert.equal(samePhone('01012345678', '01112345678'), false);
  assert.equal(samePhone(null, ''), false);
});

test('the country list has unique codes and starts with Egypt', () => {
  assert.equal(PHONE_COUNTRIES[0].iso, 'EG');
  assert.equal(new Set(PHONE_COUNTRIES.map((c) => c.iso)).size, PHONE_COUNTRIES.length);
});
