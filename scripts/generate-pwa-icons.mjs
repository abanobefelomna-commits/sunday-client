import { mkdirSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';

// Regenerates the app icon set from square master artwork.
//
// Usage (from the repository root):
//   ICON_SOURCE=/path/to/icon-master.png \
//   ICON_MASKABLE_SOURCE=/path/to/icon-master-maskable.png \
//   node scripts/generate-pwa-icons.mjs
//
// The current Saint Habib Girgis masters were cropped from the original
// portrait at (165,78) 520x520 for the standard icon and at (130,60) 560x560
// for the maskable icon. If ICON_MASKABLE_SOURCE is omitted, ICON_SOURCE is
// used for the maskable icon as well.

const source = process.env.ICON_SOURCE;
const maskableSource = process.env.ICON_MASKABLE_SOURCE || source;

if (!source) {
  console.error('Set ICON_SOURCE to a square master image (512x512 or larger).');
  process.exit(1);
}

const OUT = 'public/icons';
mkdirSync(OUT, { recursive: true });

const render = async (input, size, alpha = false) => {
  let pipeline = sharp(input)
    .resize(size, size, { fit: 'cover', kernel: sharp.kernel.lanczos3 })
    .toColourspace('srgb');
  if (alpha) pipeline = pipeline.ensureAlpha();
  return pipeline.png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer();
};

const targets = [
  { name: 'favicon-32.png', size: 32, input: source },
  { name: 'icon-192.png', size: 192, input: source },
  { name: 'icon-512.png', size: 512, input: source },
  { name: 'apple-touch-icon.png', size: 180, input: source },
  { name: 'maskable-512.png', size: 512, input: maskableSource },
];

for (const target of targets) {
  writeFileSync(`${OUT}/${target.name}`, await render(target.input, target.size));
  console.log('wrote', target.name);
}

function buildIco(frames) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);

  const entries = [];
  let offset = 6 + frames.length * 16;
  for (const frame of frames) {
    const entry = Buffer.alloc(16);
    entry[0] = frame.size >= 256 ? 0 : frame.size;
    entry[1] = frame.size >= 256 ? 0 : frame.size;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(frame.data.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += frame.data.length;
    entries.push(entry);
  }

  return Buffer.concat([header, ...entries, ...frames.map((frame) => frame.data)]);
}

const icoSizes = [16, 32, 48, 64];
const icoFrames = [];
for (const size of icoSizes) {
  icoFrames.push({ size, data: await render(source, size, true) });
}
writeFileSync('app/favicon.ico', buildIco(icoFrames));
console.log('wrote app/favicon.ico', icoSizes.join('/'));
