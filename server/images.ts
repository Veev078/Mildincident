import sharp from 'sharp';
import { createHash } from 'node:crypto';
import type { Frame, PhotoEvidence } from '../shared/domain.ts';
import type { AssetWrite } from './db.ts';
import { AppError } from './errors.ts';
import { PHOTO_BYTES_MAX } from './providers/http.ts';

export const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const imageOptions = { limitInputPixels: 40_000_000, failOn: 'warning' as const };

export async function inspectImage(input: Buffer, evidence: PhotoEvidence): Promise<AssetWrite> {
  if (!input.length || input.length > PHOTO_BYTES_MAX) throw new AppError(413, 'upload_size', 'Use a JPEG, PNG or WebP up to 10 MB.');
  try {
    const decoder = sharp(input, imageOptions);
    const meta = await decoder.metadata();
    if (!['jpeg', 'png', 'webp'].includes(meta.format || '') || (meta.pages || 1) > 1) {
      throw new AppError(415, 'image_format', 'Use a still JPEG, PNG or WebP image.');
    }
    const { data, info } = await decoder.autoOrient().flatten({ background: '#ffffff' })
      .resize({ width: 2600, height: 2600, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 91 }).toBuffer({ resolveWithObject: true });
    const reduced = await sharp(data).resize(9, 8, { fit: 'fill' }).greyscale().raw().toBuffer();
    let value = 0n;
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) value = (value << 1n) | BigInt(reduced[y * 9 + x] > reduced[y * 9 + x + 1]);
    }
    return { evidence, width: info.width, height: info.height, checksum: hash(data), perceptualHash: value.toString(16), bytes: data };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(422, 'bad_image', 'The image could not be decoded. Try a full-resolution file from the original source.');
  }
}

export function nearDuplicate(a: string | null, b: string | null) {
  if (!a || !b) return false;
  let difference = BigInt('0x' + a) ^ BigInt('0x' + b);
  let count = 0;
  while (difference) {
    difference &= difference - 1n;
    if (++count > 5) return false;
  }
  return true;
}

export const frames: Record<Frame, { width: number; height: number }> = {
  portrait: { width: 1080, height: 1350 },
  square: { width: 1080, height: 1080 },
  landscape: { width: 1080, height: 566 },
};

export async function renderSlide(bytes: Buffer, frame: Frame, focus: { x: number; y: number }) {
  const desired = frames[frame];
  const image = sharp(bytes, imageOptions);
  const { width = 1, height = 1 } = await image.metadata();
  const ratio = desired.width / desired.height;
  const boxWidth = Math.max(1, Math.min(width, Math.floor(height * ratio)));
  const boxHeight = Math.max(1, Math.min(height, Math.floor(width / ratio)));
  return image.extract({
    left: Math.round((width - boxWidth) * focus.x / 100),
    top: Math.round((height - boxHeight) * focus.y / 100),
    width: boxWidth, height: boxHeight,
  }).resize(desired.width, desired.height, { fit: 'fill' }).jpeg({ quality: 91 }).toBuffer();
}

export const editorialResolution = (width: number, height: number) => Math.min(width, height) >= 600;
