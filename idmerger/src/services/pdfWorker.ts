/**
 * Vite build: the PDF.js worker is emitted as a same-origin file.
 * The standalone build swaps this module for one that starts the worker from an inline blob.
 */
export const createPdfWorker = () =>
  new Worker(new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url), { type: 'module' });
