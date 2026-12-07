import { PDFDocument, PDFName } from 'pdf-lib';
import { validateFile } from '../../services/fileValidation';
import { context2d, createCanvas, loadImage, releaseCanvas } from '../../services/imageService';
import { openPreview, type PdfPreview } from '../../services/pdfRenderer';
import type { Turn } from '../image-to-pdf/placement';
import type { Kind, PageInfo } from './plan';

export const MAX_PAGES = 500;
export const MAX_TOTAL_BYTES = 300 * 1024 * 1024;
export const THUMB_PX = 360;
const ptToMm = (pt: number) => (pt * 25.4) / 72;

export interface Source {
  id: string; file: File; kind: Kind; pages: PageInfo[]; notes: string[];
  thumb: (index: number) => Promise<ImageBitmap>;
  /** Runs a job on the PDF drawing engine, one at a time with the thumbnails. PDFs only. */
  draw?: <T>(job: (preview: PdfPreview) => Promise<T>) => Promise<T>;
  close: () => void;
}

// One preview renders at a time to keep memory and CPU use low.
let queue: Promise<unknown> = Promise.resolve();
const inTurn = <T>(job: () => Promise<T>): Promise<T> => {
  const next = queue.then(job, job);
  queue = next.catch(() => {});
  return next;
};

let lastId = 0;

export async function readSource(file: File): Promise<Source> {
  const kind = await validateFile(file);
  const id = `src${++lastId}`;
  let closed = false;
  const cache = new Map<number, Promise<ImageBitmap>>();
  const dropCache = () => {
    closed = true;
    for (const p of cache.values()) p.then((b) => b.close(), () => {});
    cache.clear();
  };

  if (kind !== 'pdf') {
    const full = await loadImage(file);
    try {
      const k = Math.min(1, 600 / Math.max(full.width, full.height));
      const c = createCanvas(full.width * k, full.height * k);
      context2d(c).drawImage(full.bitmap, 0, 0, c.width, c.height);
      const preview = Promise.resolve(await createImageBitmap(c));
      releaseCanvas(c);
      cache.set(0, preview);
      return { id, file, kind: 'image', notes: [], pages: [{ width: full.width, height: full.height, baseRotation: 0 }], thumb: () => preview, close: dropCache };
    } finally {
      full.bitmap.close();
    }
  }

  let pages: PageInfo[];
  const notes: string[] = [];
  try {
    const doc = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
    pages = doc.getPages().map((p) => {
      const box = p.getCropBox();
      const rotation = (((Math.round(p.getRotation().angle / 90) * 90) % 360) + 360) % 360;
      const width = ptToMm(Math.abs(box.width)), height = ptToMm(Math.abs(box.height));
      if (!(width > 0 && height > 0)) throw new Error('bad page size');
      return { width, height, baseRotation: rotation as Turn };
    });
    if (!pages.length) throw new Error('no pages');
    if (doc.catalog.has(PDFName.of('AcroForm'))) notes.push('Has form features: fields are flattened, and digital signatures will not remain valid.');
    if (doc.catalog.has(PDFName.of('Outlines'))) notes.push('Bookmarks are not carried over.');
  } catch (e) {
    throw new Error(e instanceof Error && /encrypted/i.test(e.message)
      ? `"${file.name}" is encrypted. Save an unprotected copy and add that instead.`
      : `"${file.name}" could not be read as a PDF. It may be corrupted.`);
  }

  // The preview engine is opened on first use.
  let preview: Promise<PdfPreview> | null = null;
  const engine = () => (preview ??= file.arrayBuffer().then((b) => openPreview(new Uint8Array(b))));
  return {
    id, file, kind: 'pdf', pages, notes,
    draw: (job) => inTurn(async () => {
      if (closed) throw new Error('The file was removed.');
      return job(await engine());
    }),
    thumb(index) {
      let p = cache.get(index);
      if (!p) {
        p = inTurn(async () => {
          if (closed) throw new Error('closed');
          return (await engine()).page(index, THUMB_PX);
        });
        cache.set(index, p);
        p.catch(() => cache.delete(index));
      }
      return p;
    },
    close() {
      dropCache();
      preview?.then((v) => v.close(), () => {});
    },
  };
}
