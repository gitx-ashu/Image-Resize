import type { CardSettings, DocSettings, PageLayout, Placement, Side } from '../../types';
import { clamp } from '../../utils/units';

/** Portrait dimensions in millimetres. */
export const PAGE_SIZES = {
  a4: { label: 'A4 (210 × 297 mm)', w: 210, h: 297 },
  a5: { label: 'A5 (148 × 210 mm)', w: 148, h: 210 },
  a3: { label: 'A3 (297 × 420 mm)', w: 297, h: 420 },
  letter: { label: 'Letter (8.5 × 11 in)', w: 215.9, h: 279.4 },
  legal: { label: 'Legal (8.5 × 14 in)', w: 215.9, h: 355.6 },
} as const;

/** ISO/IEC 7810 ID-1, the common bank-card / ID size. */
export const ID1 = { w: 85.6, h: 53.98 };

export const CUSTOM_MIN = 30;
export const CUSTOM_MAX = 1000;

export function pageDimensions(d: DocSettings): { width: number; height: number } {
  // Custom dimensions are used exactly as typed.
  if (d.pageSize === 'custom') {
    return { width: clamp(d.customWidth, CUSTOM_MIN, CUSTOM_MAX), height: clamp(d.customHeight, CUSTOM_MIN, CUSTOM_MAX) };
  }
  const s = PAGE_SIZES[d.pageSize];
  return d.orientation === 'portrait' ? { width: s.w, height: s.h } : { width: s.h, height: s.w };
}

/** Axis-aligned bounding box of a rotated card. */
export function bounds(w: number, h: number, deg: number) {
  const r = (deg * Math.PI) / 180;
  const c = Math.abs(Math.cos(r)), s = Math.abs(Math.sin(r));
  return { w: w * c + h * s, h: w * s + h * c };
}

const alignStart = (a: DocSettings['alignH'], margin: number, page: number, size: number) =>
  a === 'start' ? margin : a === 'end' ? page - margin - size : (page - size) / 2;

export type Cards = Partial<Record<Side, CardSettings>>;

export function computePages(doc: DocSettings, cards: Cards): PageLayout[] {
  const page = pageDimensions(doc);
  const present = (['front', 'back'] as const).flatMap((side) => {
    const c = cards[side];
    return c ? [{ side, c, b: bounds(c.width, c.height, c.rotation) }] : [];
  });
  const place = (side: Side, c: CardSettings, cx: number, cy: number): Placement =>
    ({ side, cx, cy, width: c.width, height: c.height, rotation: c.rotation });

  if (doc.layout === 'custom') {
    return [{ ...page, items: present.map((p) => place(p.side, p.c, p.c.cx, p.c.cy)) }];
  }
  if (doc.layout === 'separate') {
    const pages = present.map((p) => ({
      ...page,
      items: [place(p.side, p.c,
        alignStart(doc.alignH, doc.margin, page.width, p.b.w) + p.b.w / 2,
        alignStart(doc.alignV, doc.margin, page.height, p.b.h) + p.b.h / 2)],
    }));
    return pages.length ? pages : [{ ...page, items: [] }];
  }
  const row = doc.layout === 'horizontal';
  const gaps = Math.max(0, present.length - 1) * doc.spacing;
  const sum = present.reduce((t, p) => t + (row ? p.b.w : p.b.h), 0) + gaps;
  let cursor = row
    ? alignStart(doc.alignH, doc.margin, page.width, sum)
    : alignStart(doc.alignV, doc.margin, page.height, sum);
  const items = present.map((p) => {
    const cx = row ? cursor + p.b.w / 2 : alignStart(doc.alignH, doc.margin, page.width, p.b.w) + p.b.w / 2;
    const cy = row ? alignStart(doc.alignV, doc.margin, page.height, p.b.h) + p.b.h / 2 : cursor + p.b.h / 2;
    cursor += (row ? p.b.w : p.b.h) + doc.spacing;
    return place(p.side, p.c, cx, cy);
  });
  return [{ ...page, items }];
}

/** Sides that cross the margin box (custom layout: the page edge). Borders count. */
export function overflowing(doc: DocSettings, pages: PageLayout[]): Side[] {
  const m = doc.layout === 'custom' ? 0 : doc.margin;
  const eps = 0.01;
  return pages.flatMap((p) => p.items.filter((i) => {
    const b = bounds(i.width + 2 * doc.borderWidth, i.height + 2 * doc.borderWidth, i.rotation);
    return i.cx - b.w / 2 < m - eps || i.cy - b.h / 2 < m - eps ||
      i.cx + b.w / 2 > p.width - m + eps || i.cy + b.h / 2 > p.height - m + eps;
  }).map((i) => i.side as Side));
}

/** One uniform factor (never above 1) that makes an automatic layout fit inside the margins. */
export function fitScale(doc: DocSettings, cards: Cards): number {
  const scaled = (k: number): Cards => Object.fromEntries(
    Object.entries(cards).map(([s, c]) => [s, { ...c!, width: c!.width * k, height: c!.height * k }]));
  const fits = (k: number) => overflowing(doc, computePages(doc, scaled(k))).length === 0;
  if (fits(1)) return 1;
  let lo = 0, hi = 1;
  for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (fits(mid)) lo = mid; else hi = mid; }
  return lo;
}

/** Height that keeps the cropped source undistorted at a given width. */
export const aspectHeight = (width: number, imgW: number, imgH: number, c: CardSettings['crop']) =>
  (width * imgH * c.h) / (imgW * c.w);

export function defaultCard(imgW: number, imgH: number): CardSettings {
  const crop = { x: 0, y: 0, w: 1, h: 1 };
  // Fit inside the ID-1 box (turned for portrait images) without stretching.
  const box = imgW >= imgH ? ID1 : { w: ID1.h, h: ID1.w };
  const k = Math.min(box.w / imgW, box.h / imgH);
  return { width: imgW * k, height: imgH * k, lockAspect: true, rotation: 0, crop, cx: 105, cy: 148.5 };
}
