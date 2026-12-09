import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from 'node:crypto';
import { getTenantEncryptionKey } from '../platform/config.ts';

const VERSION = 'v1';
const KEY_CONTEXT = Buffer.from('sunday:super-admin:church-creation-code:key:v1', 'utf8');
const ASSOCIATED_DATA = Buffer.from('sunday:super-admin:church-creation-code:v1', 'utf8');

function getCodeEncryptionKey(): Buffer {
  return Buffer.from(
    hkdfSync('sha256', getTenantEncryptionKey(), Buffer.alloc(0), KEY_CONTEXT, 32),
  );
}

/** Authenticated, domain-separated encryption for recoverable creation codes. */
export function encryptChurchCreationCode(code: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', getCodeEncryptionKey(), iv);
  cipher.setAAD(ASSOCIATED_DATA);
  const ciphertext = Buffer.concat([cipher.update(code, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString('base64'), tag.toString('base64'), ciphertext.toString('base64')].join(':');
}

export function decryptChurchCreationCode(encoded: string): string {
  const parts = encoded.split(':');
  if (parts.length !== 4 || parts[0] !== VERSION) {
    throw new Error('Unsupported church creation code ciphertext format.');
  }

  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const ciphertext = Buffer.from(parts[3], 'base64');
  if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) {
    throw new Error('Invalid church creation code ciphertext.');
  }

  const decipher = createDecipheriv('aes-256-gcm', getCodeEncryptionKey(), iv);
  decipher.setAAD(ASSOCIATED_DATA);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}
