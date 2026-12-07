import type { LoadedImage } from '../types';
import { FileError, MAX_PIXELS, headerSize, validateFile } from './fileValidation';

export async function loadImage(file: File): Promise<LoadedImage> {
  const kind = await validateFile(file);
  if (kind === 'pdf') throw new FileError(`"${file.name}" is a PDF. This tool accepts JPG and PNG images only.`);
  const size = headerSize(new Uint8Array(await file.arrayBuffer()), kind);
  if (size && size.w * size.h > MAX_PIXELS) {
    throw new FileError(`"${file.name}" is ${size.w} × ${size.h} px, over the 50 megapixel limit. Resize it first.`);
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new FileError(`"${file.name}" could not be decoded. It may be corrupted, or the browser may be low on memory.`);
  }
  return {
    name: file.name, size: file.size, bitmap, width: bitmap.width, height: bitmap.height,
    mime: kind === 'png' ? 'image/png' : 'image/jpeg',
  };
}

export function createCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

export function context2d(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('The browser could not allocate a canvas. Lower the resolution or close other tabs.');
  return ctx;
}

export function canvasToBlob(c: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => c.toBlob(
    (b) => (b ? resolve(b) : reject(new Error('Image encoding failed. Try a lower resolution.'))), type, quality));
}

/** Free a canvas's backing memory straight away. */
export const releaseCanvas = (c: HTMLCanvasElement) => { c.width = 0; c.height = 0; };
