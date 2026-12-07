/** Pure state and geometry for the layout editor. Only plain data lives in the undo history. */
import type { Crop, DocSettings, PageLayout } from '../../types';
import { bounds } from '../id-card-merger/layout';

export interface Item {
  id: string; assetId: string; name: string;
  /** Centre and size in millimetres; rotation in degrees clockwise. */
  cx: number; cy: number; width: number; height: number; rotation: number;
  crop: Crop; lockAspect: boolean;
}
export interface EditorPage { id: string; items: Item[] }
export interface EditorDoc { settings: DocSettings; pages: EditorPage[] }

export const SETTINGS: DocSettings = {
  layout: 'custom', pageSize: 'a4', orientation: 'portrait', customWidth: 210, customHeight: 297,
  margin: 10, spacing: 0, alignH: 'center', alignV: 'center', background: '#ffffff',
  borderWidth: 0, borderColor: '#333333', cutGuides: false,
};

let counter = 0;
export const newId = (prefix: string) => `${prefix}${++counter}`;
export const emptyDoc = (): EditorDoc => ({ settings: SETTINGS, pages: [{ id: newId('p'), items: [] }] });

// ---- History -------------------------------------------------------------
export const HISTORY_LIMIT = 60;
export interface History { past: EditorDoc[]; present: EditorDoc; future: EditorDoc[]; mergeKey: string | null }
export type Action =
  | { type: 'edit'; fn: (d: EditorDoc) => EditorDoc; key?: string }
  | { type: 'undo' } | { type: 'redo' } | { type: 'seal' } | { type: 'reset'; doc: EditorDoc };

export const initHistory = (doc: EditorDoc): History => ({ past: [], present: doc, future: [], mergeKey: null });

export function history(h: History, a: Action): History {
  if (a.type === 'reset') return initHistory(a.doc);
  if (a.type === 'seal') return h.mergeKey === null ? h : { ...h, mergeKey: null };
  if (a.type === 'undo') {
    const prev = h.past[h.past.length - 1];
    return prev ? { past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future], mergeKey: null } : h;
  }
  if (a.type === 'redo') {
    const next = h.future[0];
    return next ? { past: [...h.past, h.present], present: next, future: h.future.slice(1), mergeKey: null } : h;
  }
  const present = a.fn(h.present);
  if (present === h.present) return h;
  // Edits sharing a key (one drag, one slider run) become a single undo step.
  if (a.key && a.key === h.mergeKey) return { ...h, present, future: [] };
  return { past: [...h.past, h.present].slice(-HISTORY_LIMIT), present, future: [], mergeKey: a.key ?? null };
}

/** Every image any reachable state still refers to. */
export const referencedAssets = (h: History) => new Set(
  [...h.past, h.present, ...h.future].flatMap((d) => d.pages.flatMap((p) => p.items.map((i) => i.assetId))));

// ---- Editing helpers -----------------------------------------------------
/** Applies `fn` to the chosen items on one page; returns the same object if nothing changed. */
export function mapItems(d: EditorDoc, pageId: string, ids: ReadonlySet<string>, fn: (i: Item) => Item): EditorDoc {
  let changed = false;
  const pages = d.pages.map((p) => (p.id !== pageId ? p : {
    ...p, items: p.items.map((i) => {
      if (!ids.has(i.id)) return i;
      const next = fn(i);
      if (next !== i) changed = true;
      return next;
    }),
  }));
  return changed ? { ...d, pages } : d;
}

export const setPageItems = (d: EditorDoc, pageId: string, fn: (items: Item[]) => Item[]): EditorDoc =>
  ({ ...d, pages: d.pages.map((p) => (p.id === pageId ? { ...p, items: fn(p.items) } : p)) });

export const duplicates = (items: Item[], ids: ReadonlySet<string>, offset = 5): Item[] =>
  items.filter((i) => ids.has(i.id)).map((i) => ({ ...i, id: newId('i'), cx: i.cx + offset, cy: i.cy + offset }));

/** Moves one layer up (towards the front) or down. Later in the list means drawn on top. */
export function reorder(items: Item[], id: string, delta: number): Item[] {
  const from = items.findIndex((i) => i.id === id);
  const to = Math.min(items.length - 1, Math.max(0, from + delta));
  if (from < 0 || to === from) return items;
  const next = [...items];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

export const boxOf = (i: Item) => {
  const b = bounds(i.width, i.height, i.rotation);
  return { l: i.cx - b.w / 2, t: i.cy - b.h / 2, r: i.cx + b.w / 2, b: i.cy + b.h / 2 };
};

export type Align = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom';
export interface Rect { l: number; t: number; r: number; b: number }

/** Aligns each item's rotated bounding box to the target rectangle. */
export function alignItem(i: Item, how: Align, to: Rect): Item {
  const box = boxOf(i);
  const dx = how === 'left' ? to.l - box.l : how === 'right' ? to.r - box.r : how === 'centerX' ? (to.l + to.r) / 2 - i.cx : 0;
  const dy = how === 'top' ? to.t - box.t : how === 'bottom' ? to.b - box.b : how === 'centerY' ? (to.t + to.b) / 2 - i.cy : 0;
  return dx || dy ? { ...i, cx: i.cx + dx, cy: i.cy + dy } : i;
}

export const unionBox = (items: Item[]): Rect => items.map(boxOf).reduce((a, b) =>
  ({ l: Math.min(a.l, b.l), t: Math.min(a.t, b.t), r: Math.max(a.r, b.r), b: Math.max(a.b, b.b) }));

export const MIN_SIZE = 5;

/**
 * Resize by dragging handle (sx, sy ∈ -1|0|1) to the page point (px, py). The opposite
 * side stays fixed, including for rotated items. With the ratio locked, both sides scale together.
 */
export function resizeItem(i: Item, sx: number, sy: number, px: number, py: number): Item {
  const a = (i.rotation * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
  const toPage = (x: number, y: number) => ({ x: x * cos - y * sin, y: x * sin + y * cos });
  const o = toPage((-sx * i.width) / 2, (-sy * i.height) / 2);
  const ax = i.cx + o.x, ay = i.cy + o.y;
  // Pointer in the item's own axes, measured from the fixed anchor.
  const lx = (px - ax) * cos + (py - ay) * sin, ly = -(px - ax) * sin + (py - ay) * cos;
  let width = i.width, height = i.height;
  if (i.lockAspect) {
    const vx = sx * i.width, vy = sy * i.height;
    const k = Math.max((lx * vx + ly * vy) / (vx * vx + vy * vy), MIN_SIZE / Math.min(i.width, i.height));
    width *= k;
    height *= k;
  } else {
    if (sx) width = Math.max(MIN_SIZE, sx * lx);
    if (sy) height = Math.max(MIN_SIZE, sy * ly);
  }
  const c = toPage((sx * width) / 2, (sy * height) / 2);
  return { ...i, width, height, cx: ax + c.x, cy: ay + c.y };
}

/** Angle for the rotate handle, which sits above the item. */
export function angleTo(i: Item, px: number, py: number, snap: boolean): number {
  let deg = (Math.atan2(py - i.cy, px - i.cx) * 180) / Math.PI + 90;
  deg = snap ? Math.round(deg / 15) * 15 : Math.round(deg);
  return ((deg % 360) + 360) % 360;
}

export const toLayout = (page: EditorPage, size: { width: number; height: number }): PageLayout => ({
  ...size,
  items: page.items.map((i) => ({ side: i.id, cx: i.cx, cy: i.cy, width: i.width, height: i.height, rotation: i.rotation })),
});

/**
 * Size of a newly straightened area at the scale the picture currently has on the page.
 * itemW/H and crop describe the item now; shownPx is the size, in original-photo pixels, of what its
 * full picture covers (the whole photo, or the earlier corner outline); nextPx is the new outline.
 */
export function sizeOnPage(
  item: { width: number; height: number; crop: { w: number; h: number } },
  shownPx: { w: number; h: number }, nextPx: { w: number; h: number },
  min: number, max: number,
) {
  const width = (nextPx.w * item.width) / (item.crop.w * shownPx.w);
  const height = (nextPx.h * item.height) / (item.crop.h * shownPx.h);
  // Limits apply to both sides together so the shape is kept.
  const k = Math.min(max / Math.max(width, height), Math.max(1, min / Math.min(width, height)));
  return { width: width * k, height: height * k };
}

/** Largest size that shows the whole item on the page, centred. Shape and rotation are kept. */
export function fitToPage(i: Item, page: { width: number; height: number }): Item {
  const b = bounds(i.width, i.height, i.rotation);
  const k = Math.min(page.width / b.w, page.height / b.h);
  return { ...i, width: i.width * k, height: i.height * k, cx: page.width / 2, cy: page.height / 2 };
}
