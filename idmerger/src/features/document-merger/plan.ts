/** Pure planning: turns the ordered page list into output sheets. Preview and export both use it. */
import type { Crop, PageLayout } from '../../types';
import { pageFor, placeImage, placeInBox, usableMargin, type PageOptions, type SourceInfo, type Turn } from '../image-to-pdf/placement';

export interface PageInfo {
  /** Unrotated visible size. PDF pages: millimetres. Images: pixels (only the ratio matters). */
  width: number; height: number;
  /** Rotation already stored in a PDF page. */
  baseRotation: Turn;
}
export interface PageRef { id: string; sourceId: string; index: number; turn: Turn }
export type Kind = 'pdf' | 'image';
export type Lookup = (ref: PageRef) => PageInfo & { kind: Kind };

export interface MergeOptions extends PageOptions {
  /** 'keep' copies PDF pages at their own size; 'paper' scales them onto the chosen paper. */
  pdfSizing: 'keep' | 'paper';
  imagesPerSheet: 1 | 2 | 4 | 6;
  spacing: number;
}

export interface SheetItem { ref: PageRef; crop: Crop; width: number; height: number }
export interface Sheet {
  /** 'copy' sheets are original PDF pages copied unchanged apart from rotation. */
  type: 'copy' | 'compose';
  layout: PageLayout;
  items: SheetItem[];
}

export const totalRotation = (base: Turn, turn: Turn) => ((base + turn) % 360) as Turn;
const sourceInfo = (ref: PageRef, info: PageInfo): SourceInfo =>
  ({ id: ref.id, width: info.width, height: info.height, rotation: totalRotation(info.baseRotation, ref.turn) });

/** Columns and rows for several images on one sheet. */
export function grid(n: 1 | 2 | 4 | 6, landscape: boolean): [number, number] {
  const [c, r] = n === 1 ? [1, 1] : n === 2 ? [1, 2] : n === 4 ? [2, 2] : [2, 3];
  return landscape ? [r, c] : [c, r];
}

const single = (type: Sheet['type'], ref: PageRef, layout: PageLayout, crop: Crop): Sheet => {
  const i = layout.items[0]!;
  return { type, layout, items: [{ ref, crop, width: i.width, height: i.height }] };
};

export function plan(pages: PageRef[], lookup: Lookup, o: MergeOptions): Sheet[] {
  const sheets: Sheet[] = [];
  let group: PageRef[] = [];

  const flush = () => {
    if (!group.length) return;
    // Auto orientation means portrait for shared sheets.
    const page = pageFor({ ...o, orientation: o.orientation === 'landscape' ? 'landscape' : 'portrait' }, sourceInfo(group[0]!, lookup(group[0]!)));
    const [cols, rows] = grid(o.imagesPerSheet, page.width > page.height);
    const m = usableMargin(o.margin, page);
    // Spacing is limited so every cell keeps some room.
    const gap = Math.max(0, Math.min(o.spacing, (page.width - 2 * m) / (2 * cols), (page.height - 2 * m) / (2 * rows)));
    const w = (page.width - 2 * m - (cols - 1) * gap) / cols, h = (page.height - 2 * m - (rows - 1) * gap) / rows;
    const placed = group.map((ref, n) => ({
      ref,
      ...placeInBox(sourceInfo(ref, lookup(ref)), {
        cx: m + (n % cols) * (w + gap) + w / 2, cy: m + Math.floor(n / cols) * (h + gap) + h / 2, w, h,
      }, o.mode),
    }));
    sheets.push({
      type: 'compose', layout: { ...page, items: placed.map((p) => p.item) },
      items: placed.map((p) => ({ ref: p.ref, crop: p.crop, width: p.item.width, height: p.item.height })),
    });
    group = [];
  };

  for (const ref of pages) {
    const info = lookup(ref), src = sourceInfo(ref, info);
    if (info.kind === 'image' && o.imagesPerSheet > 1) {
      group.push(ref);
      if (group.length === o.imagesPerSheet) flush();
      continue;
    }
    flush();
    if (info.kind === 'pdf' && o.pdfSizing === 'keep') {
      const side = src.rotation === 90 || src.rotation === 270;
      const width = side ? info.height : info.width, height = side ? info.width : info.height;
      sheets.push(single('copy', ref, {
        width, height,
        items: [{ side: ref.id, cx: width / 2, cy: height / 2, width: info.width, height: info.height, rotation: src.rotation }],
      }, { x: 0, y: 0, w: 1, h: 1 }));
    } else {
      // PDF pages are never trimmed or stretched: text must not be cut off or distorted.
      const { layout, crop } = placeImage(info.kind === 'pdf' ? { ...o, mode: 'fit' } : o, src);
      sheets.push(single('compose', ref, layout, crop));
    }
  }
  flush();
  return sheets;
}
