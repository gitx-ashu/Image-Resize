import { useEffect, useMemo, useRef, useState } from 'react';
import { LuArrowLeftRight, LuClipboardPaste, LuCrop, LuRotateCw, LuScanLine, LuSparkles, LuTrash2, LuUpload } from 'react-icons/lu';
import type { CardSettings, DocSettings, LayoutMode, LoadedImage, PageSizeId, Quad, Side } from '../../types';
import { loadImage } from '../../services/imageService';
import type { Assets } from '../../services/renderPage';
import { SideSlot } from '../../components/FileUploader/SideSlot';
import { filesFromPaste, readClipboardImage } from '../../services/clipboard';
import { DocumentCanvas } from '../../components/DocumentCanvas/DocumentCanvas';
import { ExportPanel } from '../../components/ExportPanel/ExportPanel';
import { NumberField, Panel, SelectField } from '../../components/PropertiesPanel/controls';
import { formatBytes } from '../../utils/units';
import { CUSTOM_MAX, CUSTOM_MIN, ID1, PAGE_SIZES, aspectHeight, computePages, defaultCard, fitScale, overflowing, pageDimensions, type Cards } from './layout';
import { CropEditor } from './CropEditor';
import { autoStraighten } from '../../services/autoStraighten';
import { lastEnhancement } from '../../services/lastEnhancement';
import { LastEnhancementToggle } from '../../components/LastEnhancementToggle';
import { EnhanceEditor } from './EnhanceEditor';
import { NEUTRAL, isNeutral, type EnhanceParams } from '../../services/enhance';
import { enhanceImage } from '../../services/enhanceImage';
import { autoProcess, type AutoOutcome } from '../../services/autoProcess';
import { DEFAULT_QUAD, PerspectiveEditor } from './PerspectiveEditor';
import type { OutputShape } from '../../services/correctImage';

const DEFAULTS: DocSettings = {
  layout: 'vertical', pageSize: 'a4', orientation: 'portrait', customWidth: 210, customHeight: 297,
  margin: 10, spacing: 10, alignH: 'center', alignV: 'center', background: '#ffffff',
  borderWidth: 0, borderColor: '#333333', cutGuides: false,
};
const SIDES = ['front', 'back'] as const;
const title = (s: Side) => (s === 'front' ? 'Front' : 'Back');
/** `correction` keeps the untouched photo so corners can be re-edited or the correction removed. */
type Slot = {
  image: LoadedImage; card: CardSettings;
  correction?: { original: LoadedImage; quad: Quad; shape: OutputShape };
  /** `base` is the image before enhancement (straightened, if corrected). */
  enhancement?: { base: LoadedImage; params: EnhanceParams };
  /** Set while the image still shows the untouched result of automatic processing. */
  auto?: { original: LoadedImage; summary: string };
};
type Slots = Partial<Record<Side, Slot>>;

const bitmapsOf = (s: Slot | undefined) =>
  new Set([s?.image, s?.correction?.original, s?.enhancement?.base, s?.auto?.original].flatMap((i) => (i ? [i.bitmap] : [])));
/** Frees everything `old` holds that `kept` no longer uses. */
const closeSlot = (old: Slot | undefined, kept?: Slot) => {
  const keep = bitmapsOf(kept);
  for (const b of bitmapsOf(old)) if (!keep.has(b)) b.close();
};

export interface Incoming { side: Side; file: File; nonce: number }

export function IdCardMerger({ incoming, onPasted, pasteEnabled }: { incoming: Incoming | null; onPasted: () => void; pasteEnabled: boolean }) {
  const [doc, setDoc] = useState(DEFAULTS);
  const [slots, setSlots] = useState<Slots>({});
  const [straightening, setStraightening] = useState<Side | null>(null);
  const [enhancing, setEnhancing] = useState<Side | null>(null);
  const [working, setWorking] = useState(false);
  const [autoOn, setAutoOn] = useState(true);
  const [errors, setErrors] = useState<Partial<Record<Side, string>>>({});
  const [loading, setLoading] = useState<Partial<Record<Side, boolean>>>({});
  const [selected, setSelected] = useState<Side>('front');
  const [cropping, setCropping] = useState<Side | null>(null);
  const [allowSingle, setAllowSingle] = useState(false);
  const tokens = useRef({ front: 0, back: 0 });
  const slotsRef = useRef(slots);
  slotsRef.current = slots;

  const cards = useMemo<Cards>(() => Object.fromEntries(Object.entries(slots).map(([s, v]) => [s, v!.card])), [slots]);
  const pages = useMemo(() => computePages(doc, cards), [doc, cards]);
  const over = overflowing(doc, pages);
  const set = (patch: Partial<DocSettings>) => setDoc((d) => ({ ...d, ...patch }));

  const patchCard = (side: Side, fn: (s: Slot) => Partial<CardSettings>) => setSlots((prev) => {
    const slot = prev[side];
    return slot ? { ...prev, [side]: { ...slot, card: { ...slot.card, ...fn(slot) } } } : prev;
  });
  /** With the ratio locked, height always follows width and the current crop. */
  const withHeight = (s: Slot, patch: Partial<CardSettings>): Partial<CardSettings> => {
    const c = { ...s.card, ...patch };
    return c.lockAspect ? { ...patch, height: aspectHeight(c.width, s.image.width, s.image.height, c.crop) } : patch;
  };

  function newCard(side: Side, image: LoadedImage, isIdCut: boolean): CardSettings {
    const page = pageDimensions(doc);
    const card = { ...defaultCard(image.width, image.height), cx: page.width / 2, cy: page.height * (side === 'front' ? 0.35 : 0.65) };
    if (isIdCut) {
      const wide = image.width >= image.height;
      card.width = wide ? ID1.w : ID1.h;
      card.height = wide ? ID1.h : ID1.w;
    }
    return card;
  }

  function showOriginal(side: Side) {
    const slot = slotsRef.current[side];
    if (!slot?.auto) return;
    const image = slot.auto.original;
    const { cx, cy, rotation } = slot.card;
    commit(side, { image, card: { ...newCard(side, image, false), cx, cy, rotation } });
  }

  async function load(side: Side, file: File | undefined) {
    if (!file) return;
    const token = ++tokens.current[side];
    pending.current.add(side);
    setErrors((e) => ({ ...e, [side]: undefined }));
    setLoading((l) => ({ ...l, [side]: true }));
    try {
      const image = await loadImage(file);
      if (token !== tokens.current[side]) { image.bitmap.close(); return; }
      const saved = lastEnhancement.forNewImage();
      const made: AutoOutcome | { image: LoadedImage; summary?: undefined } = autoOn || saved ? await autoProcess(image, saved, autoOn) : { image };
      const next: Slot = {
        ...made, card: newCard(side, made.image, 'correction' in made && !!made.correction),
        auto: made.summary ? { original: image, summary: made.summary } : undefined,
      };
      // Replaced or removed while processing: discard everything made here.
      if (token !== tokens.current[side]) { closeSlot(next); return; }
      const old = slotsRef.current[side];
      setSlots((p) => ({ ...p, [side]: next }));
      setSelected(side);
      closeSlot(old, next);
    } catch (e) {
      if (token === tokens.current[side]) setErrors((x) => ({ ...x, [side]: e instanceof Error ? e.message : 'This image could not be loaded.' }));
    } finally {
      if (token === tokens.current[side]) {
        pending.current.delete(side);
        setLoading((l) => ({ ...l, [side]: false }));
      }
    }
  }

  // Sides still decoding count as taken, so two quick pastes fill front then back.
  const pending = useRef(new Set<Side>());
  const pasteRef = useRef<(files: File[]) => void>(() => {});
  pasteRef.current = (files) => {
    const taken = new Set<Side>([...(Object.keys(slotsRef.current) as Side[]), ...pending.current]);
    for (const [n, file] of files.slice(0, 2).entries()) {
      // First empty side; when both are filled, replace the selected one.
      const side = SIDES.find((s) => !taken.has(s)) ?? (n === 0 ? selected : selected === 'front' ? 'back' : 'front');
      taken.add(side);
      void load(side, file);
    }
  };
  useEffect(() => {
    if (!pasteEnabled) return; // the layout editor handles paste on its own screen
    const onPaste = (e: ClipboardEvent) => {
      const files = filesFromPaste(e.clipboardData);
      if (!files.length || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      onPasted();
      pasteRef.current(files);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [onPasted, pasteEnabled]);

  async function pasteInto(side: Side) {
    try {
      await load(side, await readClipboardImage());
    } catch (e) {
      setErrors((x) => ({ ...x, [side]: e instanceof Error ? e.message : 'Paste failed.' }));
    }
  }

  const handled = useRef(0);
  useEffect(() => {
    if (incoming && incoming.nonce !== handled.current) {
      handled.current = incoming.nonce;
      void load(incoming.side, incoming.file);
    }
  }, [incoming]);

  function remove(side: Side) {
    tokens.current[side]++;
    pending.current.delete(side);
    const old = slotsRef.current[side];
    setSlots((p) => { const n = { ...p }; delete n[side]; return n; });
    setLoading((l) => ({ ...l, [side]: false }));
    setErrors((e) => ({ ...e, [side]: undefined }));
    closeSlot(old);
  }

  function reset() {
    SIDES.forEach(remove);
    setDoc(DEFAULTS);
    setAllowSingle(false);
  }

  const swap = () => {
    tokens.current.front++;
    tokens.current.back++;
    pending.current.clear();
    setLoading({});
    setErrors({});
    setSlots((p) => {
      const n: Slots = {};
      // Images and their edits swap; the two custom positions stay where they are.
      for (const s of SIDES) {
        const from = p[s === 'front' ? 'back' : 'front'];
        if (from) n[s] = { ...from, card: { ...from.card, cx: p[s]?.card.cx ?? from.card.cx, cy: p[s]?.card.cy ?? from.card.cy } };
      }
      return n;
    });
  };

  function chooseLayout(layout: LayoutMode) {
    // Entering custom mode starts from whatever is on screen.
    if (layout === 'custom' && doc.layout !== 'custom') {
      const items = pages.flatMap((p) => p.items);
      for (const i of items) if (doc.layout !== 'separate') patchCard(i.side, () => ({ cx: i.cx, cy: i.cy }));
    }
    set({ layout });
  }

  function fit() {
    const k = fitScale(doc, cards);
    for (const s of SIDES) patchCard(s, (v) => ({ width: v.card.width * k, height: v.card.height * k }));
  }
  const canFit = doc.layout !== 'custom' && over.length > 0 && fitScale(doc, cards) > 0.01;

  /** Builds the shown image from an un-enhanced one; returns null if the slot changed meanwhile. */
  async function compose(side: Side, base: LoadedImage, params: EnhanceParams | undefined) {
    const token = tokens.current[side];
    const image = params && !isNeutral(params) ? await enhanceImage(base, params) : base;
    if (token !== tokens.current[side]) { if (image !== base) image.bitmap.close(); return null; }
    return { image, enhancement: image === base ? undefined : { base, params: params! } };
  }

  function commit(side: Side, next: Slot) {
    const prev = slotsRef.current[side];
    setSlots((p) => ({ ...p, [side]: next }));
    closeSlot(prev, next);
  }

  /** New straightened (or restored) image. Keeps position, rotation and any enhancement. */
  async function replaceWorking(side: Side, base: LoadedImage, correction: Slot['correction']) {
    const prev = slotsRef.current[side];
    if (!prev) return;
    setStraightening(null);
    setLoading((l) => ({ ...l, [side]: true }));
    try {
      const made = await compose(side, base, prev.enhancement?.params);
      if (!made) return;
      const latest = slotsRef.current[side]!;
      const fresh = defaultCard(made.image.width, made.image.height);
      const card = { ...latest.card, crop: fresh.crop, width: fresh.width, height: fresh.height, lockAspect: true };
      if (correction?.shape === 'id1') {
        // Exact standard size; pixel rounding changes the ratio by well under 0.1%.
        const wide = made.image.width >= made.image.height;
        card.width = wide ? ID1.w : ID1.h;
        card.height = wide ? ID1.h : ID1.w;
      }
      commit(side, { ...made, card, correction }); // a manual change ends the "auto" state
    } catch (e) {
      if (base !== prev.correction?.original && base !== prev.enhancement?.base && base !== prev.image) base.bitmap.close();
      setErrors((x) => ({ ...x, [side]: `Could not update the image. ${e instanceof Error ? e.message : ''}` }));
    } finally {
      setLoading((l) => ({ ...l, [side]: false }));
    }
  }

  /** One click: straighten when the outline is clear, otherwise open the corner editor. */
  async function straightenNow(side: Side) {
    const slot = slotsRef.current[side];
    if (!slot) return;
    const original = slot.correction?.original ?? slot.enhancement?.base ?? slot.image;
    const token = tokens.current[side];
    setErrors((x) => ({ ...x, [side]: undefined }));
    setLoading((l) => ({ ...l, [side]: true }));
    try {
      const made = await autoStraighten(original, 'id1');
      // Replaced or removed meanwhile.
      if (token !== tokens.current[side]) { if ('image' in made) made.image.bitmap.close(); return; }
      if ('image' in made) await replaceWorking(side, made.image, { original, quad: made.quad, shape: 'id1' });
      else {
        setLoading((l) => ({ ...l, [side]: false }));
        setErrors((x) => ({ ...x, [side]: `${made.reason} Check the corners yourself.` }));
        setStraightening(side);
      }
    } catch (e) {
      if (token === tokens.current[side]) {
        setLoading((l) => ({ ...l, [side]: false }));
        setErrors((x) => ({ ...x, [side]: `Automatic straightening failed. ${e instanceof Error ? e.message : ''}` }));
      }
    }
  }

  async function applyEnhancement(side: Side, params: EnhanceParams) {
    const slot = slotsRef.current[side];
    if (!slot) return;
    setWorking(true);
    try {
      const made = await compose(side, slot.enhancement?.base ?? slot.image, params);
      // Crop, size and rotation are unchanged: enhancement keeps the picture's shape.
      if (made) {
        commit(side, { ...slotsRef.current[side]!, ...made, auto: undefined });
        lastEnhancement.remember(params);
      }
    } catch (e) {
      setErrors((x) => ({ ...x, [side]: `Enhancement failed. ${e instanceof Error ? e.message : ''}` }));
    } finally {
      setWorking(false);
      setEnhancing(null);
    }
  }

  const count = Object.keys(slots).length;
  const busy = SIDES.some((s) => loading[s]);
  const missing = SIDES.filter((s) => !slots[s]);
  const blocked = busy ? 'Wait for the image to finish loading.'
    : count === 0 ? 'Add the front and back images to export.'
    : count === 1 && !allowSingle ? `The ${missing[0]} image is missing. Add it, or allow a one-side export above.` : '';

  const slot = slots[selected];

  return (
    <div className="grid items-start gap-2 lg:grid-cols-[14rem_minmax(0,1fr)_19rem]">
      <aside className="space-y-2 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto" aria-label="Card images">
        <button type="button" className="btn-reset" onClick={() => {
          // The button is prominent now, so ask before discarding loaded images.
          if (!count || window.confirm('Reset the workspace? Both images and all settings will be cleared.')) reset();
        }}>Reset workspace</button>
        <p className="text-xs text-muted"><kbd className="font-semibold">Ctrl+V</kbd> / <kbd className="font-semibold">⌘V</kbd> pastes into front, then back.</p>
        <label className="flex gap-2 text-sm font-medium">
          <input type="checkbox" checked={autoOn} onChange={(e) => setAutoOn(e.target.checked)} /> Auto cut and enhance new images
        </label>
        <LastEnhancementToggle />
        {SIDES.map((side) => (
          <SideSlot key={side} name={title(side)} image={slots[side]?.image} selected={selected === side}
            loading={!!loading[side]} error={errors[side]} note={slots[side]?.auto?.summary} onUndo={() => showOriginal(side)} onSelect={() => setSelected(side)}
            onFile={(file) => void load(side, file)} onPaste={() => void pasteInto(side)} onRemove={() => remove(side)}
            icons={{ paste: <LuClipboardPaste aria-hidden />, browse: <LuUpload aria-hidden />, remove: <LuTrash2 aria-hidden /> }} />
        ))}
        <div className="flex flex-wrap gap-2">
          <button className="btn" disabled={!count} onClick={swap}><LuArrowLeftRight aria-hidden /> Swap sides</button>
        </div>
        {count === 1 && (
          <label className="flex gap-2 text-sm">
            <input type="checkbox" checked={allowSingle} onChange={(e) => setAllowSingle(e.target.checked)} /> Allow export with one side only
          </label>
        )}
      </aside>

      <section aria-label="Preview" className="min-w-0 space-y-2">
        {over.length > 0 && (
          <div role="alert" className="alert flex flex-wrap items-center gap-2">
            <span>The {over.join(' and ')} card{over.length > 1 ? 's cross' : ' crosses'} the {doc.layout === 'custom' ? 'page edge and will be clipped' : 'page margins and may be clipped'}.</span>
            {canFit && <button className="btn" onClick={fit}>Shrink cards to fit</button>}
          </div>
        )}
        <DocumentCanvas pages={pages} doc={doc} assets={slots} selected={selected} onSelect={setSelected}
          onMove={(s, cx, cy) => patchCard(s, () => ({ cx, cy }))} />
        <p className="text-xs text-muted">
          {pages.length} {pages.length === 1 ? 'page' : 'pages'}, {pages[0]!.width} × {pages[0]!.height} mm. The dashed blue margin line is not exported. For true size, print at 100% / “Actual size”.
        </p>
      </section>

      <aside className="space-y-2 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto" aria-label="Settings">
        <ExportPanel pages={pages} doc={doc} assets={slots} blockedReason={blocked} />
        <Panel title="Layout and page">
          <SelectField<LayoutMode> label="Layout" value={doc.layout} onChange={chooseLayout}
            options={[['horizontal', 'Side by side'], ['vertical', 'Stacked'], ['separate', 'Separate pages'], ['custom', 'Custom position']]} />
          <SelectField<PageSizeId> label="Paper size" value={doc.pageSize} onChange={(pageSize) => set({ pageSize })}
            options={[...(Object.keys(PAGE_SIZES) as (keyof typeof PAGE_SIZES)[]).map((k) => [k, PAGE_SIZES[k].label] as [PageSizeId, string]), ['custom', 'Custom']]} />
          {doc.pageSize === 'custom' ? (
            <>
              <NumberField label="Page width (mm)" value={doc.customWidth} min={CUSTOM_MIN} max={CUSTOM_MAX} onChange={(v) => set({ customWidth: v })} />
              <NumberField label="Page height (mm)" value={doc.customHeight} min={CUSTOM_MIN} max={CUSTOM_MAX} onChange={(v) => set({ customHeight: v })} />
            </>
          ) : (
            <SelectField label="Orientation" value={doc.orientation} onChange={(orientation) => set({ orientation })}
              options={[['portrait', 'Portrait'], ['landscape', 'Landscape']]} />
          )}
          <NumberField label="Margins (mm)" value={doc.margin} min={0} max={100} onChange={(margin) => set({ margin })} />
          {(doc.layout === 'horizontal' || doc.layout === 'vertical') && (
            <NumberField label="Spacing (mm)" value={doc.spacing} min={0} max={200} onChange={(spacing) => set({ spacing })} />
          )}
          {doc.layout !== 'custom' && (
            <>
              <SelectField label="Align horizontal" value={doc.alignH} onChange={(alignH) => set({ alignH })} options={[['start', 'Left'], ['center', 'Center'], ['end', 'Right']]} />
              <SelectField label="Align vertical" value={doc.alignV} onChange={(alignV) => set({ alignV })} options={[['start', 'Top'], ['center', 'Center'], ['end', 'Bottom']]} />
            </>
          )}
        </Panel>

        <Panel title={`${title(selected)} card`}>
          {!slot ? <p className="col-span-2 text-sm text-muted">Add the {selected} image to edit it.</p> : (
            <>
              <NumberField label="Width (mm)" value={slot.card.width} min={5} max={CUSTOM_MAX} step={0.1}
                onChange={(width) => patchCard(selected, (s) => withHeight(s, { width }))} />
              <NumberField label="Height (mm)" value={slot.card.height} min={5} max={CUSTOM_MAX} step={0.1}
                onChange={(height) => patchCard(selected, (s) => s.card.lockAspect
                  ? { height, width: (height * s.card.width) / s.card.height } : { height })} />
              <label className="col-span-2 flex gap-2 text-sm">
                <input type="checkbox" checked={slot.card.lockAspect}
                  onChange={(e) => patchCard(selected, (s) => withHeight(s, { lockAspect: e.target.checked }))} />
                Keep original aspect ratio
              </label>
              {!slot.card.lockAspect && <p className="col-span-2 text-xs text-muted">Unlocked: a different width-to-height ratio will stretch the image.</p>}
              <NumberField label="Rotation (°)" value={slot.card.rotation} min={0} max={359} onChange={(rotation) => patchCard(selected, () => ({ rotation }))} />
              <button className="btn self-end justify-center" onClick={() => patchCard(selected, (s) => ({ rotation: (s.card.rotation + 90) % 360 }))}><LuRotateCw aria-hidden /> Rotate 90°</button>
              {doc.layout === 'custom' && (
                <>
                  <NumberField label="Center X (mm)" value={slot.card.cx} min={0} max={CUSTOM_MAX} step={0.5} onChange={(cx) => patchCard(selected, () => ({ cx }))} />
                  <NumberField label="Center Y (mm)" value={slot.card.cy} min={0} max={CUSTOM_MAX} step={0.5} onChange={(cy) => patchCard(selected, () => ({ cy }))} />
                  <button className="btn justify-center" onClick={() => patchCard(selected, () => ({ cx: pages[0]!.width / 2 }))}>Center across</button>
                  <button className="btn justify-center" onClick={() => patchCard(selected, () => ({ cy: pages[0]!.height / 2 }))}>Center down</button>
                </>
              )}
              <button className="btn col-span-2 justify-center" disabled={loading[selected]} onClick={() => setEnhancing(selected)}>
                <LuSparkles aria-hidden /> {slot.enhancement ? 'Edit enhancement' : 'Enhance image'}
              </button>
              <button className="btn-primary col-span-2 justify-center" disabled={loading[selected]} onClick={() => void straightenNow(selected)}>
                <LuScanLine aria-hidden /> Auto straighten
              </button>
              <button className="btn col-span-2 justify-center" disabled={loading[selected]} onClick={() => setStraightening(selected)}>
                {slot.correction ? 'Edit perspective' : 'Correct perspective'} (adjust corners)
              </button>
              <button className="btn justify-center" onClick={() => setCropping(selected)}><LuCrop aria-hidden /> Crop</button>
              <button className="btn justify-center" onClick={() => patchCard(selected, (s) => {
                // Standard card width along the image's long side; height follows the ratio, so nothing stretches.
                const r = (s.image.width * s.card.crop.w) / (s.image.height * s.card.crop.h);
                const width = r >= 1 ? ID1.w : ID1.h;
                return { width, height: width / r, lockAspect: true };
              })}>ID card size</button>
              <p className="col-span-2 text-xs text-muted">ID card size sets the {ID1.w} mm or {ID1.h} mm width. For exactly {ID1.w} × {ID1.h} mm, crop to the card edges first.</p>
            </>
          )}
        </Panel>

        <Panel title="Background and borders" open={false}>
          <label className="field"><span>Background</span><input type="color" value={doc.background} onChange={(e) => set({ background: e.target.value })} /></label>
          <label className="field"><span>Border color</span><input type="color" value={doc.borderColor} onChange={(e) => set({ borderColor: e.target.value })} /></label>
          <NumberField label="Border width (mm)" value={doc.borderWidth} min={0} max={5} step={0.1} onChange={(borderWidth) => set({ borderWidth })} />
          <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" checked={doc.cutGuides} onChange={(e) => set({ cutGuides: e.target.checked })} /> Dashed cut outline</label>
        </Panel>

      </aside>

      {straightening && slots[straightening] && (() => {
        const side = straightening, s = slots[side]!;
        const original = s.correction?.original ?? s.enhancement?.base ?? s.image;
        return (
          <PerspectiveEditor image={original} initial={s.correction?.quad ?? DEFAULT_QUAD} initialShape={s.correction?.shape ?? 'id1'} autoDetect={!s.correction}
            onCancel={() => setStraightening(null)}
            onApply={(result, quad, shape) => void replaceWorking(side, result, { original, quad, shape })}
            onReset={s.correction ? () => void replaceWorking(side, original, undefined) : undefined} />
        );
      })()}

      {enhancing && slots[enhancing] && (
        <EnhanceEditor image={slots[enhancing]!.enhancement?.base ?? slots[enhancing]!.image}
          initial={slots[enhancing]!.enhancement?.params ?? NEUTRAL} busy={working}
          onCancel={() => setEnhancing(null)} onApply={(params) => void applyEnhancement(enhancing, params)} />
      )}

      {cropping && slots[cropping] && (
        <CropEditor image={slots[cropping]!.image} initial={slots[cropping]!.card.crop} onCancel={() => setCropping(null)}
          onApply={(crop) => {
            patchCard(cropping, (s) => {
              // Keep the image's scale so the crop never stretches it.
              const width = (s.card.width * crop.w) / s.card.crop.w;
              const height = (s.card.height * crop.h) / s.card.crop.h;
              return withHeight(s, { crop, width, height });
            });
            setCropping(null);
          }} />
      )}
    </div>
  );
}
