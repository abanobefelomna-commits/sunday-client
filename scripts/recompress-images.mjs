#!/usr/bin/env node
/**
 * Manual maintenance script to recompress existing base64 images stored in a
 * tenant PostgreSQL database.
 *
 * SAFETY:
 *   - Defaults to --dry-run (reads metadata and reports estimated savings only).
 *   - Pass --apply ONLY against a verified Neon backup/branch.
 *   - Never prints names, emails, phones, or image payloads.
 *
 * Usage:
 *   DATABASE_URL="postgres://..." node scripts/recompress-images.mjs
 *   DATABASE_URL="postgres://..." node scripts/recompress-images.mjs --apply
 *   DATABASE_URL="postgres://..." node scripts/recompress-images.mjs --apply --table=servants
 */

import { neon } from '@neondatabase/serverless';
import sharp from 'sharp';

const args = new Set(process.argv.slice(2));
const apply = args.has('--apply');
const dryRun = !apply || args.has('--dry-run');
const tableArg = process.argv.find((a) => a.startsWith('--table='))?.split('=')[1] ?? null;

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  console.error('Missing DATABASE_URL environment variable.');
  process.exit(1);
}

const TARGETS = [
  { table: 'servants', column: 'avatar', maxDim: 256, maxBytes: 150 * 1024 },
  { table: 'users', column: 'avatar', maxDim: 256, maxBytes: 150 * 1024 },
  { table: 'children', column: 'avatar', maxDim: 256, maxBytes: 150 * 1024 },
  { table: 'classes', column: 'image', maxDim: 1280, maxBytes: 500 * 1024 },
  { table: 'news', column: 'image', maxDim: 1280, maxBytes: 500 * 1024 },
].filter((t) => !tableArg || t.table === tableArg);

if (TARGETS.length === 0) {
  console.error(`Unknown table filter: ${tableArg}`);
  process.exit(1);
}

const DATA_URL_RE = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i;

async function recompressDataUrl(dataUrl, maxDim, maxBytes) {
  const match = DATA_URL_RE.exec(dataUrl.trim());
  if (!match) return null;
  const rawBuffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (rawBuffer.length <= maxBytes && match[1].toLowerCase() === 'image/webp') {
    return null;
  }

  let best = null;
  for (const quality of [80, 68, 55, 42]) {
    const candidate = await sharp(rawBuffer)
      .rotate()
      .resize(maxDim, maxDim, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality, effort: 4 })
      .toBuffer();
    if (!best || candidate.length < best.length) best = candidate;
    if (candidate.length <= maxBytes) break;
  }

  if (!best || best.length >= rawBuffer.length) return null;
  return {
    beforeBytes: rawBuffer.length,
    afterBytes: best.length,
    dataUrl: `data:image/webp;base64,${best.toString('base64')}`,
  };
}

function formatMB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function run() {
  const sql = neon(dbUrl);
  console.log(`Mode: ${dryRun ? 'DRY RUN (no database writes)' : 'APPLY (writing compressed images)'}`);

  let totalBefore = 0;
  let totalAfter = 0;
  let totalChanged = 0;

  for (const target of TARGETS) {
    const ids = await sql.query(
      `SELECT "id" FROM "${target.table}"
       WHERE "${target.column}" IS NOT NULL AND "${target.column}" LIKE 'data:image/%'
       ORDER BY "id" ASC`,
    );

    console.log(`\n[${target.table}.${target.column}] rows with data-URL images: ${ids.length}`);
    let tableBefore = 0;
    let tableAfter = 0;
    let tableChanged = 0;

    for (const row of ids) {
      const [record] = await sql.query(
        `SELECT "${target.column}" AS "val" FROM "${target.table}" WHERE "id" = $1 LIMIT 1`,
        [row.id],
      );
      if (!record?.val) continue;

      const res = await recompressDataUrl(record.val, target.maxDim, target.maxBytes).catch(() => null);
      if (!res) continue;

      tableBefore += res.beforeBytes;
      tableAfter += res.afterBytes;
      tableChanged += 1;

      if (!dryRun) {
        await sql.query(
          `UPDATE "${target.table}"
           SET "${target.column}" = $1, "updatedAt" = now()
           WHERE "id" = $2`,
          [res.dataUrl, row.id],
        );
      }
    }

    totalBefore += tableBefore;
    totalAfter += tableAfter;
    totalChanged += tableChanged;
    console.log(
      `  candidates: ${tableChanged} | before: ${formatMB(tableBefore)} | after: ${formatMB(tableAfter)} | saved: ${formatMB(tableBefore - tableAfter)}`,
    );
  }

  console.log(
    `\nTOTAL candidates: ${totalChanged} | before: ${formatMB(totalBefore)} | after: ${formatMB(totalAfter)} | saved: ${formatMB(totalBefore - totalAfter)}`,
  );
  if (dryRun) {
    console.log('No changes written. Re-run with --apply on a verified backup/branch to apply.');
  }
}

run().catch((err) => {
  console.error('Recompress failed:', err instanceof Error ? err.message : 'unknown error');
  process.exit(1);
});
