/** Builds the files offered for download: PDFs from original pages, and page images. */
import JSZip from 'jszip';
import { canvasToBlob, releaseCanvas } from '../../services/imageService';
import { setJpegDpi, setPngDpi } from '../../services/dpiMetadata';
import type { ExportResult } from '../../services/exportService';
import { buildMerged, type Loaded } from '../document-merger/buildMerged';
import { Cancelled } from '../image-to-pdf/convert';
import { plan, type MergeOptions, type PageRef } from '../document-merger/plan';
import type { Source } from '../document-merger/sources';
import { partLabel } from './split';

const KEEP: MergeOptions = {
  pageSize: 'a4', orientation: 'auto', customWidth: 210, customHeight: 297, margin: 0, mode: 'fit',
  pdfSizing: 'keep', imagesPerSheet: 1, spacing: 0,
};
const MAX_SIDE = 16000;
const MAX_AREA = 80_000_000;
const MAX_TOTAL_OUTPUT = 500 * 1024 * 1024;
const pause = () => new Promise<void>((r) => setTimeout(r, 0));

export interface Job { source: Source; onProgress: (f: number) => void; isCancelled: () => boolean }
export interface Output extends ExportResult { warnings: string[] }
interface Part { name: string; data: Uint8Array }

async function bundle(parts: Part[], zipName: string, type: string, warnings: string[]): Promise<Output> {
  if (parts.length === 1) return { blob: new Blob([new Uint8Array(parts[0]!.data)], { type }), filename: parts[0]!.name, warnings };
  const zip = new JSZip();
  for (const p of parts) zip.file(p.name, p.data);
  return { blob: await zip.generateAsync({ type: 'blob', compression: 'STORE' }), filename: `${zipName}.zip`, warnings };
}

const guard = (bytes: number) => {
  if (bytes > MAX_TOTAL_OUTPUT) throw new Error('The output passed 500 MB. Choose fewer pages or a lower DPI.');
};

/** One PDF per group of pages; several groups are zipped. names[i] has no extension. */
export async function buildPdfs(job: Job, groups: PageRef[][], names: string[], zipName: string): Promise<Output> {
  const { source } = job;
  const lookup = (r: PageRef) => ({ ...source.pages[r.index]!, kind: 'pdf' as const });
  const loaded = new Map<string, Loaded>(), warnings = new Set<string>(), parts: Part[] = [];
  let total = 0;
  for (const [n, group] of groups.entries()) {
    const result = await buildMerged(plan(group, lookup, KEEP), {
      kind: () => 'pdf', pdfBytes: () => source.file.arrayBuffer(), name: () => source.file.name,
      image: async () => { throw new Error('No images here.'); },
    }, '#ffffff', (f) => job.onProgress(((n + f) / groups.length) * 0.95), job.isCancelled, loaded, names[n]!);
    result.warnings.forEach((w) => warnings.add(w));
    guard(total += result.bytes.length);
    parts.push({ name: `${names[n]}.pdf`, data: result.bytes });
    await pause();
  }
  const out = await bundle(parts, zipName, 'application/pdf', [...warnings]);
  if (job.isCancelled()) throw new Cancelled();
  return out;
}

export interface ImageOptions { format: 'jpg' | 'png'; dpi: number; jpegQuality: number }

/** pages holds each page with its position (from 1) in the current arrangement. */
export async function buildImages(job: Job, pages: { ref: PageRef; position: number }[], count: number, o: ImageOptions, base: string): Promise<Output> {
  const parts: Part[] = [];
  const type = o.format === 'png' ? 'image/png' : 'image/jpeg';
  const check = () => { if (job.isCancelled()) throw new Cancelled(); };
  let total = 0;
  for (const [n, { ref, position }] of pages.entries()) {
    check();
    const canvas = await job.source.draw!((p) => p.render(ref.index, o.dpi, ref.turn, (w, h) => {
      if (w > MAX_SIDE || h > MAX_SIDE || w * h > MAX_AREA) {
        throw new Error(`Page ${position} would be ${w} × ${h} px, which is too large. Lower the DPI.`);
      }
    }));
    const raw = new Uint8Array(await (await canvasToBlob(canvas, type, o.jpegQuality)).arrayBuffer());
    releaseCanvas(canvas);
    const data = o.format === 'png' ? setPngDpi(raw, o.dpi) : setJpegDpi(raw, o.dpi);
    guard(total += data.length);
    parts.push({ name: `${base}-${partLabel([position], count)}.${o.format}`, data });
    job.onProgress(((n + 1) / pages.length) * 0.95);
    await pause();
  }
  const out = await bundle(parts, `${base}-${o.format}`, type, []);
  check();
  return out;
}
