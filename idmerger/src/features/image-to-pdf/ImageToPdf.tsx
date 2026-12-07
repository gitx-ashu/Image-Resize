import { useCallback, useEffect, useRef, useState } from 'react';
import { LuArrowDown, LuArrowUp, LuDownload, LuGripVertical, LuRotateCw, LuX } from 'react-icons/lu';
import type { LoadedImage, PageSizeId } from '../../types';
import { Dropzone } from '../../components/FileUploader/Dropzone';
import { NumberField, Panel, SelectField } from '../../components/PropertiesPanel/controls';
import { useDropzone } from '../../hooks/useDropzone';
import { context2d, createCanvas, loadImage, releaseCanvas } from '../../services/imageService';
import { filesFromPaste, readClipboardImage } from '../../services/clipboard';
import { renderPage } from '../../services/renderPage';
import { download } from '../../services/exportService';
import { formatBytes } from '../../utils/units';
import { CUSTOM_MAX, CUSTOM_MIN, PAGE_SIZES } from '../id-card-merger/layout';
import { QUALITY, pageFor, placeImage, safeFilename, usableMargin, type FitMode, type PageOptions, type PdfOrientation, type QualityId, type Turn } from './placement';
import { Cancelled, imagesToPdf, type Source } from './convert';
import type { DocSettings } from '../../types';

const MAX_IMAGES = 100;
const PREVIEW_PX = 600;

/** The full photo is not kept decoded: only this small preview. */
interface Entry extends Source { preview: LoadedImage }

const DEFAULT_PAGE: PageOptions = { pageSize: 'a4', orientation: 'auto', customWidth: 210, customHeight: 297, margin: 10, mode: 'fit' };

let lastId = 0;
async function readEntry(file: File): Promise<Entry> {
  const full = await loadImage(file);
  try {
    const k = Math.min(1, PREVIEW_PX / Math.max(full.width, full.height));
    const c = createCanvas(full.width * k, full.height * k);
    context2d(c).drawImage(full.bitmap, 0, 0, c.width, c.height);
    const bitmap = await createImageBitmap(c);
    const preview = { ...full, bitmap, width: c.width, height: c.height };
    releaseCanvas(c);
    return { id: `img${++lastId}`, file, width: full.width, height: full.height, rotation: 0, preview };
  } finally {
    full.bitmap.close();
  }
}

function PagePreview({ entry, options, background }: { entry: Entry; options: PageOptions; background: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const { layout, crop } = placeImage(options, entry);
    const k = 360 / Math.max(layout.width, layout.height);
    el.width = Math.round(layout.width * k);
    el.height = Math.round(layout.height * k);
    const item = layout.items[0]!;
    renderPage(context2d(el), layout, { background, borderWidth: 0, cutGuides: false } as DocSettings,
      { [entry.id]: { image: entry.preview, card: { width: item.width, height: item.height, crop } } }, el.width / layout.width);
  }, [entry, options, background]);
  return <canvas ref={ref} data-testid="pdf-page" className="max-h-56 max-w-full shadow ring-1 ring-black/15" />;
}

export function ImageToPdf({ active }: { active: boolean }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [options, setOptions] = useState(DEFAULT_PAGE);
  const [background, setBackground] = useState('#ffffff');
  const [qualityId, setQualityId] = useState<QualityId>('high');
  const [custom, setCustom] = useState({ dpi: 200, jpeg: 85 });
  const [name, setName] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [adding, setAdding] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const generation = useRef(0);
  const count = useRef(0);
  const cancel = useRef(false);
  count.current = entries.length;
  const exporting = progress !== null;

  const set = (patch: Partial<PageOptions>) => setOptions((o) => ({ ...o, ...patch }));

  // One file at a time, in the order chosen.
  const addFiles = useCallback((files: File[]) => {
    const gen = generation.current;
    if (files.length) { setErrors([]); setMessage(null); }
    files.forEach((file, n) => {
      queue.current = queue.current.then(async () => {
        if (gen !== generation.current) return;
        if (count.current >= MAX_IMAGES) {
          setErrors((x) => [...x, `"${file.name}" was not added: the limit is ${MAX_IMAGES} images per PDF.`]);
          return;
        }
        setAdding(`Adding ${n + 1} of ${files.length}…`);
        try {
          const entry = await readEntry(file);
          if (gen !== generation.current) { entry.preview.bitmap.close(); return; }
          count.current++;
          setEntries((p) => [...p, entry]);
        } catch (e) {
          setErrors((x) => [...x, e instanceof Error ? e.message : `"${file.name}" could not be added.`]);
        }
        setAdding('');
        await new Promise((r) => setTimeout(r, 0));
      });
    });
  }, []);
  const drop = useDropzone((f) => { if (!exporting) addFiles(f); });

  useEffect(() => {
    if (!active) return;
    const onPaste = (e: ClipboardEvent) => {
      const files = filesFromPaste(e.clipboardData);
      if (!files.length) return;
      e.preventDefault();
      if (!exporting) addFiles(files);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [active, addFiles, exporting]);

  async function pasteButton() {
    try { addFiles([await readClipboardImage()]); }
    catch (e) { setErrors([e instanceof Error ? e.message : 'Paste failed.']); }
  }

  function remove(entry: Entry) {
    setEntries((p) => p.filter((x) => x.id !== entry.id));
    entry.preview.bitmap.close();
  }
  function clearAll() {
    generation.current++;
    entries.forEach((e) => e.preview.bitmap.close());
    count.current = 0;
    setEntries([]);
    setErrors([]);
    setAdding('');
    setMessage(null);
  }
  function reset() {
    if (entries.length && !window.confirm('Reset the converter? All images and settings will be cleared.')) return;
    clearAll();
    setOptions(DEFAULT_PAGE);
    setBackground('#ffffff');
    setQualityId('high');
    setName('');
  }
  const move = (from: number, to: number) => setEntries((p) => {
    if (to < 0 || to >= p.length || from === to) return p;
    const next = [...p];
    next.splice(to, 0, ...next.splice(from, 1));
    return next;
  });
  const rotate = (id: string) => setEntries((p) => p.map((e) => (e.id === id ? { ...e, rotation: ((e.rotation + 90) % 360) as Turn } : e)));

  const quality = qualityId === 'custom' ? { dpi: custom.dpi, jpeg: custom.jpeg / 100 } : QUALITY[qualityId];
  const defaultName = entries[0] ? entries[0].file.name.replace(/\.[^.]+$/, '') + (entries.length > 1 ? ` and ${entries.length - 1} more` : '') : 'images';
  const marginLimited = entries.some((e) => usableMargin(options.margin, pageFor(options, e)) < options.margin);

  async function convert() {
    cancel.current = false;
    setMessage(null);
    setProgress(0);
    try {
      const bytes = await imagesToPdf(entries, options, background, quality, setProgress, () => cancel.current);
      const blob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
      const filename = safeFilename(name.trim() || defaultName);
      download({ blob, filename });
      setMessage({ error: false, text: `Download started: ${filename} (${entries.length} ${entries.length === 1 ? 'page' : 'pages'}, ${formatBytes(blob.size)})` });
    } catch (e) {
      setMessage(e instanceof Cancelled
        ? { error: false, text: 'Conversion cancelled. Nothing was downloaded.' }
        : { error: true, text: `Conversion failed. ${e instanceof Error ? e.message : ''} Try a smaller quality setting or fewer images.` });
    } finally {
      setProgress(null);
    }
  }

  return (
    <div className="grid items-start gap-2 lg:grid-cols-[18rem_minmax(0,1fr)_17rem]">
      <aside className="space-y-2 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto" aria-label="Images">
        <button type="button" className="btn-reset" disabled={exporting} onClick={reset}>Reset converter</button>
        <fieldset disabled={exporting} className="card space-y-2 p-2">
          <Dropzone label="Add images" hint="JPG, JPEG, PNG up to 25 MB each. Or press Ctrl+V." accept=".jpg,.jpeg,.png" multiple onFiles={addFiles} />
          <button type="button" className="btn w-full justify-center" onClick={pasteButton}>Paste from clipboard</button>
          {adding && <p role="status" className="text-sm">{adding}</p>}
          {errors.length > 0 && (
            <div role="alert" className="alert">
              {errors.map((m, i) => <p key={i}>{m}</p>)}
              <button type="button" className="underline" onClick={() => setErrors([])}>Dismiss</button>
            </div>
          )}
        </fieldset>
        {entries.length > 0 && (
          <fieldset disabled={exporting} className="space-y-1">
            <ol className="space-y-1">
              {entries.map((e, i) => (
                <li key={e.id} data-entry draggable={!exporting} onDragStart={() => setDrag(i)} onDragEnd={() => setDrag(null)}
                  onDragOver={(ev) => { if (drag !== null) ev.preventDefault(); }}
                  onDrop={(ev) => { if (drag !== null) { ev.preventDefault(); move(drag, i); } }}
                  className="card p-1.5">
                  <div className="flex items-center gap-1 text-xs">
                    <LuGripVertical aria-hidden className="shrink-0 cursor-grab text-muted" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{i + 1}. {e.file.name}</span>
                      <span className="text-muted">{e.width} × {e.height} · {formatBytes(e.file.size)}</span>
                    </span>
                  </div>
                  <div className="mt-1 flex justify-end gap-1">
                    <button type="button" className="btn" aria-label={`Move ${e.file.name} up`} disabled={i === 0} onClick={() => move(i, i - 1)}><LuArrowUp /></button>
                    <button type="button" className="btn" aria-label={`Move ${e.file.name} down`} disabled={i === entries.length - 1} onClick={() => move(i, i + 1)}><LuArrowDown /></button>
                    <button type="button" className="btn" aria-label={`Rotate ${e.file.name}`} onClick={() => rotate(e.id)}><LuRotateCw /></button>
                    <button type="button" className="btn" aria-label={`Remove ${e.file.name}`} onClick={() => remove(e)}><LuX /></button>
                  </div>
                </li>
              ))}
            </ol>
            <button type="button" className="btn" onClick={clearAll}>Clear all images</button>
          </fieldset>
        )}
      </aside>

      {/* First on phones, so the result is visible without scrolling past the file list. */}
      <section aria-label="PDF preview" {...drop.props} className={`card min-w-0 lg:order-none ${entries.length ? 'order-first' : ''} ${drop.over ? 'ring-2 ring-accent' : ''}`}>
        <h2 className="border-b border-line px-3 py-1.5 text-sm font-semibold">PDF preview: {entries.length} {entries.length === 1 ? 'page' : 'pages'}</h2>
        <div className="max-h-[55vh] min-h-48 overflow-auto bg-canvas p-3 lg:h-[calc(100vh-11rem)] lg:max-h-none">
          {!entries.length && <p className="pt-12 text-center text-sm text-muted">Add images, drop them here, or press Ctrl+V. Each image becomes one page.</p>}
          <ol className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-3">
            {entries.map((e, i) => {
              const p = pageFor(options, e);
              return (
                <li key={e.id} className="flex flex-col items-center gap-1">
                  <PagePreview entry={e} options={options} background={background} />
                  <span className="text-xs text-muted">Page {i + 1} · {p.width} × {p.height} mm</span>
                </li>
              );
            })}
          </ol>
        </div>
      </section>

      <aside className="space-y-2 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto" aria-label="PDF settings">
        <Panel title="Create PDF">
          <label className="field col-span-2"><span>File name</span><input type="text" value={name} placeholder={defaultName} disabled={exporting} onChange={(e) => setName(e.target.value)} /></label>
          <div className="col-span-2">
            <button type="button" className="btn-primary w-full justify-center" disabled={!entries.length || !!adding || exporting} onClick={convert}>
              <LuDownload aria-hidden /> Convert to PDF
            </button>
            {!entries.length && <p className="mt-2 text-xs text-muted">Add at least one image.</p>}
            {exporting && (
              <>
                <progress aria-label="Conversion progress" className="mt-2 w-full" value={progress} max={1} />
                <button type="button" className="btn w-full justify-center" onClick={() => { cancel.current = true; }}>Cancel conversion</button>
              </>
            )}
            {message && <p role={message.error ? 'alert' : 'status'} className={`mt-2 text-sm break-words ${message.error ? 'alert' : ''}`}>{message.text}</p>}
          </div>
        </Panel>
        <fieldset disabled={exporting} className="space-y-2">
          <Panel title="Page">
            <SelectField<PageSizeId> label="Paper size" value={options.pageSize} onChange={(pageSize) => set({ pageSize })}
              options={[...(Object.keys(PAGE_SIZES) as (keyof typeof PAGE_SIZES)[]).map((k) => [k, PAGE_SIZES[k].label] as [PageSizeId, string]), ['custom', 'Custom']]} />
            {options.pageSize === 'custom' ? (
              <>
                <NumberField label="Page width (mm)" value={options.customWidth} min={CUSTOM_MIN} max={CUSTOM_MAX} onChange={(customWidth) => set({ customWidth })} />
                <NumberField label="Page height (mm)" value={options.customHeight} min={CUSTOM_MIN} max={CUSTOM_MAX} onChange={(customHeight) => set({ customHeight })} />
              </>
            ) : (
              <SelectField<PdfOrientation> label="Orientation" value={options.orientation} onChange={(orientation) => set({ orientation })}
                options={[['auto', 'Auto (match image)'], ['portrait', 'Portrait'], ['landscape', 'Landscape']]} />
            )}
            <div className="col-span-2">
              <SelectField<FitMode> label="Image placement" value={options.mode} onChange={(mode) => set({ mode })}
                options={[['fit', 'Fit: whole image, keep ratio'], ['fill', 'Fill: keep ratio, trim edges'], ['stretch', 'Stretch: changes ratio']]} />
            </div>
            {options.mode !== 'fit' && <p className="col-span-2 text-xs text-muted">{options.mode === 'fill' ? 'Edges that do not fit are cut off equally. Check the preview.' : 'The image will be distorted unless its shape matches the page.'}</p>}
            <NumberField label="Margins (mm)" value={options.margin} min={0} max={100} onChange={(margin) => set({ margin })} />
            <label className="field"><span>Background</span><input type="color" value={background} onChange={(e) => setBackground(e.target.value)} /></label>
            {marginLimited && <p className="col-span-2 text-xs text-muted">The margin is reduced on small pages so the image stays visible.</p>}
          </Panel>
          <Panel title="Image quality">
            <div className="col-span-2">
              <SelectField<QualityId> label="Quality" value={qualityId} onChange={setQualityId}
                options={[...(Object.keys(QUALITY) as (keyof typeof QUALITY)[]).map((k) => [k, QUALITY[k].label] as [QualityId, string]), ['custom', 'Custom']]} />
            </div>
            {qualityId === 'custom' && (
              <>
                <NumberField label="Resolution (DPI)" value={custom.dpi} min={72} max={600} onChange={(dpi) => setCustom((c) => ({ ...c, dpi }))} />
                <NumberField label="JPEG quality (%)" value={custom.jpeg} min={30} max={100} onChange={(jpeg) => setCustom((c) => ({ ...c, jpeg }))} />
              </>
            )}
            <p className="col-span-2 text-xs text-muted">Images are never enlarged. PNGs stay lossless at 300 DPI or more.</p>
          </Panel>
        </fieldset>
      </aside>
    </div>
  );
}
