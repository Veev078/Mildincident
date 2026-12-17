import sharp, { type OverlayOptions } from 'sharp';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { Composition, Frame, PhotoEvidence } from '../shared/domain.ts';
import type { AssetWrite } from './db.ts';
import { AppError } from './errors.ts';
import { IMAGE_PIXELS_MAX, nativeImageWork } from './image-budget.ts';
import { PHOTO_BYTES_MAX } from './providers/http.ts';

export { imageMetrics, imageWork } from './image-budget.ts';
export const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
export const PHOTO_UPLOAD_MAX = 6 * 1024 * 1024;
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
  const originalSize = meta.width && meta.height ? { width: meta.width, height: meta.height } : undefined;
  return { image, originalSize };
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
      const { image: decoder, originalSize } = await still(input, allowGif);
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
      return { evidence: { ...evidence, originalSize }, width: info.width, height: info.height, checksum: hash(data), perceptualHash: value.toString(16), bytes: data };
    } catch (error) { imageError(error); }
  });
}

export function visionImage(input: Buffer) {
  return nativeImageWork.run('vision', async () => {
    if (!input.length || input.length > PHOTO_BYTES_MAX) throw new AppError(413, 'upload_size', 'Choose an image up to 10 MB.');
    try {
      const { image } = await still(input, false);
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

const paper = '#f4efe5';
const ink = '#1d1b18';
const editorialFont = fileURLToPath(new URL('./fonts/InstrumentSerif-Regular.ttf', import.meta.url));
const labelFont = fileURLToPath(new URL('./fonts/IBMPlexMono-Regular.ttf', import.meta.url));

function croppedImage(bytes: Buffer, desired: { width: number; height: number }, focus: { x: number; y: number }) {
  const image = sharp(bytes, imageOptions);
  return image.metadata().then(({ width = 1, height = 1 }) => {
    const ratio = desired.width / desired.height;
    const boxWidth = Math.max(1, Math.min(width, Math.floor(height * ratio)));
    const boxHeight = Math.max(1, Math.min(height, Math.floor(width / ratio)));
    return image.extract({
      left: Math.round((width - boxWidth) * focus.x / 100),
      top: Math.round((height - boxHeight) * focus.y / 100),
      width: boxWidth, height: boxHeight,
    }).resize(desired.width, desired.height, { fit: 'fill' });
  });
}

const pangoEscape = (value: string) => value.replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
}[char]!));

async function textLayer(copy: string, width: number, height: number, size: number, color: string, alignment: Composition['alignment'], face: string) {
  const fontfile = face === 'Instrument Serif' ? editorialFont : labelFont;
  const { data, info } = await sharp({ text: {
    fontfile, text: '<span foreground="' + color + '">' + pangoEscape(copy) + '</span>',
    width, height, align: alignment === 'center' ? 'centre' : alignment, rgba: true, font: face + ' ' + size, wrap: 'word-char',
  }}).png().toBuffer({ resolveWithObject: true });
  return { input: data, width: info.width, height: info.height };
}

function canvas(width: number, height: number, background: string) {
  return sharp({ create: { width, height, channels: 3, background } });
}

export function nativeArtifact(photo: Pick<PhotoEvidence, 'medium' | 'relevance' | 'vision' | 'pageContextOnly'>, width: number, height: number) {
  return photo.medium === 'digital-artifact' && photo.relevance === 'exact' && photo.vision && !photo.pageContextOnly &&
    Math.min(width, height) >= 96 && !editorialResolution(width, height);
}

export function renderSlide(bytes: Buffer | null, frame: Frame,
  focus: { x: number; y: number; fit?: 'contain'; composition?: Composition }, native = false) {
  return nativeImageWork.run('preview', async () => {
    const desired = frames[frame];
    const { width, height } = desired;
    const composition = focus.composition;
    const contain = native || focus.fit === 'contain';
    if (!bytes && composition?.style !== 'text') throw new AppError(404, 'image_missing', 'The selected image is unavailable.');
    if (bytes && !composition && !contain) return (await croppedImage(bytes, desired, focus)).jpeg({ quality: 91 }).toBuffer();

    const foreground = composition?.contrast === 'ink' ? paper : ink;
    const background = composition?.contrast === 'ink' ? ink : paper;
    const style = composition?.style;
    const panelHeight = style === 'text' || !composition ? height
      : style === 'cover' && composition.position !== 'center' ? Math.round(height * 0.37)
      : Math.round(height * 0.29);
    const panelTop = !composition || style === 'text' ? 0 : composition.position === 'top' ? 0
      : composition.position === 'center' ? Math.round((height - panelHeight) / 2) : height - panelHeight;
    const split = style === 'cover' && composition?.position !== 'center';
    const photoHeight = split ? height - panelHeight : height;
    const photoTop = split && panelTop === 0 ? panelHeight : 0;
    const layers: OverlayOptions[] = [];
    if (bytes && style !== 'text' && contain) {
      const fullPhoto = !native && !composition;
      const tile = await sharp(bytes, imageOptions)
        .resize({ width: fullPhoto ? width : Math.floor(width * .82), height: fullPhoto ? photoHeight : Math.floor(photoHeight * .8), fit: 'inside', withoutEnlargement: true })
        .png().toBuffer({ resolveWithObject: true });
      let center = photoHeight / 2 + photoTop;
      if (style === 'overlay' || style === 'cover' && !split) {
        center = panelTop === 0 ? (height + panelHeight) / 2 : panelTop / 2;
      }
      const avoidPanel = style === 'overlay' || style === 'cover' && !split;
      const nativeTile = avoidPanel && tile.info.height > panelTop && panelTop > 0
        ? await sharp(tile.data).resize({ height: Math.floor(panelTop * .85), withoutEnlargement: true }).png().toBuffer({ resolveWithObject: true }) : tile;
      layers.push({ input: nativeTile.data, left: Math.round((width - nativeTile.info.width) / 2), top: Math.max(0, Math.round(center - nativeTile.info.height / 2)) });
    } else if (bytes && style !== 'text') {
      const image = await croppedImage(bytes, { width, height: photoHeight }, focus);
      layers.push({ input: await image.jpeg({ quality: 93 }).toBuffer(), left: 0, top: photoTop });
    }

    if (composition) {
      if (!split && style !== 'text') layers.push({
        input: await canvas(width, panelHeight, background).png().toBuffer(), left: 0, top: panelTop,
      });
      const pad = Math.round(width * .075);
      const maxTextWidth = width - pad * 2;
      const labelHeight = Math.round(panelHeight * .16);
      const textHeight = Math.floor(panelHeight * (composition.label ? .62 : .72));
      const size = { small: .37, medium: .51, large: .68 }[composition.size];
      const headline = await textLayer(composition.headline, maxTextWidth, Math.max(38, Math.min(textHeight, Math.round(panelHeight * size))),
        65, foreground, composition.alignment, 'Instrument Serif');
      const label = composition.label ? await textLayer(composition.label, maxTextWidth, Math.min(33, labelHeight), 22,
        foreground, composition.alignment, 'IBM Plex Mono') : null;
      const gap = label ? 10 : 0;
      const textBlock = headline.height + (label?.height || 0) + gap;
      const place = style === 'text' && composition.position !== 'center'
        ? composition.position === 'top' ? Math.round(height * .18) : Math.round(height * .82) - textBlock
        : panelTop + Math.floor((panelHeight - textBlock) / 2);
      const left = (textWidth: number) => composition.alignment === 'right' ? width - pad - textWidth
        : composition.alignment === 'center' ? Math.floor((width - textWidth) / 2) : pad;
      if (label) layers.push({ input: label.input, left: left(label.width), top: place });
      layers.push({ input: headline.input, left: left(headline.width), top: place + (label?.height || 0) + gap });
    }
    return canvas(width, height, background).composite(layers).jpeg({ quality: 91 }).toBuffer();
  });
}

export const editorialResolution = (width: number, height: number) => Math.min(width, height) >= 600;
