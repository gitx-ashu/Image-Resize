import type { Crop, DocSettings } from '../../types';
import { canvasToBlob, context2d, createCanvas, loadImage, releaseCanvas } from '../../services/imageService';
import { buildPdf } from '../../services/pdfService';
import { embedSize, placeImage, type PageOptions, type SourceInfo } from './placement';

export interface Source extends SourceInfo { file: File }
export interface Quality { dpi: number; jpeg: number }
export class Cancelled extends Error {}

/** Decodes one photo, crops and downsamples it for its printed size, and re-encodes it. */
export async function encodeImage(file: File, crop: Crop, widthMm: number, heightMm: number, background: string, quality: Quality) {
  const image = await loadImage(file);
  try {
    const size = embedSize(image.width, image.height, crop, widthMm, heightMm, quality.dpi);
    const canvas = createCanvas(size.w, size.h);
    const ctx = context2d(canvas);
    // PNG stays lossless at the top two levels; smaller presets turn it into JPEG.
    const mime = image.mime === 'image/png' && quality.dpi >= 300 ? 'image/png' as const : 'image/jpeg' as const;
    if (mime === 'image/jpeg') { ctx.fillStyle = background; ctx.fillRect(0, 0, size.w, size.h); }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image.bitmap, crop.x * image.width, crop.y * image.height, crop.w * image.width, crop.h * image.height, 0, 0, size.w, size.h);
    const blob = await canvasToBlob(canvas, mime, quality.jpeg);
    releaseCanvas(canvas);
    await new Promise<void>((r) => setTimeout(r, 0));
    return { bytes: new Uint8Array(await blob.arrayBuffer()), mime };
  } finally {
    image.bitmap.close();
  }
}

/** Builds the PDF, decoding one full-size photo at a time. Re-encoding also drops photo metadata. */
export async function imagesToPdf(
  sources: Source[], options: PageOptions, background: string, quality: Quality,
  onProgress: (f: number) => void, isCancelled: () => boolean,
): Promise<Uint8Array> {
  const plan = sources.map((s) => ({ source: s, ...placeImage(options, s) }));
  const byId = new Map<string, { source: Source; crop: Crop; width: number; height: number }>(
    plan.map((p) => [p.source.id, { source: p.source, crop: p.crop, ...p.layout.items[0]! }]));
  const doc: DocSettings = {
    layout: 'custom', pageSize: 'custom', orientation: 'portrait', customWidth: 210, customHeight: 297,
    margin: 0, spacing: 0, alignH: 'center', alignV: 'center', background, borderWidth: 0, borderColor: '#000000', cutGuides: false,
  };
  const encode = async (id: string) => {
    if (isCancelled()) throw new Cancelled();
    const { source, crop, width, height } = byId.get(id)!;
    return encodeImage(source.file, crop, width, height, background, quality);
  };
  const bytes = await buildPdf(plan.map((p) => p.layout), doc, encode, onProgress, 'Images');
  if (isCancelled()) throw new Cancelled();
  return bytes;
}
