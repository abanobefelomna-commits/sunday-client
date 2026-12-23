#!/usr/bin/env node
/**
 * Produce the SUPER_ADMIN_PASSWORD_HASH value for the Super Admin bootstrap.
 *
 * The password is typed into the terminal with echo disabled, is never written
 * to a file, and is never printed. Only the Argon2id hash is output, encoded as
 * `b64:<base64>` because `$` characters in a raw hash are expanded when Next.js
 * loads `.env` files.
 *
 *   npm run super-admin:hash-password
 *
 * Put the printed line in your server-only environment (for example the Vercel
 * project settings or a local .env.local that is not committed).
 */
import readline from 'node:readline';
import { Writable } from 'node:stream';
import * as argon2 from 'argon2';

const MIN_LENGTH = 10;
const MAX_LENGTH = 128;

function policyIssue(password) {
  if (password.length < MIN_LENGTH) return `Password must be at least ${MIN_LENGTH} characters.`;
  if (password.length > MAX_LENGTH) return `Password must be at most ${MAX_LENGTH} characters.`;
  if (!/\p{L}/u.test(password)) return 'Password must contain at least one letter.';
  if (!/\p{N}/u.test(password)) return 'Password must contain at least one number.';
  return null;
}

function promptHidden(question) {
  let muted = false;
  const output = new Writable({
    write(chunk, encoding, callback) {
      if (!muted) process.stdout.write(chunk, encoding);
      callback();
    },
  });
  const rl = readline.createInterface({ input: process.stdin, output, terminal: true });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
    muted = true;
  });
}

async function main() {
  if (!process.stdin.isTTY) {
    console.error('This script must be run in an interactive terminal.');
    process.exitCode = 1;
    return;
  }

  const password = await promptHidden('New Super Admin password: ');
  const issue = policyIssue(password);
  if (issue) {
    console.error(issue);
    process.exitCode = 1;
    return;
  }

  const confirmation = await promptHidden('Confirm password: ');
  if (confirmation !== password) {
    console.error('Passwords do not match.');
    process.exitCode = 1;
    return;
  }

  const hash = await argon2.hash(password, { type: argon2.argon2id });
  const encoded = Buffer.from(hash, 'utf8').toString('base64');

  console.log('\nAdd this line to your server-only environment variables:\n');
  console.log(`SUPER_ADMIN_PASSWORD_HASH=b64:${encoded}`);
  console.log('\nAlso set SUPER_ADMIN_BOOTSTRAP_SECRET to a long random value, for example:');
  console.log(`  node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`);
  console.log('\nThe password itself was not stored or printed.');
}

main().catch((error) => {
  console.error('Failed to hash the password:', error instanceof Error ? error.name : 'UnknownError');
  process.exitCode = 1;
});
