/** PDF.js is used only to draw previews. Output PDFs are built with pdf-lib from the original pages. */
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { createPdfWorker } from './pdfWorker';
import { pdfAsset } from './pdfAssets';
import { context2d, createCanvas, releaseCanvas } from './imageService';

export interface PdfPreview {
  page: (index: number, maxSide: number) => Promise<ImageBitmap>;
  /** Draws a page as it is meant to be seen, plus an extra turn. The caller releases the canvas. */
  render: (index: number, dpi: number, turn: number, check: (w: number, h: number) => void) => Promise<HTMLCanvasElement>;
  close: () => void;
}

/** Serves PDF.js its decoders from the app itself; nothing is requested from outside. */
class AppBinaryData {
  fetch({ filename }: { filename: string }) { return pdfAsset(filename); }
}

let started = false;

export async function openPreview(bytes: Uint8Array): Promise<PdfPreview> {
  if (!started) { pdfjs.GlobalWorkerOptions.workerPort = createPdfWorker(); started = true; }
  // No external fonts, character maps or decoders are fetched.
  const task = pdfjs.getDocument({ data: bytes, useSystemFonts: true, useWorkerFetch: false, enableXfa: false, BinaryDataFactory: AppBinaryData });
  const doc: PDFDocumentProxy = await task.promise;
  return {
    async page(index, maxSide) {
      const page = await doc.getPage(index + 1);
      const natural = page.getViewport({ scale: 1, rotation: 0 });
      // Unrotated, so page rotation is applied the same way as for images.
      const viewport = page.getViewport({ scale: maxSide / Math.max(natural.width, natural.height), rotation: 0 });
      const canvas = createCanvas(viewport.width, viewport.height);
      context2d(canvas);
      await page.render({ canvas, viewport }).promise;
      const bitmap = await createImageBitmap(canvas);
      releaseCanvas(canvas);
      page.cleanup();
      return bitmap;
    },
    async render(index, dpi, turn, check) {
      const page = await doc.getPage(index + 1);
      const viewport = page.getViewport({ scale: dpi / 72, rotation: (page.rotate + turn) % 360 });
      const w = Math.round(viewport.width), h = Math.round(viewport.height);
      check(w, h);
      const canvas = createCanvas(w, h);
      context2d(canvas);
      await page.render({ canvas, viewport }).promise;
      page.cleanup();
      return canvas;
    },
    close() { void task.destroy(); },
  };
}
