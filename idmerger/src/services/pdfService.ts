import { PDFDocument, degrees, rgb, type PDFImage } from 'pdf-lib';
import type { DocSettings, PageLayout, Placement } from '../types';
import { mmToPt } from '../utils/units';
import { CUT_GUIDE_GAP } from './renderPage';

export interface EncodedImage { bytes: Uint8Array; mime: 'image/jpeg' | 'image/png' }

export function hexToRgb(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return rgb((n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/**
 * pdf-lib rotates anticlockwise about a rectangle's lower-left corner, with y pointing up.
 * Returns that corner (points) for a w × h mm box rotated clockwise about the item's centre.
 */
export function pdfBox(item: Placement, pageHeight: number, w: number, h: number) {
  const a = (-item.rotation * Math.PI) / 180;
  const cx = item.cx, cy = pageHeight - item.cy;
  return {
    x: mmToPt(cx - (w / 2) * Math.cos(a) + (h / 2) * Math.sin(a)),
    y: mmToPt(cy - (w / 2) * Math.sin(a) - (h / 2) * Math.cos(a)),
    width: mmToPt(w), height: mmToPt(h), rotate: degrees(-item.rotation),
  };
}

export async function buildPdf(
  pages: PageLayout[], doc: DocSettings,
  encode: (key: string) => Promise<EncodedImage>,
  onProgress: (fraction: number) => void = () => {},
  title = 'ID card layout',
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  const cache = new Map<string, PDFImage>();
  const total = pages.reduce((n, p) => n + p.items.length, 0) + 1;
  let done = 0;
  for (const layout of pages) {
    const page = pdf.addPage([mmToPt(layout.width), mmToPt(layout.height)]);
    page.drawRectangle({ x: 0, y: 0, width: page.getWidth(), height: page.getHeight(), color: hexToRgb(doc.background) });
    for (const item of layout.items) {
      let img = cache.get(item.side);
      if (!img) {
        const e = await encode(item.side);
        img = e.mime === 'image/png' ? await pdf.embedPng(e.bytes) : await pdf.embedJpg(e.bytes);
        cache.set(item.side, img);
      }
      page.drawImage(img, pdfBox(item, layout.height, item.width, item.height));
      const bw = doc.borderWidth;
      if (bw > 0) {
        page.drawRectangle({ ...pdfBox(item, layout.height, item.width + bw, item.height + bw),
          borderColor: hexToRgb(doc.borderColor), borderWidth: mmToPt(bw) });
      }
      if (doc.cutGuides) {
        const o = 2 * (bw + CUT_GUIDE_GAP);
        page.drawRectangle({ ...pdfBox(item, layout.height, item.width + o, item.height + o),
          borderColor: rgb(0.5, 0.5, 0.5), borderWidth: mmToPt(0.2), borderDashArray: [mmToPt(2), mmToPt(1.5)] });
      }
      onProgress(++done / total);
    }
  }
  const bytes = await pdf.save();
  onProgress(1);
  return bytes;
}
