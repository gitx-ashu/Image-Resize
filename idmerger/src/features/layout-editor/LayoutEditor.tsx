import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { LuArrowDown, LuArrowUp, LuCopy, LuCrop, LuFilePlus, LuScanLine, LuSparkles, LuTrash2 } from 'react-icons/lu';
import type { DocSettings, LoadedImage, PageSizeId, Quad } from '../../types';
import { Dropzone } from '../../components/FileUploader/Dropzone';
import { ExportPanel } from '../../components/ExportPanel/ExportPanel';
import { NumberField, Panel, SelectField } from '../../components/PropertiesPanel/controls';
import { loadImage, context2d } from '../../services/imageService';
import { filesFromPaste, readClipboardImage } from '../../services/clipboard';
import { renderPage, type Assets } from '../../services/renderPage';
import { autoProcess } from '../../services/autoProcess';
import { enhanceImage } from '../../services/enhanceImage';
import { NEUTRAL, isNeutral, type EnhanceParams } from '../../services/enhance';
import type { OutputShape } from '../../services/correctImage';
import { quadSize } from '../../services/perspective';
import { autoStraighten } from '../../services/autoStraighten';
import { lastEnhancement } from '../../services/lastEnhancement';
import { LastEnhancementToggle } from '../../components/LastEnhancementToggle';
import { CropEditor } from '../id-card-merger/CropEditor';
import { EnhanceEditor } from '../id-card-merger/EnhanceEditor';
import { DEFAULT_QUAD, PerspectiveEditor } from '../id-card-merger/PerspectiveEditor';
import { CUSTOM_MAX, CUSTOM_MIN, ID1, PAGE_SIZES, defaultCard, pageDimensions } from '../id-card-merger/layout';
import { EditorCanvas } from './EditorCanvas';
import {
  MIN_SIZE, alignItem, boxOf, duplicates, emptyDoc, history, initHistory, mapItems, newId, referencedAssets,
  reorder, setPageItems, toLayout, unionBox, type Align, type EditorDoc, type EditorPage, type Item, sizeOnPage, fitToPage
} from './model';

/** An image plus what is needed to re-edit it. Never mutated: edits create a new asset. */
interface Asset {
  image: LoadedImage;
  correction?: { original: LoadedImage; quad: Quad; shape: OutputShape };
  enhancement?: { base: LoadedImage; params: EnhanceParams };
}
const bitmapsOf = (a: Asset) => [a.image, a.correction?.original, a.enhancement?.base].flatMap((i) => (i ? [i.bitmap] : []));

const ALIGNS: [Align, string][] = [['left', 'Left'], ['centerX', 'Center'], ['right', 'Right'], ['top', 'Top'], ['centerY', 'Middle'], ['bottom', 'Bottom']];

function Thumb({ page, settings, assets }: { page: EditorPage; settings: DocSettings; assets: Assets }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!, size = pageDimensions(settings);
    const k = 72 / Math.max(size.width, size.height);
    c.width = Math.max(1, Math.round(size.width * k));
    c.height = Math.max(1, Math.round(size.height * k));
    renderPage(context2d(c), toLayout(page, size), settings, assets, c.width / size.width);
  }, [page, settings, assets]);
  return <canvas ref={ref} className="border border-line" />;
}

export function LayoutEditor({ active }: { active: boolean }) {
  const [h, dispatch] = useReducer(history, undefined, () => initHistory(emptyDoc()));
  const { settings, pages } = h.present;
  const [pageId, setPageId] = useState(pages[0]!.id);
  const page = pages.find((p) => p.id === pageId) ?? pages[0]!;
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [autoOn, setAutoOn] = useState(false);
  const [busy, setBusy] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [dialog, setDialog] = useState<{ kind: 'crop' | 'enhance' | 'perspective'; itemId: string } | null>(null);
  const [working, setWorking] = useState(false);

  const store = useRef(new Map<string, Asset>());
  const queue = useRef<Promise<void>>(Promise.resolve());
  const generation = useRef(0);
  const seen = useRef(new Set<string>());
  const latest = useRef({ pageId: page.id, autoOn, doc: h.present });
  latest.current = { pageId: page.id, autoOn, doc: h.present };

  // Free images that no undo or redo state can bring back.
  useEffect(() => {
    const used = referencedAssets(h);
    const dead: Asset[] = [];
    for (const id of used) seen.current.add(id);
    // Only assets that have been in the document can die; a just-added one may not be in this render yet.
    for (const [id, a] of store.current) if (!used.has(id) && seen.current.has(id)) { dead.push(a); store.current.delete(id); }
    const alive = new Set([...store.current.values()].flatMap(bitmapsOf));
    for (const b of dead.flatMap(bitmapsOf)) if (!alive.has(b)) b.close();
  }, [h]);

  const size = pageDimensions(settings);
  const layouts = useMemo(() => pages.map((p) => toLayout(p, pageDimensions(settings))), [pages, settings]);
  const assets = useMemo<Assets>(() => Object.fromEntries(pages.flatMap((p) => p.items).flatMap((i) => {
    const a = store.current.get(i.assetId);
    return a ? [[i.id, { image: a.image, card: { width: i.width, height: i.height, crop: i.crop } }]] : [];
  })), [pages]);

  const selected = page.items.filter((i) => selection.has(i.id));
  const single = selected.length === 1 ? selected[0] : undefined;
  const ids = new Set(selected.map((i) => i.id));
  const offPage = pages.flatMap((p) => p.items).filter((i) => {
    const b = boxOf(i);
    return b.l < -0.05 || b.t < -0.05 || b.r > size.width + 0.05 || b.b > size.height + 0.05;
  }).length;

  const edit = (fn: (d: EditorDoc) => EditorDoc, key?: string) => dispatch({ type: 'edit', fn, key });
  const editItems = (fn: (i: Item) => Item, key?: string) => edit((d) => mapItems(d, page.id, ids, fn), key);
  const patchSettings = (patch: Partial<DocSettings>) => edit((d) => ({ ...d, settings: { ...d.settings, ...patch } }));

  // ---- Adding images ------------------------------------------------------
  async function addOne(file: File, gen: number) {
    const original = await loadImage(file);
    const saved = lastEnhancement.forNewImage();
    const made: Asset = latest.current.autoOn || saved ? await autoProcess(original, saved, latest.current.autoOn) : { image: original };
    if (gen !== generation.current) { for (const b of new Set(bitmapsOf(made))) b.close(); return; }
    const { image, correction, enhancement } = made;
    const doc = latest.current.doc;
    const target = latest.current.pageId;
    const area = pageDimensions(doc.settings);
    const margin = doc.settings.margin;
    let width: number, height: number;
    if (correction) {
      const wide = image.width >= image.height;
      width = wide ? ID1.w : ID1.h;
      height = wide ? ID1.h : ID1.w;
    } else {
      // Card-sized by default, or smaller if the page is tiny. Handles resize from here.
      ({ width, height } = defaultCard(image.width, image.height));
      const k = Math.min(1, Math.max(MIN_SIZE, area.width - 2 * margin) / width, Math.max(MIN_SIZE, area.height - 2 * margin) / height);
      width *= k;
      height *= k;
    }
    const assetId = newId('a'), id = newId('i');
    store.current.set(assetId, { image, correction, enhancement });
    edit((d) => {
      const dest = d.pages.find((p) => p.id === target) ?? d.pages[0]!;
      const step = (dest.items.length % 8) * 6;
      return setPageItems(d, dest.id, (items) => [...items, {
        id, assetId, name: file.name, width, height, rotation: 0, lockAspect: true, crop: { x: 0, y: 0, w: 1, h: 1 },
        cx: Math.min(area.width, area.width / 2 + step), cy: Math.min(area.height, area.height / 2 + step),
      }]);
    });
    setSelection(new Set([id]));
  }

  // One at a time, in the order chosen, to keep memory low.
  const addFiles = useCallback((files: File[]) => {
    const gen = generation.current;
    if (files.length) setErrors([]);
    for (const file of files) {
      queue.current = queue.current.then(async () => {
        if (gen !== generation.current) return;
        setBusy(`Adding ${file.name}…`);
        try { await addOne(file, gen); }
        catch (e) { setErrors((x) => [...x, e instanceof Error ? e.message : `"${file.name}" could not be added.`]); }
        setBusy('');
        // Let React apply the new item before the next file reads the document.
        await new Promise((r) => setTimeout(r, 0));
      });
    }
  }, []);

  async function pasteButton() {
    try { addFiles([await readClipboardImage()]); }
    catch (e) { setErrors([e instanceof Error ? e.message : 'Paste failed.']); }
  }

  // ---- Commands -----------------------------------------------------------
  const remove = () => { edit((d) => setPageItems(d, page.id, (items) => items.filter((i) => !ids.has(i.id)))); setSelection(new Set()); };
  const duplicate = () => {
    const copies = duplicates(page.items, ids);
    edit((d) => setPageItems(d, page.id, (items) => [...items, ...copies]));
    setSelection(new Set(copies.map((c) => c.id)));
  };
  const align = (how: Align) => {
    // Several items align to each other; one aligns to the margins.
    const m = settings.margin;
    const to = selected.length > 1 ? unionBox(selected) : { l: m, t: m, r: size.width - m, b: size.height - m };
    editItems((i) => alignItem(i, how, to));
  };

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (document.querySelector('dialog[open]') || /INPUT|SELECT|TEXTAREA/.test((e.target as HTMLElement).tagName)) return;
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    const handled = () => e.preventDefault();
    if (mod && k === 'z') { handled(); dispatch({ type: e.shiftKey ? 'redo' : 'undo' }); }
    else if (mod && k === 'y') { handled(); dispatch({ type: 'redo' }); }
    else if (mod && k === 'a') { handled(); setSelection(new Set(page.items.map((i) => i.id))); }
    else if (mod && k === 'd' && selected.length) { handled(); duplicate(); }
    else if (mod) return;
    else if ((e.key === 'Delete' || e.key === 'Backspace') && selected.length) { handled(); remove(); }
    else if (e.key === 'Escape') setSelection(new Set());
    else if (e.key.startsWith('Arrow') && selected.length) {
      handled();
      const s = e.shiftKey ? 10 : 1;
      const dx = e.key === 'ArrowLeft' ? -s : e.key === 'ArrowRight' ? s : 0;
      const dy = e.key === 'ArrowUp' ? -s : e.key === 'ArrowDown' ? s : 0;
      editItems((i) => ({ ...i, cx: Math.min(size.width, Math.max(0, i.cx + dx)), cy: Math.min(size.height, Math.max(0, i.cy + dy)) }),
        `nudge:${[...ids].join()}`);
    }
  };

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => keys.current(e);
    const onPaste = (e: ClipboardEvent) => {
      const files = filesFromPaste(e.clipboardData);
      if (!files.length || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      addFiles(files);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('paste', onPaste);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('paste', onPaste); };
  }, [active, addFiles]);

  // ---- Pages --------------------------------------------------------------
  const addPage = (copy: boolean) => {
    const next: EditorPage = { id: newId('p'), items: copy ? duplicates(page.items, new Set(page.items.map((i) => i.id)), 0) : [] };
    edit((d) => {
      const at = d.pages.findIndex((p) => p.id === page.id) + 1;
      return { ...d, pages: [...d.pages.slice(0, at), next, ...d.pages.slice(at)] };
    });
    setPageId(next.id);
    setSelection(new Set());
  };
  const deletePage = () => {
    const at = pages.indexOf(page);
    edit((d) => ({ ...d, pages: d.pages.filter((p) => p.id !== page.id) }));
    setPageId((pages[at + 1] ?? pages[at - 1])!.id);
    setSelection(new Set());
  };
  const movePage = (delta: number) => edit((d) => {
    const from = d.pages.findIndex((p) => p.id === page.id), to = from + delta;
    if (to < 0 || to >= d.pages.length) return d;
    const next = [...d.pages];
    next.splice(to, 0, ...next.splice(from, 1));
    return { ...d, pages: next };
  });

  function reset() {
    if (!window.confirm('Remove every item and page from the layout editor? This cannot be undone.')) return;
    generation.current++;
    const doc = emptyDoc();
    dispatch({ type: 'reset', doc });
    setPageId(doc.pages[0]!.id);
    setSelection(new Set());
    setErrors([]);
    setBusy('');
  }

  // ---- Image edits (crop, enhance, perspective) ---------------------------
  const dialogItem = dialog ? page.items.find((i) => i.id === dialog.itemId) : undefined;
  const dialogAsset = dialogItem ? store.current.get(dialogItem.assetId) : undefined;

  function swapAsset(itemId: string, asset: Asset, patch: (i: Item) => Partial<Item> = () => ({})) {
    const assetId = newId('a');
    store.current.set(assetId, asset);
    edit((d) => mapItems(d, page.id, new Set([itemId]), (i) => ({ ...i, ...patch(i), assetId })));
  }

  async function applyEnhance(item: Item, asset: Asset, params: EnhanceParams) {
    const gen = generation.current;
    setWorking(true);
    try {
      const base = asset.enhancement?.base ?? asset.image;
      const image = isNeutral(params) ? base : await enhanceImage(base, params);
      if (gen !== generation.current) { if (image !== base) image.bitmap.close(); return; }
      swapAsset(item.id, { image, correction: asset.correction, enhancement: image === base ? undefined : { base, params } });
      lastEnhancement.remember(params);
    } catch (e) {
      setErrors([`Enhancement failed. ${e instanceof Error ? e.message : ''}`]);
    } finally {
      setWorking(false);
      setDialog(null);
    }
  }

  /** One click: straighten when the outline is clear, otherwise open the corner editor. */
  async function straightenNow(item: Item, asset: Asset) {
    const gen = generation.current;
    const original = asset.correction?.original ?? asset.enhancement?.base ?? asset.image;
    setBusy('Straightening…');
    try {
      const made = await autoStraighten(original, 'actual');
      if (gen !== generation.current) { if ('image' in made) made.image.bitmap.close(); return; }
      if ('image' in made) await applyShape(item, asset, made.image, { original, quad: made.quad, shape: 'actual' });
      else {
        setBusy('');
        setErrors([`${made.reason} Check the corners yourself.`]);
        setDialog({ kind: 'perspective', itemId: item.id });
      }
    } catch (e) {
      setBusy('');
      setErrors([`Automatic straightening failed. ${e instanceof Error ? e.message : ''}`]);
    }
  }

  async function applyShape(item: Item, asset: Asset, base: LoadedImage, correction: Asset['correction']) {
    setDialog(null);
    setBusy('Updating image…');
    const gen = generation.current;
    try {
      const params = asset.enhancement?.params;
      const image = params ? await enhanceImage(base, params) : base;
      if (gen !== generation.current) return;
      swapAsset(item.id, { image, correction, enhancement: params ? { base, params } : undefined }, (i) => {
        if (correction?.shape === 'actual') {
          const { original } = correction;
          const outline = (q: Quad) => quadSize(q.map((p) => ({ x: p.x * original.width, y: p.y * original.height })) as Quad);
          const shown = asset.correction ? outline(asset.correction.quad) : { w: original.width, h: original.height };
          return { ...sizeOnPage(i, shown, outline(correction.quad), MIN_SIZE, CUSTOM_MAX), crop: { x: 0, y: 0, w: 1, h: 1 }, lockAspect: true };
        }
        // Keep the item's long side; take the new picture's shape.
        const long = Math.max(i.width, i.height), ratio = image.width / image.height;
        let width = ratio >= 1 ? long : long * ratio, height = ratio >= 1 ? long / ratio : long;
        if (correction?.shape === 'id1') { width = ratio >= 1 ? ID1.w : ID1.h; height = ratio >= 1 ? ID1.h : ID1.w; }
        return { width, height, crop: { x: 0, y: 0, w: 1, h: 1 }, lockAspect: true };
      });
    } catch (e) {
      setErrors([`Could not update the image. ${e instanceof Error ? e.message : ''}`]);
    } finally {
      setBusy('');
    }
  }

  const ratioHeight = (i: Item, width: number) => (i.lockAspect ? { width, height: (width * i.height) / i.width } : { width });
  const total = pages.reduce((n, p) => n + p.items.length, 0);
  const empty = pages.findIndex((p) => !p.items.length);
  const blocked = busy ? 'Wait for the image to finish processing.' : total === 0 ? 'Add an image to export.' : '';

  return (
    <div className="grid items-start gap-2 lg:grid-cols-[14rem_minmax(0,1fr)_19rem]">
      <aside className="space-y-2 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto" aria-label="Files, pages and layers">
        <button type="button" className="btn-reset" onClick={reset}>Reset editor</button>
        <div className="card space-y-2 p-2">
          <Dropzone label="Add images" hint="JPG, PNG. Or press Ctrl+V." accept=".jpg,.jpeg,.png" multiple onFiles={addFiles} />
          <button className="btn w-full justify-center" onClick={pasteButton}>Paste from clipboard</button>
          <label className="flex gap-2 text-sm"><input type="checkbox" checked={autoOn} onChange={(e) => setAutoOn(e.target.checked)} /> Auto cut and enhance new images</label>
          <LastEnhancementToggle />
          {busy && <p role="status" className="text-sm">{busy}</p>}
          {errors.length > 0 && (
            <div role="alert" className="alert">
              {errors.map((m, n) => <p key={n}>{m}</p>)}
              <button className="underline" onClick={() => setErrors([])}>Dismiss</button>
            </div>
          )}
        </div>
        <Panel title={`Pages (${pages.length})`}>
          <ol className="col-span-2 flex flex-wrap gap-2">
            {pages.map((p, n) => (
              <li key={p.id}>
                <button aria-label={`Page ${n + 1}`} aria-current={p.id === page.id ? 'page' : undefined}
                  onClick={() => { setPageId(p.id); setSelection(new Set()); }}
                  className={`flex flex-col items-center rounded p-1 text-xs ${p.id === page.id ? 'ring-2 ring-accent' : ''}`}>
                  <Thumb page={p} settings={settings} assets={assets} />{n + 1}
                </button>
              </li>
            ))}
          </ol>
          <button className="btn justify-center" onClick={() => addPage(false)}><LuFilePlus aria-hidden /> Add page</button>
          <button className="btn justify-center" onClick={() => addPage(true)}>Copy page</button>
          <button className="btn justify-center" disabled={pages.indexOf(page) === 0} onClick={() => movePage(-1)}>Move earlier</button>
          <button className="btn justify-center" disabled={pages.indexOf(page) === pages.length - 1} onClick={() => movePage(1)}>Move later</button>
          <button className="btn col-span-2 justify-center" disabled={pages.length === 1} onClick={deletePage}>Delete page</button>
        </Panel>
        <Panel title={`Layers (${page.items.length})`}>
          {!page.items.length && <p className="col-span-2 text-sm text-muted">This page is empty.</p>}
          <ul className="col-span-2 space-y-1">
            {[...page.items].reverse().map((i) => (
              <li key={i.id} data-layer className={`flex items-center gap-1 rounded border p-1 ${selection.has(i.id) ? 'border-accent bg-accent/10' : 'border-line'}`}>
                <button className="min-w-0 flex-1 truncate text-left text-xs" aria-pressed={selection.has(i.id)}
                  onClick={(e) => {
                    const next = e.shiftKey || e.ctrlKey || e.metaKey ? new Set(selection) : new Set<string>();
                    if (next.has(i.id)) next.delete(i.id); else next.add(i.id);
                    setSelection(next);
                  }}>{i.name}</button>
                <button className="btn" aria-label={`Bring ${i.name} forward`} disabled={page.items.at(-1) === i} onClick={() => edit((d) => setPageItems(d, page.id, (x) => reorder(x, i.id, 1)))}><LuArrowUp /></button>
                <button className="btn" aria-label={`Send ${i.name} backward`} disabled={page.items[0] === i} onClick={() => edit((d) => setPageItems(d, page.id, (x) => reorder(x, i.id, -1)))}><LuArrowDown /></button>
              </li>
            ))}
          </ul>
        </Panel>
      </aside>

      <section aria-label="Editing canvas" className="order-first min-w-0 space-y-1 lg:order-none">
        {offPage > 0 && <p role="alert" className="alert">{offPage} item{offPage > 1 ? 's extend' : ' extends'} past the page edge and will be clipped.</p>}
        <EditorCanvas layout={layouts[pages.indexOf(page)]!} items={page.items} settings={settings} assets={assets}
          selection={selection} setSelection={setSelection} onFiles={addFiles} active={active}
          onChange={(changed, key) => edit((d) => mapItems(d, page.id, new Set(changed.map((c) => c.id)), (i) => changed.find((c) => c.id === i.id)!), key)}
          onGestureEnd={() => dispatch({ type: 'seal' })}
          canUndo={h.past.length > 0} canRedo={h.future.length > 0} onUndo={() => dispatch({ type: 'undo' })} onRedo={() => dispatch({ type: 'redo' })} />
        <p className="text-xs text-muted">Shift-click selects several. Arrows move 1 mm (Shift: 10 mm). Ctrl/⌘ + Z undo, D duplicate, A select all. Delete removes. Zoom: + − 0 1.</p>
      </section>

      <aside className="space-y-2 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto" aria-label="Settings">
        <ExportPanel pages={layouts} doc={settings} assets={assets} blockedReason={blocked} name="layout" />
        {total > 0 && empty >= 0 && <p className="alert">Page {empty + 1} is empty and will export as a blank page.</p>}

        <Panel title={selected.length > 1 ? `${selected.length} items selected` : 'Selected item'}>
          {!selected.length && <p className="col-span-2 text-sm text-muted">Select an item on the page.</p>}
          {single && (
            <>
              <NumberField label="Center X (mm)" value={single.cx} min={0} max={size.width} step={0.5} onChange={(cx) => editItems((i) => ({ ...i, cx }))} />
              <NumberField label="Center Y (mm)" value={single.cy} min={0} max={size.height} step={0.5} onChange={(cy) => editItems((i) => ({ ...i, cy }))} />
              <NumberField label="Width (mm)" value={single.width} min={MIN_SIZE} max={CUSTOM_MAX} step={0.1} onChange={(v) => editItems((i) => ({ ...i, ...ratioHeight(i, v) }))} />
              <NumberField label="Height (mm)" value={single.height} min={MIN_SIZE} max={CUSTOM_MAX} step={0.1}
                onChange={(v) => editItems((i) => ({ ...i, height: v, ...(i.lockAspect ? { width: (v * i.width) / i.height } : {}) }))} />
              <label className="col-span-2 flex gap-2 text-sm">
                <input type="checkbox" checked={single.lockAspect} onChange={(e) => {
                  const lockAspect = e.target.checked, a = store.current.get(single.assetId)!;
                  // Re-locking restores the picture's true shape.
                  editItems((i) => ({ ...i, lockAspect, ...(lockAspect ? { height: (i.width * a.image.height * i.crop.h) / (a.image.width * i.crop.w) } : {}) }));
                }} />
                Keep original aspect ratio
              </label>
              {!single.lockAspect && <p className="col-span-2 text-xs text-muted">Unlocked: side handles appear and the image can stretch.</p>}
              <NumberField label="Rotation (°)" value={single.rotation} min={0} max={359} onChange={(rotation) => editItems((i) => ({ ...i, rotation }))} />
              <button className="btn self-end justify-center" onClick={() => editItems((i) => ({ ...i, rotation: (i.rotation + 90) % 360 }))}>Rotate 90°</button>
              <button className="btn justify-center" onClick={() => setDialog({ kind: 'crop', itemId: single.id })}><LuCrop aria-hidden /> Crop</button>
              <button className="btn justify-center" onClick={() => setDialog({ kind: 'enhance', itemId: single.id })}><LuSparkles aria-hidden /> Enhance</button>
              <button className="btn-primary col-span-2 justify-center" disabled={!!busy} onClick={() => { const a = store.current.get(single.assetId); if (a) void straightenNow(single, a); }}><LuScanLine aria-hidden /> Auto straighten</button>
              <button className="btn col-span-2 justify-center" disabled={!!busy} onClick={() => setDialog({ kind: 'perspective', itemId: single.id })}>Correct perspective (adjust corners)</button>
            </>
          )}
          {selected.length > 0 && (
            <>
              {single && (
                <>
                  <button className="btn-primary col-span-2 justify-center" onClick={() => editItems((i) => fitToPage(i, size))}>Fit image to page size</button>
                  <p className="col-span-2 text-xs text-muted">As large as possible on the page, centered, without stretching or cutting. Some printers can’t print to the very edge.</p>
                </>
              )}
              <p className="col-span-2 mt-1 text-xs font-semibold">Align to {selected.length > 1 ? 'selection' : 'margins'}</p>
              <div className="col-span-2 grid grid-cols-3 gap-1">
                {ALIGNS.map(([a, label]) => <button key={a} className="btn justify-center" aria-label={`Align ${label}`} onClick={() => align(a)}>{label}</button>)}
              </div>
              <button className="btn justify-center" onClick={() => editItems((i) => alignItem(i, 'centerX', { l: 0, t: 0, r: size.width, b: size.height }))}>Center on page ↔</button>
              <button className="btn justify-center" onClick={() => editItems((i) => alignItem(i, 'centerY', { l: 0, t: 0, r: size.width, b: size.height }))}>Center on page ↕</button>
              <button className="btn justify-center" onClick={duplicate}><LuCopy aria-hidden /> Duplicate</button>
              <button className="btn justify-center" onClick={remove}><LuTrash2 aria-hidden /> Delete</button>
            </>
          )}
        </Panel>

        <Panel title="Page setup">
          <SelectField<PageSizeId> label="Paper size" value={settings.pageSize} onChange={(pageSize) => patchSettings({ pageSize })}
            options={[...(Object.keys(PAGE_SIZES) as (keyof typeof PAGE_SIZES)[]).map((k) => [k, PAGE_SIZES[k].label] as [PageSizeId, string]), ['custom', 'Custom']]} />
          {settings.pageSize === 'custom' ? (
            <>
              <NumberField label="Page width (mm)" value={settings.customWidth} min={CUSTOM_MIN} max={CUSTOM_MAX} onChange={(customWidth) => patchSettings({ customWidth })} />
              <NumberField label="Page height (mm)" value={settings.customHeight} min={CUSTOM_MIN} max={CUSTOM_MAX} onChange={(customHeight) => patchSettings({ customHeight })} />
            </>
          ) : (
            <SelectField label="Orientation" value={settings.orientation} onChange={(orientation) => patchSettings({ orientation })} options={[['portrait', 'Portrait'], ['landscape', 'Landscape']]} />
          )}
          <NumberField label="Margins (mm)" value={settings.margin} min={0} max={100} onChange={(margin) => patchSettings({ margin })} />
          <label className="field"><span>Background</span><input type="color" value={settings.background} onChange={(e) => edit((d) => ({ ...d, settings: { ...d.settings, background: e.target.value } }), 'bg')} onBlur={() => dispatch({ type: 'seal' })} /></label>
          <label className="field"><span>Border color</span><input type="color" value={settings.borderColor} onChange={(e) => edit((d) => ({ ...d, settings: { ...d.settings, borderColor: e.target.value } }), 'border')} onBlur={() => dispatch({ type: 'seal' })} /></label>
          <NumberField label="Border width (mm)" value={settings.borderWidth} min={0} max={5} step={0.1} onChange={(borderWidth) => patchSettings({ borderWidth })} />
          <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" checked={settings.cutGuides} onChange={(e) => patchSettings({ cutGuides: e.target.checked })} /> Cut outline</label>
        </Panel>
      </aside>

      {dialog?.kind === 'crop' && dialogItem && dialogAsset && (
        <CropEditor image={dialogAsset.image} initial={dialogItem.crop} onCancel={() => setDialog(null)}
          onApply={(crop) => {
            edit((d) => mapItems(d, page.id, new Set([dialogItem.id]), (i) => {
              // Keep the picture's scale so cropping never stretches it.
              const width = (i.width * crop.w) / i.crop.w, height = (i.height * crop.h) / i.crop.h;
              return { ...i, crop, width, height: i.lockAspect ? (width * dialogAsset.image.height * crop.h) / (dialogAsset.image.width * crop.w) : height };
            }));
            setDialog(null);
          }} />
      )}
      {dialog?.kind === 'enhance' && dialogItem && dialogAsset && (
        <EnhanceEditor image={dialogAsset.enhancement?.base ?? dialogAsset.image} initial={dialogAsset.enhancement?.params ?? NEUTRAL}
          busy={working} onCancel={() => setDialog(null)} onApply={(params) => void applyEnhance(dialogItem, dialogAsset, params)} />
      )}
      {dialog?.kind === 'perspective' && dialogItem && dialogAsset && (() => {
        const original = dialogAsset.correction?.original ?? dialogAsset.enhancement?.base ?? dialogAsset.image;
        return (
          <PerspectiveEditor image={original} initial={dialogAsset.correction?.quad ?? DEFAULT_QUAD} keepPageSize
            initialShape={dialogAsset.correction?.shape === 'photo' ? 'photo' : 'actual'}
            autoDetect={!dialogAsset.correction} onCancel={() => setDialog(null)}
            onApply={(result, quad, shape) => void applyShape(dialogItem, dialogAsset, result, { original, quad, shape })}
            onReset={dialogAsset.correction ? () => void applyShape(dialogItem, dialogAsset, original, undefined) : undefined} />
        );
      })()}
    </div>
  );
}
