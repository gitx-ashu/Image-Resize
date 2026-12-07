import type { LoadedImage } from '../types';
import { context2d, createCanvas, releaseCanvas } from './imageService';
import { autoEnhance, enhance, type EnhanceParams } from './enhance';

export const MAX_ENHANCED = 3000;
export const PREVIEW_SIZE = 900;

export function readPixels(image: LoadedImage, maxSide: number): ImageData {
  const k = Math.min(1, maxSide / Math.max(image.width, image.height));
  const c = createCanvas(image.width * k, image.height * k);
  const ctx = context2d(c);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image.bitmap, 0, 0, c.width, c.height);
  const data = ctx.getImageData(0, 0, c.width, c.height);
  releaseCanvas(c);
  return data;
}

export const suggestEnhancement = (image: LoadedImage) => {
  const d = readPixels(image, PREVIEW_SIZE);
  return autoEnhance(d.data, d.width, d.height);
};

/** Returns a new image; the input is left untouched. */
export async function enhanceImage(image: LoadedImage, params: EnhanceParams): Promise<LoadedImage> {
  await new Promise<void>((r) => setTimeout(r, 30)); // let the "working" message paint
  const d = readPixels(image, MAX_ENHANCED);
  enhance(d.data, d.width, d.height, params);
  const c = createCanvas(d.width, d.height);
  context2d(c).putImageData(d, 0, 0);
  const bitmap = await createImageBitmap(c);
  releaseCanvas(c);
  return { ...image, width: d.width, height: d.height, bitmap };
}
