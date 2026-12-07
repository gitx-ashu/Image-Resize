import type { LoadedImage } from '../types';
import { context2d, createCanvas, releaseCanvas } from './imageService';
import { DETECT_SIZE, detectCard } from './detectCard';

export function detectInImage(image: LoadedImage) {
  const k = Math.min(1, DETECT_SIZE / Math.max(image.width, image.height));
  const c = createCanvas(image.width * k, image.height * k);
  const ctx = context2d(c);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image.bitmap, 0, 0, c.width, c.height);
  const { data, width, height } = ctx.getImageData(0, 0, c.width, c.height);
  releaseCanvas(c);
  return detectCard(data, width, height);
}
