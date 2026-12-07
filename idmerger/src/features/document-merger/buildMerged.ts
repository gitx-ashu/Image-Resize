import { PDFArray, PDFDict, PDFDocument, PDFName, degrees, type PDFPage } from 'pdf-lib';
import { hexToRgb, pdfBox, type EncodedImage } from '../../services/pdfService';
import { mmToPt } from '../../utils/units';
import type { PageRef, Sheet, SheetItem } from './plan';
import { Cancelled } from '../image-to-pdf/convert';

export interface MergeSources {
  kind: (ref: PageRef) => 'pdf' | 'image';
  pdfBytes: (sourceId: string) => Promise<ArrayBuffer | Uint8Array>;
  image: (item: SheetItem) => Promise<EncodedImage>;
  name: (sourceId: string) => string;
}

const N = (s: string) => PDFName.of(s);

/**
 * Copying a page also copies whatever it references. A link or comment pointing at another page would
 * silently carry that page (even a deleted one) into the output, so those references are removed.
 * Web links and the visible look of comments stay.
 */
export function detachFromOtherPages(page: PDFPage) {
  for (const key of ['B', 'AA', 'StructParents']) page.node.delete(N(key));
  const annots = page.node.lookup(N('Annots'));
  if (!(annots instanceof PDFArray)) return;
  for (let i = annots.size() - 1; i >= 0; i--) {
    const a = annots.lookup(i);
    if (!(a instanceof PDFDict)) { annots.remove(i); continue; }
    const type = a.get(N('Subtype'));
    // Only these are kept; others (popups, widgets left over, attachments, media) are dropped.
    const keep = ['Link', 'Text', 'FreeText', 'Highlight', 'Underline', 'StrikeOut', 'Squiggly', 'Stamp', 'Ink', 'Line', 'Square', 'Circle', 'Polygon', 'PolyLine', 'Caret'];
    if (!(type instanceof PDFName) || !keep.includes(type.decodeText())) { annots.remove(i); continue; }
    for (const key of ['Dest', 'P', 'Parent', 'Popup', 'IRT', 'AA', 'PA']) a.delete(N(key));
    const action = a.lookup(N('A'));
    if (action) {
      const isWeb = action instanceof PDFDict && action.get(N('S')) === N('URI') && !action.has(N('Next'));
      if (!isWeb) a.delete(N('A'));
    }
  }
}

export interface Loaded { doc: PDFDocument; warnings: string[] }

/** Opens a source for copying. Filled form fields are flattened so their values stay visible. */
async function openForCopy(bytes: ArrayBuffer | Uint8Array, name: string, warnings: Set<string>): Promise<Loaded> {
  const open = () => PDFDocument.load(bytes, { updateMetadata: false });
  let doc = await open();
  if (doc.catalog.has(N('AcroForm'))) {
    try {
      const form = doc.getForm();
      if (form.getFields().length) {
        form.flatten();
        warnings.add(`${name}: form fields were flattened into the page and are no longer fillable.`);
      }
    } catch {
      doc = await open();
      warnings.add(`${name}: its form fields could not be flattened. Check that filled values appear in the result.`);
    }
  }
  for (const page of doc.getPages()) detachFromOtherPages(page);
  return { doc, warnings: [...warnings] };
}

export async function buildMerged(
  sheets: Sheet[], sources: MergeSources, background: string,
  onProgress: (f: number) => void = () => {}, isCancelled: () => boolean = () => false,
  /** Pass the same map to reuse opened files across several outputs. */
  loaded: Map<string, Loaded> = new Map(), title = 'Merged document',
): Promise<{ bytes: Uint8Array; warnings: string[] }> {
  const out = await PDFDocument.create();
  const warnings = new Set<string>();
  const check = () => { if (isCancelled()) throw new Cancelled(); };

  const load = async (id: string) => {
    let l = loaded.get(id);
    if (!l) { l = await openForCopy(await sources.pdfBytes(id), sources.name(id), new Set()); loaded.set(id, l); }
    for (const w of l.warnings) warnings.add(w);
    return l;
  };

  // Copy each source's pages in one call, so shared fonts and images are stored once.
  const wanted = new Map<string, PageRef[]>();
  for (const s of sheets) if (s.type === 'copy') {
    const ref = s.items[0]!.ref;
    wanted.set(ref.sourceId, [...(wanted.get(ref.sourceId) ?? []), ref]);
  }
  const copies = new Map<string, PDFPage>();
  for (const [sourceId, refs] of wanted) {
    check();
    const { doc } = await load(sourceId);
    const pages = await out.copyPages(doc, refs.map((r) => r.index));
    refs.forEach((r, i) => copies.set(r.id, pages[i]!));
  }

  for (const [n, sheet] of sheets.entries()) {
    check();
    if (sheet.type === 'copy') {
      const item = sheet.items[0]!;
      const page = out.addPage(copies.get(item.ref.id)!);
      page.setRotation(degrees(sheet.layout.items[0]!.rotation));
    } else {
      const { width, height } = sheet.layout;
      const page = out.addPage([mmToPt(width), mmToPt(height)]);
      page.drawRectangle({ x: 0, y: 0, width: page.getWidth(), height: page.getHeight(), color: hexToRgb(background) });
      for (const [i, item] of sheet.items.entries()) {
        const placement = sheet.layout.items[i]!;
        const box = pdfBox(placement, height, item.width, item.height);
        if (sources.kind(item.ref) === 'image') {
          const e = await sources.image(item);
          page.drawImage(e.mime === 'image/png' ? await out.embedPng(e.bytes) : await out.embedJpg(e.bytes), box);
        } else {
          const { doc } = await load(item.ref.sourceId);
          const source = doc.getPage(item.ref.index);
          if (!source.node.Contents()) continue; // a blank page has nothing to draw
          const c = source.getCropBox();
          // embedPage copies the whole page object, so strip data that would sit hidden in the output.
          for (const key of ['Annots', 'Thumb', 'Metadata', 'PieceInfo']) source.node.delete(N(key));
          const embedded = await out.embedPage(source, { left: c.x, bottom: c.y, right: c.x + c.width, top: c.y + c.height });
          page.drawPage(embedded, box);
          warnings.add('PDF pages scaled onto new paper lose their links and comments.');
        }
      }
    }
    onProgress(((n + 1) / sheets.length) * 0.95);
    await new Promise<void>((r) => setTimeout(r, 0));
  }
  out.setTitle(title);
  const bytes = await out.save();
  check();
  onProgress(1);
  return { bytes, warnings: [...warnings] };
}
