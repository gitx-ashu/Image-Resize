import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LuArrowLeft, LuArrowRight, LuDownload, LuRotateCw, LuTrash2, LuUndo2, LuX } from 'react-icons/lu';
import type { PageSizeId } from '../../types';
import { Dropzone } from '../../components/FileUploader/Dropzone';
import { NumberField, Panel, SelectField } from '../../components/PropertiesPanel/controls';
import { useDropzone } from '../../hooks/useDropzone';
import { filesFromPaste, readClipboardImage } from '../../services/clipboard';
import { download } from '../../services/exportService';
import { formatBytes, round1 } from '../../utils/units';
import { CUSTOM_MAX, CUSTOM_MIN, PAGE_SIZES } from '../id-card-merger/layout';
import { QUALITY, safeFilename, type FitMode, type PdfOrientation, type QualityId, type Turn } from '../image-to-pdf/placement';
import { Cancelled, encodeImage } from '../image-to-pdf/convert';
import { plan, type Lookup, type MergeOptions, type PageRef } from './plan';
import { buildMerged } from './buildMerged';
import { MAX_PAGES, MAX_TOTAL_BYTES, readSource, type Source } from './sources';
import { SheetCanvas } from './SheetCanvas';

const DEFAULTS: MergeOptions = {
  pageSize: 'a4', orientation: 'auto', customWidth: 210, customHeight: 297, margin: 10, mode: 'fit',
  pdfSizing: 'keep', imagesPerSheet: 1, spacing: 5,
};
const UNDO_LIMIT = 50;
let lastPage = 0;

export function DocumentMerger({ active }: { active: boolean }) {
  const [sources, setSources] = useState<Map<string, Source>>(new Map());
  const [{ pages, past }, setList] = useState<{ pages: PageRef[]; past: PageRef[][] }>({ pages: [], past: [] });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [options, setOptions] = useState(DEFAULTS);
  const [background, setBackground] = useState('#ffffff');
  const [qualityId, setQualityId] = useState<Exclude<QualityId, 'custom'>>('high');
  const [name, setName] = useState('');
  const [tab, setTab] = useState<'arrange' | 'output'>('arrange');
  const [errors, setErrors] = useState<string[]>([]);
  const [adding, setAdding] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [message, setMessage] = useState<{ error: boolean; text: string; warnings?: string[] } | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const generation = useRef(0);
  const totals = useRef({ pages: 0, bytes: 0 });
  const cancel = useRef(false);
  const exporting = progress !== null;
  totals.current = { pages: pages.length, bytes: [...sources.values()].reduce((n, s) => n + s.file.size, 0) };

  const set = (patch: Partial<MergeOptions>) => setOptions((o) => ({ ...o, ...patch }));
  /** Changes the page list and records one undo step. */
  const change = (fn: (p: PageRef[]) => PageRef[]) => {
    setMessage(null);
    setList((l) => ({ pages: fn(l.pages), past: [...l.past, l.pages].slice(-UNDO_LIMIT) }));
  };
  const undo = () => {
    setSelected(new Set());
    setList((l) => (l.past.length ? { pages: l.past[l.past.length - 1]!, past: l.past.slice(0, -1) } : l));
  };

  const addFiles = useCallback((files: File[]) => {
    const gen = generation.current;
    if (files.length) { setErrors([]); setMessage(null); }
    files.forEach((file, n) => {
      queue.current = queue.current.then(async () => {
        if (gen !== generation.current) return;
        setAdding(`Adding ${n + 1} of ${files.length}: ${file.name}`);
        try {
          if (totals.current.bytes + file.size > MAX_TOTAL_BYTES) throw new Error(`"${file.name}" was not added: all files together are limited to ${MAX_TOTAL_BYTES / 1048576} MB.`);
          const source = await readSource(file);
          if (gen !== generation.current) { source.close(); return; }
          if (totals.current.pages + source.pages.length > MAX_PAGES) {
            source.close();
            throw new Error(`"${file.name}" was not added: the limit is ${MAX_PAGES} pages.`);
          }
          totals.current = { pages: totals.current.pages + source.pages.length, bytes: totals.current.bytes + file.size };
          const refs = source.pages.map((_, index) => ({ id: `pg${++lastPage}`, sourceId: source.id, index, turn: 0 as Turn }));
          setSources((m) => new Map(m).set(source.id, source));
          // Adding files is not an undo step; earlier steps keep the new pages too.
          setList((l) => ({ pages: [...l.pages, ...refs], past: l.past.map((p) => [...p, ...refs]) }));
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

  /** Frees the file. Its pages leave the list and the undo steps. */
  function removeFile(source: Source) {
    const strip = (p: PageRef[]) => p.filter((r) => r.sourceId !== source.id);
    setList((l) => ({ pages: strip(l.pages), past: l.past.map(strip) }));
    setSources((m) => { const n = new Map(m); n.delete(source.id); return n; });
    setSelected(new Set());
    setMessage(null);
    source.close();
  }

  function reset() {
    if (sources.size && !window.confirm('Reset the merger? All files, pages and settings will be cleared.')) return;
    generation.current++;
    sources.forEach((s) => s.close());
    totals.current = { pages: 0, bytes: 0 };
    setSources(new Map());
    setList({ pages: [], past: [] });
    setSelected(new Set());
    setOptions(DEFAULTS);
    setBackground('#ffffff');
    setQualityId('high');
    setName('');
    setTab('arrange');
    setErrors([]);
    setAdding('');
    setMessage(null);
  }

  const lookup = useCallback<Lookup>((ref) => {
    const s = sources.get(ref.sourceId)!;
    return { ...s.pages[ref.index]!, kind: s.kind };
  }, [sources]);

  // Drop refs to removed files in the same render, before the lookup can see them.
  const livePages = useMemo(() => pages.filter((p) => sources.has(p.sourceId)), [pages, sources]);
  const sheets = useMemo(() => plan(livePages, lookup, options), [livePages, lookup, options]);
  /** One card per page for arranging, shown at the page's own shape. */
  const tiles = useMemo(() => plan(livePages, lookup, { ...DEFAULTS, pageSize: 'a4', margin: 0 }), [livePages, lookup]);

  const chosen = new Set(livePages.filter((p) => selected.has(p.id)).map((p) => p.id));
  const rotate = (ids: Set<string>) => change((p) => p.map((r) => (ids.has(r.id) ? { ...r, turn: ((r.turn + 90) % 360) as Turn } : r)));
  const remove = (ids: Set<string>) => { change((p) => p.filter((r) => !ids.has(r.id))); setSelected(new Set()); };
  const moveTo = (id: string, to: number) => change((p) => {
    const from = p.findIndex((r) => r.id === id);
    if (from < 0 || to < 0 || to >= p.length || from === to) return p;
    const next = [...p];
    next.splice(to, 0, ...next.splice(from, 1));
    return next;
  });

  const list = [...sources.values()];
  const hasImages = livePages.some((p) => sources.get(p.sourceId)!.kind === 'image');
  const hasPdf = livePages.some((p) => sources.get(p.sourceId)!.kind === 'pdf');
  const paperUsed = hasImages || options.pdfSizing === 'paper';
  const defaultName = list.length === 1 ? `${list[0]!.file.name.replace(/\.[^.]+$/, '')}-edited` : 'merged-document';

  async function merge() {
    cancel.current = false;
    setMessage(null);
    setProgress(0);
    try {
      const quality = QUALITY[qualityId];
      const { bytes, warnings } = await buildMerged(sheets, {
        kind: (ref) => sources.get(ref.sourceId)!.kind,
        pdfBytes: (id) => sources.get(id)!.file.arrayBuffer(),
        image: (item) => encodeImage(sources.get(item.ref.sourceId)!.file, item.crop, item.width, item.height, background, quality),
        name: (id) => sources.get(id)!.file.name,
      }, background, setProgress, () => cancel.current);
      const blob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
      const filename = safeFilename(name.trim() || defaultName, 'merged-document');
      download({ blob, filename });
      setMessage({ error: false, warnings, text: `Download started: ${filename} (${sheets.length} ${sheets.length === 1 ? 'page' : 'pages'}, ${formatBytes(blob.size)})` });
    } catch (e) {
      setMessage(e instanceof Cancelled
        ? { error: false, text: 'Merge cancelled. Nothing was downloaded.' }
        : { error: true, text: `Merge failed. ${e instanceof Error ? e.message : ''} The file may use unsupported PDF features, or memory may be low. Remove it or try fewer pages.` });
    } finally {
      setProgress(null);
    }
  }

  const sizeLabel = (w: number, h: number) => `${round1(w)} × ${round1(h)} mm`;

  return (
    <div className="grid items-start gap-2 lg:grid-cols-[16rem_minmax(0,1fr)_18rem]">
      <aside className="space-y-2 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto" aria-label="Files">
        <button type="button" className="btn-reset" disabled={exporting} onClick={reset}>Reset merger</button>
        <fieldset disabled={exporting} className="card space-y-2 p-2">
          <Dropzone label="Add files" hint="PDF up to 100 MB; JPG, PNG up to 25 MB. Ctrl+V pastes images." accept=".pdf,.jpg,.jpeg,.png" multiple onFiles={addFiles} />
          <button type="button" className="btn w-full justify-center" onClick={pasteButton}>Paste image</button>
          {adding && <p role="status" className="text-sm break-words">{adding}</p>}
          {errors.length > 0 && (
            <div role="alert" className="alert">
              {errors.map((m, i) => <p key={i}>{m}</p>)}
              <button type="button" className="underline" onClick={() => setErrors([])}>Dismiss</button>
            </div>
          )}
        </fieldset>
        <ul className="space-y-1">
          {list.map((s) => (
            <li key={s.id} data-file className="card p-2 text-xs">
              <div className="flex items-center gap-1">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{s.file.name}</span>
                  <span className="text-muted">{s.kind === 'pdf' ? 'PDF' : 'Image'} · {formatBytes(s.file.size)} · {s.pages.length} {s.pages.length === 1 ? 'page' : 'pages'}</span>
                </span>
                <button type="button" className="btn" disabled={exporting} aria-label={`Remove file ${s.file.name}`} onClick={() => removeFile(s)}><LuX /></button>
              </div>
              {s.notes.map((n) => <p key={n} className="mt-1 text-amber-800">{n}</p>)}
            </li>
          ))}
        </ul>
        {list.length > 0 && <p className="text-xs text-muted">Removing a file here frees it and can’t be undone.</p>}
      </aside>

      <section aria-label="Pages" {...drop.props} className={`card min-w-0 lg:order-none ${livePages.length ? 'order-first' : ''} ${drop.over ? 'ring-2 ring-accent' : ''}`}>
        <div className="flex flex-wrap items-center gap-1 border-b border-line p-1 text-sm">
          {([['arrange', `Arrange pages (${livePages.length})`], ['output', `Output preview (${sheets.length})`]] as const).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}
              className={`rounded-md px-2 py-1.5 ${tab === id ? 'bg-accent/10 font-semibold text-accent' : 'text-muted'}`}>{label}</button>
          ))}
          {tab === 'arrange' && (
            <fieldset disabled={exporting} className="ml-auto flex flex-wrap gap-1">
              <button type="button" className="btn" disabled={!past.length} onClick={undo}><LuUndo2 aria-hidden /> Undo</button>
              <button type="button" className="btn" disabled={!livePages.length} onClick={() => setSelected(chosen.size === livePages.length ? new Set() : new Set(livePages.map((p) => p.id)))}>
                {chosen.size && chosen.size === livePages.length ? 'Select none' : 'Select all'}
              </button>
              <button type="button" className="btn" disabled={!chosen.size} onClick={() => rotate(chosen)}><LuRotateCw aria-hidden /> Rotate ({chosen.size})</button>
              <button type="button" className="btn" disabled={!chosen.size} onClick={() => remove(chosen)}><LuTrash2 aria-hidden /> Delete ({chosen.size})</button>
            </fieldset>
          )}
        </div>
        <div className="max-h-[60vh] min-h-48 overflow-auto bg-canvas p-2 lg:h-[calc(100vh-11rem)] lg:max-h-none">
          {!livePages.length && <p className="pt-12 text-center text-sm text-muted">Add PDFs and images, or drop them here.</p>}
          {tab === 'arrange' ? (
            <ol className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-2">
              {tiles.map((tile, i) => {
                const ref = tile.items[0]!.ref, s = sources.get(ref.sourceId)!;
                const label = `${s.file.name}, page ${ref.index + 1}`;
                return (
                  <li key={ref.id} data-page={label} draggable={!exporting} onDragStart={() => setDrag(ref.id)} onDragEnd={() => setDrag(null)}
                    onDragOver={(e) => { if (drag) e.preventDefault(); }}
                    onDrop={(e) => { if (drag) { e.preventDefault(); e.stopPropagation(); moveTo(drag, i); } }}
                    className={`card flex flex-col items-center gap-1 p-1.5 ${chosen.has(ref.id) ? 'ring-2 ring-accent' : ''}`}>
                    <div className="flex h-44 cursor-grab items-center"><SheetCanvas sheet={tile} sources={sources} background="#ffffff" label={label} /></div>
                    <label className="flex w-full items-center gap-1 text-xs">
                      <input type="checkbox" disabled={exporting} aria-label={`Select ${label}`} checked={chosen.has(ref.id)}
                        onChange={() => setSelected((x) => { const n = new Set(x); if (n.has(ref.id)) n.delete(ref.id); else n.add(ref.id); return n; })} />
                      <span className="min-w-0 truncate">{i + 1}. {s.file.name}{s.kind === 'pdf' ? ` p.${ref.index + 1}` : ''}</span>
                    </label>
                    <fieldset disabled={exporting} className="flex gap-1">
                      <button type="button" className="btn" aria-label={`Move earlier: ${label}`} disabled={i === 0} onClick={() => moveTo(ref.id, i - 1)}><LuArrowLeft /></button>
                      <button type="button" className="btn" aria-label={`Move later: ${label}`} disabled={i === tiles.length - 1} onClick={() => moveTo(ref.id, i + 1)}><LuArrowRight /></button>
                      <button type="button" className="btn" aria-label={`Rotate: ${label}`} onClick={() => rotate(new Set([ref.id]))}><LuRotateCw /></button>
                      <button type="button" className="btn" aria-label={`Delete: ${label}`} onClick={() => remove(new Set([ref.id]))}><LuTrash2 /></button>
                    </fieldset>
                  </li>
                );
              })}
            </ol>
          ) : (
            <ol className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-3">
              {sheets.map((sheet, i) => (
                <li key={sheet.items.map((x) => x.ref.id).join()} className="flex flex-col items-center gap-1">
                  <SheetCanvas sheet={sheet} sources={sources} background={background} label={`Output page ${i + 1}`} />
                  <span className="text-center text-xs text-muted">Page {i + 1} · {sizeLabel(sheet.layout.width, sheet.layout.height)}{sheet.type === 'copy' ? ' · original' : ''}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </section>

      <aside className="space-y-2 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto" aria-label="Merge settings">
        <Panel title="Create PDF">
          <label className="field col-span-2"><span>File name</span><input type="text" value={name} placeholder={defaultName} disabled={exporting} onChange={(e) => setName(e.target.value)} /></label>
          <div className="col-span-2">
            <button type="button" className="btn-primary w-full justify-center" disabled={!livePages.length || !!adding || exporting} onClick={merge}>
              <LuDownload aria-hidden /> Merge to PDF
            </button>
            {!livePages.length && <p className="mt-2 text-xs text-muted">Add at least one file.</p>}
            {exporting && (
              <>
                <progress aria-label="Merge progress" className="mt-2 w-full" value={progress} max={1} />
                <button type="button" className="btn w-full justify-center" onClick={() => { cancel.current = true; }}>Cancel merge</button>
              </>
            )}
            {message && (
              <div role={message.error ? 'alert' : 'status'} className={`mt-2 text-sm break-words ${message.error ? 'alert' : ''}`}>
                <p>{message.text}</p>
                {message.warnings?.map((w) => <p key={w} className="mt-1 text-xs text-amber-800">{w}</p>)}
              </div>
            )}
            <p className="mt-2 text-xs text-muted">Bookmarks, internal page links, form filling and digital signatures are not preserved. Deleting pages is not secure redaction.</p>
          </div>
        </Panel>
        <fieldset disabled={exporting} className="space-y-2">
          {hasPdf && (
            <Panel title="PDF pages">
              <div className="col-span-2">
                <SelectField<MergeOptions['pdfSizing']> label="Page size" value={options.pdfSizing} onChange={(pdfSizing) => set({ pdfSizing })}
                  options={[['keep', 'Keep original size'], ['paper', 'Scale onto chosen paper']]} />
              </div>
            </Panel>
          )}
          <Panel title="Paper and images">
            {!paperUsed && <p className="col-span-2 text-xs text-muted">These apply to images, and to PDF pages scaled onto paper.</p>}
            <SelectField<PageSizeId> label="Paper size" value={options.pageSize} onChange={(pageSize) => set({ pageSize })}
              options={[...(Object.keys(PAGE_SIZES) as (keyof typeof PAGE_SIZES)[]).map((k) => [k, PAGE_SIZES[k].label] as [PageSizeId, string]), ['custom', 'Custom']]} />
            {options.pageSize === 'custom' ? (
              <>
                <NumberField label="Page width (mm)" value={options.customWidth} min={CUSTOM_MIN} max={CUSTOM_MAX} onChange={(customWidth) => set({ customWidth })} />
                <NumberField label="Page height (mm)" value={options.customHeight} min={CUSTOM_MIN} max={CUSTOM_MAX} onChange={(customHeight) => set({ customHeight })} />
              </>
            ) : (
              <SelectField<PdfOrientation> label="Orientation" value={options.orientation} onChange={(orientation) => set({ orientation })}
                options={[['auto', 'Auto'], ['portrait', 'Portrait'], ['landscape', 'Landscape']]} />
            )}
            <div className="col-span-2">
              <SelectField label="Images per page" value={String(options.imagesPerSheet)} onChange={(v) => set({ imagesPerSheet: Number(v) as MergeOptions['imagesPerSheet'] })}
                options={[['1', '1 (separate pages)'], ['2', '2 sharing a page'], ['4', '4 sharing a page'], ['6', '6 sharing a page']]} />
            </div>
            {options.imagesPerSheet > 1 && <p className="col-span-2 text-xs text-muted">Only images next to each other in the page order share a page. Auto orientation is portrait.</p>}
            <div className="col-span-2">
              <SelectField<FitMode> label="Image placement" value={options.mode} onChange={(mode) => set({ mode })}
                options={[['fit', 'Fit: whole image'], ['fill', 'Fill: trim edges'], ['stretch', 'Stretch: changes ratio']]} />
            </div>
            <NumberField label="Margins (mm)" value={options.margin} min={0} max={100} onChange={(margin) => set({ margin })} />
            {options.imagesPerSheet > 1 && <NumberField label="Spacing (mm)" value={options.spacing} min={0} max={50} onChange={(spacing) => set({ spacing })} />}
            <label className="field"><span>Background</span><input type="color" value={background} onChange={(e) => setBackground(e.target.value)} /></label>
            <div className="col-span-2">
              <SelectField<Exclude<QualityId, 'custom'>> label="Image quality" value={qualityId} onChange={setQualityId}
                options={(Object.keys(QUALITY) as (keyof typeof QUALITY)[]).map((k) => [k, QUALITY[k].label])} />
            </div>
          </Panel>
        </fieldset>
      </aside>
    </div>
  );
}
