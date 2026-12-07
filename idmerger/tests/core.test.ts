import { fitToPage } from '../src/features/layout-editor/model';
import { everyN, parseRanges, partLabel } from '../src/features/pdf-tools/split';
import { sizeOnPage } from '../src/features/layout-editor/model';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { computePages, defaultCard, fitScale, overflowing, pageDimensions, bounds } from '../src/features/id-card-merger/layout';
import { sniff, headerSize } from '../src/services/fileValidation';
import { pdfBox, buildPdf } from '../src/services/pdfService';
import { mmToPt } from '../src/utils/units';
import { enhance, autoEnhance, NEUTRAL, isNeutral, boxBlur } from '../src/services/enhance';
import { alignItem, boxOf, duplicates, emptyDoc, history, initHistory, mapItems, referencedAssets, reorder, resizeItem, angleTo, setPageItems, toLayout, type Item } from '../src/features/layout-editor/model';
import { embedSize, pageFor, placeImage, safeFilename, type PageOptions, type Turn } from '../src/features/image-to-pdf/placement';
import { grid, plan, type MergeOptions, type PageRef, type Lookup } from '../src/features/document-merger/plan';
import { buildMerged } from '../src/features/document-merger/buildMerged';
import { PDFName, PDFString, StandardFonts, degrees } from 'pdf-lib';
import { inflateSync } from 'node:zlib';
import { decideCut } from '../src/services/autoCut';
import { detectCard } from '../src/services/detectCard';
import { homography, project, isValidQuad, warpRows } from '../src/services/perspective';
import type { DocSettings, Quad } from '../src/types';

const doc: DocSettings = { layout: 'vertical', pageSize: 'a4', orientation: 'portrait', customWidth: 100, customHeight: 60,
  margin: 10, spacing: 10, alignH: 'center', alignV: 'center', background: '#ffffff', borderWidth: 0, borderColor: '#000000', cutGuides: false };
const cards = { front: defaultCard(856, 540), back: defaultCard(856, 540) };
const near = (a: number, b: number, e = 0.05) => assert.ok(Math.abs(a - b) < e, `${a} != ${b}`);

test('default card keeps the image ratio', () => {
  for (const [w, h] of [[856, 540], [540, 856], [1000, 1000], [3000, 500]] as const) {
    const c = defaultCard(w, h); near(c.width / c.height, w / h, 1e-9);
  }
});
test('vertical layout is centred with exact spacing', () => {
  const [a, b] = computePages(doc, cards)[0]!.items;
  near(a!.cx, 105); near(b!.cx, 105);
  near(b!.cy - b!.height / 2 - (a!.cy + a!.height / 2), 10);
  near((a!.cy + b!.cy) / 2, 148.5);
});
test('horizontal order, separate pages, custom positions', () => {
  const [a, b] = computePages({ ...doc, layout: 'horizontal' }, cards)[0]!.items;
  assert.equal(a!.side, 'front'); assert.ok(a!.cx < b!.cx);
  assert.deepEqual(computePages({ ...doc, layout: 'separate' }, cards).map((p) => p.items[0]!.side), ['front', 'back']);
  assert.equal(computePages({ ...doc, layout: 'custom' }, cards)[0]!.items[0]!.cx, 105);
});
test('page sizes', () => {
  assert.deepEqual(pageDimensions({ ...doc, orientation: 'landscape' }), { width: 297, height: 210 });
  assert.deepEqual(pageDimensions({ ...doc, pageSize: 'custom' }), { width: 100, height: 60 });
});
test('overflow detection and shrink to fit', () => {
  const d: DocSettings = { ...doc, layout: 'horizontal', pageSize: 'a5' };
  assert.equal(overflowing(d, computePages(d, cards)).length, 2);
  const k = fitScale(d, cards); near(2 * cards.front.width * k + d.spacing, 148 - 20, 0.1);
});
test('rotated PDF box stays centred on the item', () => {
  for (const rotation of [0, 37, 90, 180, 270]) {
    const box = pdfBox({ side: 'front', cx: 60, cy: 80, width: 40, height: 20, rotation }, 297, 40, 20);
    const a = (box.rotate.angle * Math.PI) / 180;
    near(box.x + (box.width / 2) * Math.cos(a) - (box.height / 2) * Math.sin(a), mmToPt(60), 1e-6);
    near(box.y + (box.width / 2) * Math.sin(a) + (box.height / 2) * Math.cos(a), mmToPt(217), 1e-6);
  }
  near(bounds(40, 20, 90).w, 20, 1e-9);
});
test('file signatures and header sizes', () => {
  assert.equal(sniff(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'jpeg');
  assert.equal(sniff(new TextEncoder().encode('%PDF-1.7')), 'pdf');
  assert.equal(sniff(new TextEncoder().encode('<script>')), null);
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0x02, 0x1c, 0x03, 0x58, 3, 0, 0, 0]);
  assert.deepEqual(headerSize(jpg, 'jpeg'), { w: 856, h: 540 });
});
test('PDF has the right page count and size', async () => {
  const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWMjWwAAAABJRU5ErkJggg==', 'base64'));
  const d: DocSettings = { ...doc, layout: 'separate', pageSize: 'letter', borderWidth: 1, cutGuides: true };
  const pdf = await PDFDocument.load(await buildPdf(computePages(d, cards), d, async () => ({ bytes: png, mime: 'image/png' })));
  assert.equal(pdf.getPageCount(), 2);
  near(pdf.getPage(0).getWidth(), 612); near(pdf.getPage(0).getHeight(), 792);
});

test('homography maps rectangle corners onto the quad', () => {
  const q: Quad = [{ x: 120, y: 80 }, { x: 900, y: 150 }, { x: 840, y: 640 }, { x: 60, y: 560 }];
  const H = homography(856, 540, q);
  [[0, 0], [856, 0], [856, 540], [0, 540]].forEach(([x, y], i) => {
    const p = project(H, x!, y!); near(p.x, q[i]!.x, 1e-6); near(p.y, q[i]!.y, 1e-6);
  });
});
test('quad validation rejects crossed, mirrored and collapsed corners', () => {
  const [a, b, c, d]: Quad = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
  assert.ok(isValidQuad([a, b, c, d]));
  assert.ok(!isValidQuad([a, c, b, d]));
  assert.ok(!isValidQuad([b, a, d, c]));
  assert.ok(!isValidQuad([a, a, c, d]));
});
test('identity warp leaves pixels unchanged', () => {
  const src = Uint8ClampedArray.from({ length: 4 * 3 * 4 }, (_, i) => (i * 37) % 256);
  const dst = new Uint8ClampedArray(src.length);
  warpRows(src, 4, 3, dst, 4, homography(4, 3, [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }, { x: 0, y: 3 }]), 0, 3);
  assert.deepEqual(dst, src);
});

test('detects a tilted rectangle and ignores a blank image', () => {
  const w = 500, h = 375;
  const truth = [[90, 80], [400, 110], [380, 305], [70, 275]] as const;
  const img = new Uint8ClampedArray(w * h * 4).fill(40);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const inside = truth.every(([ax, ay], i) => { const [bx, by] = truth[(i + 1) % 4]!; return (bx - ax) * (y - ay) - (by - ay) * (x - ax) >= 0; });
    if (inside) img.fill(220, (y * w + x) * 4, (y * w + x) * 4 + 3);
  }
  const found = detectCard(img, w, h);
  assert.ok(found);
  found.quad.forEach((p, i) => { near(p.x * w, truth[i]![0], 3); near(p.y * h, truth[i]![1], 3); });
  assert.equal(detectCard(new Uint8ClampedArray(w * h * 4).fill(128), w, h), null);
});

const flatImage = (w: number, h: number, f: (x: number, y: number) => number) => {
  const d = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.fill(f(x, y), (y * w + x) * 4, (y * w + x) * 4 + 3);
  return d;
};
test('neutral settings change nothing', () => {
  const d = Uint8ClampedArray.from({ length: 40 * 30 * 4 }, (_, i) => (i * 53) % 256), copy = d.slice();
  enhance(d, 40, 30, NEUTRAL); assert.deepEqual(d, copy); assert.ok(isNeutral(NEUTRAL));
});
test('each slider moves pixels the expected way', () => {
  const edge = () => flatImage(100, 60, (x) => (x < 50 ? 100 : 160));
  const run = (p: Partial<typeof NEUTRAL>) => { const d = edge(); enhance(d, 100, 60, { ...NEUTRAL, ...p }); return (x: number) => d[(30 * 100 + x) * 4]!; };
  assert.ok(run({ brightness: 40 })(10) > 100);
  const c = run({ contrast: 50 }); assert.ok(c(10) < 100 && c(90) > 160);
  const s = run({ sharpen: 80 }); assert.ok(s(49) < 100 && s(50) > 160);
  const b = run({ blur: 100 }); assert.ok(b(49) > 100 && b(50) < 160);
  assert.ok(run({ text: 80 })(49) < 100);
});
test('even lighting and glare reduction', () => {
  const shaded = flatImage(160, 100, (x) => 110 + x * 0.7);
  enhance(shaded, 160, 100, { ...NEUTRAL, lighting: 100 });
  assert.ok(shaded[(50 * 160 + 150) * 4]! - shaded[(50 * 160 + 10) * 4]! < 50);
  const spot = flatImage(160, 100, (x, y) => (Math.hypot(x - 80, y - 50) < 6 ? 255 : 130));
  enhance(spot, 160, 100, { ...NEUTRAL, glare: 100 });
  assert.ok(spot[(50 * 160 + 80) * 4]! < 200); assert.equal(spot[0], 130);
});
test('box blur keeps a constant plane, and auto reacts to a dim flat photo', () => {
  assert.ok(boxBlur(new Float32Array(200).fill(7), 20, 10, 3).every((v) => Math.abs(v - 7) < 1e-4));
  const { params } = autoEnhance(flatImage(200, 120, (x, y) => ((x >> 3) + (y >> 3)) % 2 ? 40 : 80), 200, 120);
  assert.ok(params.levels > 0 && params.brightness > 0);
});

test('auto cut only acts on a confident, card-shaped outline with background around it', () => {
  const box = (x: number, y: number, w: number, h: number): Quad => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
  const run = (quad: Quad, confidence = 0.95, w = 1600, h = 1200) => decideCut({ quad, confidence }, w, h);
  assert.deepEqual(run(box(0.2, 0.25, 0.6, 0.5)), { cut: true });
  assert.deepEqual(run(box(0.02, 0.02, 0.96, 0.96)), { cut: false, reason: 'already-cropped' });
  assert.deepEqual(run(box(0.2, 0.25, 0.6, 0.5), 0.95, 856, 540), { cut: false, reason: 'already-cropped' });
  assert.equal(run(box(0.05, 0.27, 0.25, 0.51)).cut, false); // photo box
  assert.equal(run(box(0.2, 0.25, 0.6, 0.5), 0.7).cut, false);
  assert.deepEqual(decideCut(null, 1600, 1200), { cut: false, reason: 'not-found' });
});

const item = (over: Partial<Item> = {}): Item => ({ id: 'x', assetId: 'a', name: 'n', cx: 100, cy: 100, width: 80, height: 40, rotation: 0, lockAspect: true, crop: { x: 0, y: 0, w: 1, h: 1 }, ...over });
const corner = (i: Item, sx: number, sy: number) => {
  const a = (i.rotation * Math.PI) / 180, x = (sx * i.width) / 2, y = (sy * i.height) / 2;
  return { x: i.cx + x * Math.cos(a) - y * Math.sin(a), y: i.cy + x * Math.sin(a) + y * Math.cos(a) };
};
test('resizing keeps the opposite corner fixed at any rotation', () => {
  for (const rotation of [0, 30, 90, 215]) for (const lockAspect of [true, false]) {
    const i = item({ rotation, lockAspect }), fixed = corner(i, -1, -1), grab = corner(i, 1, 1);
    const r = resizeItem(i, 1, 1, grab.x + 13, grab.y + 7), after = corner(r, -1, -1);
    near(after.x, fixed.x, 1e-6); near(after.y, fixed.y, 1e-6);
    if (lockAspect) near(r.width / r.height, 2, 1e-9);
    else { const g = corner(r, 1, 1); near(g.x, grab.x + 13, 1e-6); near(g.y, grab.y + 7, 1e-6); }
  }
  const tiny = resizeItem(item(), 1, 1, -500, -500); near(tiny.height, 5, 1e-9); near(tiny.width, 10, 1e-9);
  const side = resizeItem(item({ lockAspect: false }), 1, 0, 200, 999); near(side.width, 140, 1e-9); near(side.height, 40, 1e-9);
});
test('align uses the rotated bounding box; rotate handle angles', () => {
  const to = { l: 10, t: 10, r: 200, b: 287 };
  near(boxOf(alignItem(item({ rotation: 90 }), 'left', to)).l, 10, 1e-9);
  near(boxOf(alignItem(item({ rotation: 33 }), 'bottom', to)).b, 287, 1e-9);
  assert.equal(angleTo(item(), 100, 50, false), 0); assert.equal(angleTo(item(), 150, 100, false), 90);
  assert.equal(angleTo(item(), 150, 96, true), 90);
});
test('undo, redo, merged gestures and asset retention', () => {
  const start = emptyDoc(), pid = start.pages[0]!.id;
  let h = history(initHistory(start), { type: 'edit', fn: (d) => setPageItems(d, pid, () => [item()]) });
  for (const cx of [110, 120, 130]) h = history(h, { type: 'edit', key: 'drag1', fn: (d) => mapItems(d, pid, new Set(['x']), (i) => ({ ...i, cx })) });
  assert.equal(h.past.length, 2);
  h = history(h, { type: 'undo' }); assert.equal(h.present.pages[0]!.items[0]!.cx, 100);
  h = history(h, { type: 'redo' }); assert.equal(h.present.pages[0]!.items[0]!.cx, 130);
  h = history(h, { type: 'edit', fn: (d) => setPageItems(d, pid, () => []) });
  assert.ok(referencedAssets(h).has('a'), 'deleted image must survive for undo');
  assert.equal(history(h, { type: 'edit', fn: (d) => d }), h);
  assert.equal(referencedAssets(history(h, { type: 'reset', doc: emptyDoc() })).size, 0);
});
test('duplicate, layer order and export mapping', () => {
  const [copy] = duplicates([item()], new Set(['x'])); assert.notEqual(copy!.id, 'x'); assert.equal(copy!.cx, 105);
  assert.deepEqual(reorder([item(), copy!], 'x', 1).map((i) => i.id), [copy!.id, 'x']);
  assert.equal(toLayout({ id: 'p', items: [item()] }, { width: 210, height: 297 }).items[0]!.side, 'x');
});

const po: PageOptions = { pageSize: 'a4', orientation: 'auto', customWidth: 100, customHeight: 150, margin: 10, mode: 'fit' };
const src = (width: number, height: number, rotation: Turn = 0) => ({ id: 's', width, height, rotation });
test('image to PDF: auto orientation follows the picture after rotation', () => {
  assert.equal(pageFor(po, src(4000, 3000)).width, 297);
  assert.equal(pageFor(po, src(4000, 3000, 90)).width, 210);
  assert.equal(pageFor({ ...po, orientation: 'portrait' }, src(4000, 3000)).width, 210);
  assert.deepEqual(pageFor({ ...po, pageSize: 'custom' }, src(4000, 3000)), { width: 100, height: 150 });
});
test('image to PDF: fit, fill and stretch stay inside the margins without hidden distortion', () => {
  for (const rotation of [0, 90, 180, 270] as const) for (const mode of ['fit', 'fill', 'stretch'] as const) {
    const s = src(4000, 2000, rotation), { layout, crop } = placeImage({ ...po, mode, orientation: 'portrait' }, s);
    const i = layout.items[0]!, b = bounds(i.width, i.height, i.rotation);
    assert.ok(b.w <= 190.001 && b.h <= 277.001);
    near(i.cx, 105); near(i.cy, 148.5);
    if (mode !== 'stretch') near(i.width / i.height, (s.width * crop.w) / (s.height * crop.h), 1e-6);
    if (mode !== 'fit') { near(b.w, 190); near(b.h, 277); }
    if (mode === 'fill') near(crop.x * 2 + crop.w, 1, 1e-9); else near(crop.w * crop.h, 1, 1e-9);
  }
  const huge = placeImage({ ...po, pageSize: 'custom', customWidth: 40, customHeight: 40, margin: 100 }, src(100, 100));
  near(huge.layout.items[0]!.width, 10);
});
test('image to PDF: embed size and file names', () => {
  const full = { x: 0, y: 0, w: 1, h: 1 };
  assert.deepEqual(embedSize(6000, 4000, full, 254, 169.333333, 100), { w: 1000, h: 667 });
  assert.deepEqual(embedSize(300, 200, full, 254, 169.3, 300), { w: 300, h: 200 });
  assert.deepEqual(embedSize(6000, 4000, full, 254, 169, Infinity), { w: 6000, h: 4000 });
  assert.equal(safeFilename('my/scan: 1.PDF'), 'my-scan- 1.pdf');
  assert.equal(safeFilename('../..'), 'images.pdf');
});

const mo: MergeOptions = { ...po, pdfSizing: 'keep', imagesPerSheet: 1, spacing: 5 };
const ref = (id: string, sourceId: string, index = 0, turn: Turn = 0): PageRef => ({ id, sourceId, index, turn });
const look: Lookup = (r) => (r.sourceId.startsWith('img') ? { kind: 'image', width: 1600, height: 1000, baseRotation: 0 } : { kind: 'pdf', width: 100, height: 150, baseRotation: 0 });

test('merge plan: original sizes, rotation, and shared image pages keep order', () => {
  const pages = [ref('a', 'pdf'), ref('b', 'pdf', 1, 90), ref('c', 'img1'), ref('d', 'img2'), ref('e', 'img3'), ref('f', 'pdf', 2), ref('g', 'img4')];
  const one = plan(pages, look, mo);
  assert.deepEqual(one.slice(0, 2).map((s) => [s.type, s.layout.width, s.layout.height]), [['copy', 100, 150], ['copy', 150, 100]]);
  assert.equal(one.length, 7);
  const two = plan(pages, look, { ...mo, imagesPerSheet: 2 });
  assert.deepEqual(two.map((s) => s.items.map((i) => i.ref.id).join('')), ['a', 'b', 'cd', 'e', 'f', 'g']);
  assert.deepEqual(grid(6, false), [2, 3]); assert.deepEqual(grid(6, true), [3, 2]);
  for (const n of [2, 4, 6] as const) for (const s of plan(Array.from({ length: n }, (_, i) => ref(`i${i}`, `img${i}`)), look, { ...mo, imagesPerSheet: n })) {
    const boxes = s.layout.items.map((i) => { const b = bounds(i.width, i.height, i.rotation); return [i.cx - b.w / 2, i.cy - b.h / 2, i.cx + b.w / 2, i.cy + b.h / 2] as const; });
    boxes.forEach((a, i) => {
      assert.ok(a[0] >= 9.99 && a[1] >= 9.99 && a[2] <= s.layout.width - 9.99 && a[3] <= s.layout.height - 9.99);
      boxes.slice(i + 1).forEach((c) => assert.ok(a[2] <= c[0] + 0.01 || c[2] <= a[0] + 0.01 || a[3] <= c[1] + 0.01 || c[3] <= a[1] + 0.01, 'cells overlap'));
    });
  }
  const scaled = plan([ref('a', 'pdf')], look, { ...mo, pdfSizing: 'paper', mode: 'fill' })[0]!;
  assert.equal(scaled.type, 'compose'); near(scaled.items[0]!.crop.w * scaled.items[0]!.crop.h, 1, 1e-9);
});

/** All text hidden anywhere in the file, including inside compressed streams. */
const allText = (bytes: Uint8Array) => {
  const buf = Buffer.from(bytes); let text = buf.toString('latin1');
  for (let at = buf.indexOf('stream'); at >= 0; at = buf.indexOf('stream', at + 6)) {
    const start = at + 6 + (buf[at + 6] === 13 ? 2 : 1), end = buf.indexOf('endstream', start);
    try { text += inflateSync(buf.subarray(start, end)).toString('latin1'); } catch { /* not compressed */ }
  }
  return text;
};
const hex = (t: string) => Buffer.from(t).toString('hex').toUpperCase();

async function linkedPdf() {
  const d = await PDFDocument.create(), font = await d.embedFont(StandardFonts.Helvetica);
  const [one, two] = [d.addPage([300, 400]), d.addPage([500, 200])];
  one.drawText('KEPTPAGE', { x: 20, y: 300, font });
  two.drawText('DELETEDSECRET', { x: 20, y: 100, font });
  two.setRotation(degrees(90));
  const link = (extra: Record<string, unknown>) => d.context.register(d.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 50, 50], ...extra }));
  one.node.set(PDFName.of('Annots'), d.context.obj([
    link({ Dest: [two.ref, 'Fit'] }),
    link({ A: { S: 'GoTo', D: [two.ref, 'Fit'] } }),
    link({ A: { S: 'URI', URI: PDFString.of('https://example.com/ok') } }),
    d.context.register(d.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [60, 60, 80, 80], Contents: PDFString.of('COMMENTNOTE') })),
  ]));
  return d.save();
}
const mergeSources = (bytes: Uint8Array) => ({ kind: () => 'pdf' as const, pdfBytes: async () => bytes, name: () => 'in.pdf', image: async () => { throw new Error('none'); } });
const realLook = (bytes: Uint8Array): Lookup => () => ({ kind: 'pdf', width: 105.8, height: 141.1, baseRotation: 0 });

test('merge: a deleted page is not carried along through links; web links stay', async () => {
  const input = await linkedPdf();
  assert.ok(allText(input).includes(hex('DELETEDSECRET')), 'detector must see the text in the input');
  for (const pdfSizing of ['keep', 'paper'] as const) {
    const sheets = plan([ref('k', 'pdf', 0)], realLook(input), { ...mo, pdfSizing });
    const { bytes } = await buildMerged(sheets, mergeSources(input), '#ffffff');
    const text = allText(bytes);
    assert.ok(text.includes(hex('KEPTPAGE')));
    assert.ok(!text.includes(hex('DELETEDSECRET')), `deleted page leaked (${pdfSizing})`);
    assert.equal(text.includes('example.com/ok'), pdfSizing === 'keep');
    assert.equal(text.includes('COMMENTNOTE'), pdfSizing === 'keep', `hidden comment (${pdfSizing})`);
  }
});

test('merge: sizes, order and rotation are preserved', async () => {
  const input = await linkedPdf();
  const info: Lookup = (r) => ({ kind: 'pdf', width: r.index ? 176.4 : 105.8, height: r.index ? 70.6 : 141.1, baseRotation: r.index ? 90 : 0 });
  const { bytes } = await buildMerged(plan([ref('b', 'pdf', 1, 90), ref('a', 'pdf', 0)], info, mo), mergeSources(input), '#ffffff');
  const out = await PDFDocument.load(bytes);
  assert.deepEqual(out.getPages().map((p) => [p.getWidth(), p.getHeight(), p.getRotation().angle]), [[500, 200, 180], [300, 400, 0]]);
});

test('layout: actual size keeps the on-page scale after straightening', () => {
  // A 1000 x 800 px photo shown 100 x 80 mm: half of each side stays half the size.
  const whole = { width: 100, height: 80, crop: { w: 1, h: 1 } };
  assert.deepEqual(sizeOnPage(whole, { w: 1000, h: 800 }, { w: 500, h: 400 }, 5, 1000), { width: 50, height: 40 });
  // A cropped item keeps the same scale.
  assert.deepEqual(sizeOnPage({ width: 50, height: 80, crop: { w: 0.5, h: 1 } }, { w: 1000, h: 800 }, { w: 500, h: 400 }, 5, 1000), { width: 50, height: 40 });
  const tiny = sizeOnPage(whole, { w: 1000, h: 800 }, { w: 10, h: 40 }, 5, 1000);
  assert.deepEqual(tiny, { width: 5, height: 20 });
});

test('split: ranges, chunks and file labels', () => {
  assert.deepEqual(parseRanges('1-3, 5, 8-', 9), [[1, 2, 3], [5], [8, 9]]);
  for (const bad of ['', '0', '10', '3-2', 'a', '1-2-3', '2-99', '-4']) assert.throws(() => parseRanges(bad, 9), bad);
  assert.deepEqual(everyN(5, 2), [[1, 2], [3, 4], [5]]);
  assert.throws(() => everyN(5, 0));
  assert.equal(partLabel([3], 12), 'p03');
  assert.equal(partLabel([1, 2, 3], 5), 'p1-3');
});

test('layout: fit to page keeps shape, stays inside and centres, also when rotated', () => {
  const item = { id: 'a', assetId: 'a', name: 'a', cx: 5, cy: 5, width: 40, height: 20, rotation: 0, crop: { x: 0, y: 0, w: 1, h: 1 }, lockAspect: true };
  const flat = fitToPage(item, { width: 210, height: 297 });
  assert.deepEqual([flat.width, flat.height, flat.cx, flat.cy], [210, 105, 105, 148.5]);
  const turned = fitToPage({ ...item, rotation: 90 }, { width: 210, height: 297 });
  assert.ok(Math.abs(turned.width - 297) < 1e-6 && Math.abs(turned.height - 148.5) < 1e-6);
});
