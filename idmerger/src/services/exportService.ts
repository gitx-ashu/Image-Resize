import JSZip from 'jszip';
import type { DocSettings, PageLayout } from '../types';
import { mmToPx } from '../utils/units';
import { canvasToBlob, context2d, createCanvas, releaseCanvas } from './imageService';
import { renderPage, type Assets } from './renderPage';
import { buildPdf } from './pdfService';
import { setJpegDpi, setPngDpi } from './dpiMetadata';

export type ExportFormat = 'pdf' | 'jpg' | 'png';
export interface ExportOptions { format: ExportFormat; dpi: number; jpegQuality: number; pageIndex: number | 'all'; name?: string }
export interface ExportResult { blob: Blob; filename: string }

const MAX_SIDE = 16000;
const MAX_AREA = 80_000_000;
const stamp = () => {
  const d = new Date(), p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
};
const nextFrame = () => new Promise<void>((r) => setTimeout(r, 0));

export async function exportDocument(
  allPages: PageLayout[], doc: DocSettings, assets: Assets, opts: ExportOptions,
  onProgress: (f: number) => void,
): Promise<ExportResult> {
  const indices = opts.pageIndex === 'all' ? allPages.map((_, i) => i) : [opts.pageIndex];
  const pages = indices.map((i) => allPages[i]).filter((p): p is PageLayout => !!p);
  const base = `${opts.name ?? 'id-card'}-${stamp()}`;
  onProgress(0.02);
  await nextFrame();

  if (opts.format === 'pdf') {
    const encode = async (side: string) => {
      const { image, card } = assets[side]!;
      const c = card.crop;
      // Keep at most the chosen DPI at the printed size; never upscale the source.
      const sw = c.w * image.width, sh = c.h * image.height;
      const k = Math.min(1, mmToPx(card.width, opts.dpi) / sw, mmToPx(card.height, opts.dpi) / sh);
      const canvas = createCanvas(sw * k, sh * k);
      context2d(canvas).drawImage(image.bitmap, c.x * image.width, c.y * image.height, sw, sh, 0, 0, canvas.width, canvas.height);
      const blob = await canvasToBlob(canvas, image.mime, opts.jpegQuality);
      releaseCanvas(canvas);
      await nextFrame();
      return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: image.mime };
    };
    const bytes = await buildPdf(pages, doc, encode, onProgress, opts.name === 'layout' ? 'Document layout' : undefined);
    return { blob: new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), filename: `${base}.pdf` };
  }

  const files: { name: string; blob: Blob }[] = [];
  for (const [n, page] of pages.entries()) {
    const w = Math.round(mmToPx(page.width, opts.dpi)), h = Math.round(mmToPx(page.height, opts.dpi));
    if (w > MAX_SIDE || h > MAX_SIDE || w * h > MAX_AREA) {
      throw new Error(`${w} × ${h} px is too large to render safely. Lower the DPI or the page size.`);
    }
    const canvas = createCanvas(w, h);
    renderPage(context2d(canvas), page, doc, assets, opts.dpi / 25.4);
    const type = opts.format === 'png' ? 'image/png' : 'image/jpeg';
    const raw = new Uint8Array(await (await canvasToBlob(canvas, type, opts.jpegQuality)).arrayBuffer());
    releaseCanvas(canvas);
    const bytes = opts.format === 'png' ? setPngDpi(raw, opts.dpi) : setJpegDpi(raw, opts.dpi);
    files.push({ name: `${base}-page-${indices[n]! + 1}.${opts.format}`, blob: new Blob([bytes], { type }) });
    onProgress(((n + 1) / pages.length) * 0.9);
    await nextFrame();
  }
  if (files.length === 1) { onProgress(1); return { blob: files[0]!.blob, filename: files[0]!.name }; }
  const zip = new JSZip();
  for (const f of files) zip.file(f.name, await f.blob.arrayBuffer());
  const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
  onProgress(1);
  return { blob, filename: `${base}-${opts.format}.zip` };
}

export function download({ blob, filename }: ExportResult) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
