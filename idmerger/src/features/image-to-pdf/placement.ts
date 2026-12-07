/** Pure page geometry for Image to PDF: one image per page. */
import type { Crop, PageLayout, PageSizeId } from '../../types';
import { PAGE_SIZES, CUSTOM_MAX, CUSTOM_MIN } from '../id-card-merger/layout';
import { clamp } from '../../utils/units';

export type FitMode = 'fit' | 'fill' | 'stretch';
export type PdfOrientation = 'auto' | 'portrait' | 'landscape';
export type Turn = 0 | 90 | 180 | 270;

export interface PageOptions {
  pageSize: PageSizeId; orientation: PdfOrientation;
  customWidth: number; customHeight: number;
  margin: number; mode: FitMode;
}
export interface SourceInfo { id: string; width: number; height: number; rotation: Turn }

const turned = (r: Turn) => r === 90 || r === 270;

export function pageFor(o: PageOptions, img: SourceInfo) {
  // Custom sizes are used exactly as typed, so orientation does not apply to them.
  if (o.pageSize === 'custom') {
    return { width: clamp(o.customWidth, CUSTOM_MIN, CUSTOM_MAX), height: clamp(o.customHeight, CUSTOM_MIN, CUSTOM_MAX) };
  }
  const s = PAGE_SIZES[o.pageSize];
  const wide = turned(img.rotation) ? img.height > img.width : img.width > img.height;
  const landscape = o.orientation === 'landscape' || (o.orientation === 'auto' && wide);
  return landscape ? { width: s.h, height: s.w } : { width: s.w, height: s.h };
}

/** The margin actually used: it always leaves at least 10 mm of printable area. */
export const usableMargin = (margin: number, page: { width: number; height: number }) =>
  clamp(margin, 0, (Math.min(page.width, page.height) - 10) / 2);

/** Places one picture or PDF page inside a box (mm). `width`/`height` of the source are unrotated. */
export function placeInBox(img: SourceInfo, box: { cx: number; cy: number; w: number; h: number }, mode: FitMode) {
  // Size as seen, after rotation.
  const seenW = turned(img.rotation) ? img.height : img.width;
  const seenH = turned(img.rotation) ? img.width : img.height;
  let w = box.w, h = box.h, keepX = 1, keepY = 1;
  if (mode === 'fit') {
    const k = Math.min(box.w / seenW, box.h / seenH);
    w = seenW * k;
    h = seenH * k;
  } else if (mode === 'fill') {
    // Cover the area and trim the overflow equally from both sides.
    const k = Math.max(box.w / seenW, box.h / seenH);
    keepX = Math.min(1, box.w / (seenW * k));
    keepY = Math.min(1, box.h / (seenH * k));
  }
  const cw = turned(img.rotation) ? keepY : keepX, ch = turned(img.rotation) ? keepX : keepY;
  const crop: Crop = { x: (1 - cw) / 2, y: (1 - ch) / 2, w: cw, h: ch };
  return {
    crop,
    item: {
      side: img.id, cx: box.cx, cy: box.cy, rotation: img.rotation,
      width: turned(img.rotation) ? h : w, height: turned(img.rotation) ? w : h,
    },
  };
}

export function placeImage(o: PageOptions, img: SourceInfo): { layout: PageLayout; crop: Crop } {
  const page = pageFor(o, img);
  const m = usableMargin(o.margin, page);
  const { crop, item } = placeInBox(img, { cx: page.width / 2, cy: page.height / 2, w: page.width - 2 * m, h: page.height - 2 * m }, o.mode);
  return { crop, layout: { ...page, items: [item] } };
}

export type QualityId = 'max' | 'high' | 'standard' | 'small' | 'custom';
export const QUALITY: Record<Exclude<QualityId, 'custom'>, { label: string; dpi: number; jpeg: number }> = {
  max: { label: 'Maximum (all pixels)', dpi: Infinity, jpeg: 0.95 },
  high: { label: 'High (300 DPI)', dpi: 300, jpeg: 0.92 },
  standard: { label: 'Standard (150 DPI)', dpi: 150, jpeg: 0.82 },
  small: { label: 'Small file (100 DPI)', dpi: 100, jpeg: 0.65 },
};

/** Pixel size to embed: limited by the DPI at printed size, and never upscaled. */
export function embedSize(srcW: number, srcH: number, crop: Crop, widthMm: number, heightMm: number, dpi: number) {
  const sw = srcW * crop.w, sh = srcH * crop.h;
  // The larger need wins, so a stretched image keeps enough detail on both axes.
  const k = Math.min(1, Math.max((widthMm / 25.4) * dpi / sw, (heightMm / 25.4) * dpi / sh));
  return { w: Math.max(1, Math.round(sw * k)), h: Math.max(1, Math.round(sh * k)) };
}

export function safeFilename(name: string, fallback = 'images') {
  const clean = name.replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/^[.\s-]+|[.\s-]+$/g, '').slice(0, 80);
  return `${clean || fallback}.pdf`;
}
