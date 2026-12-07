import type { DocSettings, PageLayout } from '../types';
import { mmToPx } from '../utils/units';
import { canvasToBlob, context2d, createCanvas, releaseCanvas } from './imageService';
import { renderPage, type Assets } from './renderPage';

const PRINT_DPI = 300;
const MAX_AREA = 40_000_000;
let dispose = () => {};

/**
 * Prints the pages from a temporary print-only layer in this document. Nothing else on screen is printed.
 * The layer stays until the user next interacts, because some browsers return from print() before
 * the preview has finished reading it.
 */
export async function printDocument(
  pages: PageLayout[], doc: DocSettings, assets: Assets, onProgress: (f: number) => void,
) {
  dispose();
  const first = pages[0];
  if (!first) throw new Error('There is nothing to print.');
  const layer = document.createElement('div');
  layer.id = 'print-layer';
  const style = document.createElement('style');
  // The sheet is a hair shorter than the paper so rounding cannot spill onto a blank extra page.
  style.textContent = `
    @page { size: ${first.width}mm ${first.height}mm; margin: 0; }
    @media screen { #print-layer { display: none; } }
    @media print {
      html, body { margin: 0 !important; padding: 0 !important; background: none !important; }
      body > *:not(#print-layer) { display: none !important; }
      .print-sheet { width: ${first.width}mm; height: ${first.height - 0.5}mm; overflow: hidden; break-after: page;
        print-color-adjust: exact; -webkit-print-color-adjust: exact; }
      .print-sheet:last-child { break-after: auto; }
      .print-sheet img { display: block; width: ${first.width}mm; height: ${first.height}mm; max-width: none; }
    }`;
  const urls: string[] = [];
  const events = ['pointerdown', 'keydown'] as const;
  const cleanup = () => {
    events.forEach((e) => window.removeEventListener(e, cleanup, true));
    layer.remove();
    style.remove();
    urls.splice(0).forEach((u) => URL.revokeObjectURL(u));
    if (dispose === cleanup) dispose = () => {};
  };
  dispose = cleanup;
  try {
    for (const [n, page] of pages.entries()) {
      // Very large custom pages get a lower resolution rather than failing.
      const dpi = Math.min(PRINT_DPI, PRINT_DPI * Math.sqrt(MAX_AREA / (mmToPx(page.width, PRINT_DPI) * mmToPx(page.height, PRINT_DPI))));
      const canvas = createCanvas(mmToPx(page.width, dpi), mmToPx(page.height, dpi));
      renderPage(context2d(canvas), page, doc, assets, dpi / 25.4);
      const url = URL.createObjectURL(await canvasToBlob(canvas, 'image/jpeg', 0.95));
      releaseCanvas(canvas);
      urls.push(url);
      const img = new Image();
      img.src = url;
      img.alt = '';
      await img.decode();
      const sheet = document.createElement('div');
      sheet.className = 'print-sheet';
      sheet.appendChild(img);
      layer.appendChild(sheet);
      onProgress((n + 1) / pages.length);
    }
    document.head.appendChild(style);
    document.body.appendChild(layer);
    window.print();
    // Registered afterwards so the click or key that started printing does not trigger it.
    setTimeout(() => { if (dispose === cleanup) events.forEach((e) => window.addEventListener(e, cleanup, true)); }, 500);
  } catch (e) {
    cleanup();
    throw e;
  }
}
