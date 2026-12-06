import sharp from 'sharp';
import { createHash } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { Frame, PhotoEvidence } from '../shared/domain.ts';
import type { AssetWrite } from './db.ts';
import { AppError } from './errors.ts';
import { nativeImageWork } from './image-budget.ts';
import { PHOTO_BYTES_MAX } from './providers/http.ts';

export { imageMetrics, imageWork } from './image-budget.ts';
export const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
export const PHOTO_UPLOAD_MAX = 6 * 1024 * 1024;
export const IMAGE_PIXELS_MAX = 16_000_000;
const imageOptions = { limitInputPixels: IMAGE_PIXELS_MAX, failOn: 'warning' as const, sequentialRead: true };
const maximumWorkingJpeg = 3 * 1024 * 1024;

// libvips caches and worker threads are process-wide, including work on legacy images.
sharp.cache(false);
sharp.concurrency(1);

const uploading = new Set<Request>();

export function releaseImageUpload(req: Request) { uploading.delete(req); }

export function imageUploadAdmission(req: Request, res: Response, next: NextFunction) {
  if (!req.is(['image/*', 'multipart/form-data'])) { next(); return; }
  if (uploading.size >= 2) {
    req.resume();
    next(new AppError(503, 'upload_busy', 'Two image uploads are already being processed. Try again shortly.'));
    return;
  }
  uploading.add(req);
  res.once('finish', () => releaseImageUpload(req));
  res.once('close', () => { if (!req.complete) releaseImageUpload(req); });
  next();
}

export function readImageUpload(req: Request) {
  const body = new ReadableStream({ start(controller) { controller.enqueue(req.body); controller.close(); } });
  return new Response(body, { headers: { 'Content-Type': req.get('content-type') || '' } }).formData();
}

async function still(input: Buffer, allowGif: boolean) {
  const image = sharp(input, imageOptions);
  const meta = await image.metadata();
  const formats = allowGif ? ['jpeg', 'png', 'webp', 'gif'] : ['jpeg', 'png', 'webp'];
  if (!formats.includes(meta.format || '') || (meta.pages || 1) > 1) {
    throw new AppError(415, 'image_format', 'Choose a still JPEG, PNG or WebP image.');
  }
  return image;
}

function imageError(error: unknown): never {
  if (error instanceof AppError) throw error;
  if (error instanceof Error && /pixel limit/i.test(error.message)) {
    throw new AppError(413, 'image_pixels', 'The file has more than 16 megapixels. Try a smaller file from the same original source.');
  }
  throw new AppError(422, 'bad_image', 'The image could not be decoded. Try another file from the original source.');
}

export function inspectImage(input: Buffer, evidence: PhotoEvidence, allowGif = false): Promise<AssetWrite> {
  if (!input.length || input.length > PHOTO_BYTES_MAX) throw new AppError(413, 'upload_size', 'Use a JPEG, PNG or WebP up to 10 MB.');
  return nativeImageWork.run('decode', async () => {
    try {
      const decoder = await still(input, allowGif);
      const { data, info } = await decoder.autoOrient().flatten({ background: '#ffffff' })
        .resize({ width: 2600, height: 2600, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 91 }).toBuffer({ resolveWithObject: true });
      if (data.length > maximumWorkingJpeg) {
        throw new AppError(413, 'image_working_size', 'This file needs a more compact original download. Try another image size from this source.');
      }
      const reduced = await sharp(data, imageOptions).resize(9, 8, { fit: 'fill' }).greyscale().raw().toBuffer();
      let value = 0n;
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) value = (value << 1n) | BigInt(reduced[y * 9 + x] > reduced[y * 9 + x + 1]);
      }
      return { evidence, width: info.width, height: info.height, checksum: hash(data), perceptualHash: value.toString(16), bytes: data };
    } catch (error) { imageError(error); }
  });
}

export function visionImage(input: Buffer) {
  return nativeImageWork.run('vision', async () => {
    if (!input.length || input.length > PHOTO_BYTES_MAX) throw new AppError(413, 'upload_size', 'Choose an image up to 10 MB.');
    try {
      const image = await still(input, false);
      return await image.autoOrient().flatten({ background: '#ffffff' })
        .resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 76 }).toBuffer();
    } catch (error) { imageError(error); }
  });
}

export function thumbnail(input: Buffer) {
  return nativeImageWork.run('thumbnail', async () => {
    try {
      return await sharp(input, imageOptions).resize({ width: 384, height: 384, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 74 }).toBuffer();
    } catch (error) {
      imageError(error);
    }
  });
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

export function renderSlide(bytes: Buffer, frame: Frame, focus: { x: number; y: number }) {
  return nativeImageWork.run('preview', async () => {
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
  });
}

export const editorialResolution = (width: number, height: number) => Math.min(width, height) >= 600;
