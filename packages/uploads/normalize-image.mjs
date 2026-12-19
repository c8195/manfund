// Isolated local decoder. The parent caps input, output and elapsed time.
import sharp from 'sharp';
import { readFileSync } from 'node:fs';

sharp.cache(false);
sharp.concurrency(1);
const bytes = readFileSync(0);
const input = sharp(bytes, { limitInputPixels: 12_000_000, failOn: 'warning' });
const meta = await input.metadata();
if (meta.format !== 'png' || (meta.pages ?? 1) !== 1) throw new Error('INVALID_IMAGE');
const derivative = await input.autoOrient().png().toBuffer();
const out = await sharp(derivative).metadata();
if (out.exif || out.xmp || out.iptc || out.orientation || out.format !== 'png') throw new Error('PRIVATE_METADATA');
process.stdout.write(derivative);
