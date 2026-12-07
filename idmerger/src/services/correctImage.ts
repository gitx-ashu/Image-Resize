import type { LoadedImage, Quad } from '../types';
import { ID1 } from '../features/id-card-merger/layout';
import { context2d, createCanvas, releaseCanvas } from './imageService';
import { homography, quadSize, warpRows } from './perspective';

/** 'actual' keeps the size on the page (Layout Editor); its shape is estimated from the photo. */
export type OutputShape = 'id1' | 'actual' | 'photo';
const MAX_OUT = 2400;          // about 700 DPI across an ID card
const MAX_SOURCE_AREA = 16_000_000;
const pause = () => new Promise<void>((r) => setTimeout(r, 0));

/** Quad corners are fractions (0..1) of the source image. */
export async function correctPerspective(
  image: LoadedImage, quad: Quad, shape: OutputShape, onProgress: (f: number) => void,
): Promise<LoadedImage> {
  const inPixels = (k: number) => quad.map((p) => ({ x: p.x * image.width * k, y: p.y * image.height * k })) as Quad;
  const size = quadSize(inPixels(1));
  const long = Math.min(MAX_OUT, Math.max(size.w, size.h));
  const ratio = shape === 'id1' ? (size.w >= size.h ? ID1.w / ID1.h : ID1.h / ID1.w) : size.w / size.h;
  const dw = Math.max(1, Math.round(ratio >= 1 ? long : long * ratio));
  const dh = Math.max(1, Math.round(ratio >= 1 ? long / ratio : long));

  // Shrink the source when it has far more detail than the output can use; this also saves memory.
  const k = Math.min(1, (1.25 * long) / Math.max(size.w, size.h), Math.sqrt(MAX_SOURCE_AREA / (image.width * image.height)));
  const source = createCanvas(image.width * k, image.height * k);
  const sctx = context2d(source);
  sctx.imageSmoothingQuality = 'high';
  sctx.drawImage(image.bitmap, 0, 0, source.width, source.height);
  const src = sctx.getImageData(0, 0, source.width, source.height);
  releaseCanvas(source);

  const H = homography(dw, dh, quad.map((p) => ({ x: p.x * src.width, y: p.y * src.height })) as Quad);
  const out = createCanvas(dw, dh);
  const octx = context2d(out);
  const dst = octx.createImageData(dw, dh);
  // Work in strips so the page can repaint and show progress.
  for (let y = 0; y < dh; y += 100) {
    warpRows(src.data, src.width, src.height, dst.data, dw, H, y, Math.min(dh, y + 100));
    onProgress(Math.min(1, (y + 100) / dh));
    await pause();
  }
  octx.putImageData(dst, 0, 0);
  const bitmap = await createImageBitmap(out);
  releaseCanvas(out);
  return { name: image.name, size: image.size, mime: image.mime, width: dw, height: dh, bitmap };
}
