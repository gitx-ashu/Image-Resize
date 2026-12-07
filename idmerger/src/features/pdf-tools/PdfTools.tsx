import { useCallback, useMemo, useRef, useState } from 'react';
import { LuArrowLeft, LuArrowRight, LuDownload, LuEye, LuRotateCw, LuTrash2, LuUndo2 } from 'react-icons/lu';
import { Dropzone } from '../../components/FileUploader/Dropzone';
import { NumberField, Panel, SelectField } from '../../components/PropertiesPanel/controls';
import { useDropzone } from '../../hooks/useDropzone';
import { download } from '../../services/exportService';
import { formatBytes } from '../../utils/units';
import { safeFilename, type Turn } from '../image-to-pdf/placement';
import { Cancelled } from '../image-to-pdf/convert';
import { plan, type MergeOptions, type PageRef } from '../document-merger/plan';
import { readSource, type Source } from '../document-merger/sources';
import { SheetCanvas } from '../document-merger/SheetCanvas';
import { buildImages, buildPdfs, type Job, type Output } from './outputs';
import { everyN, parseRanges, partLabel, MAX_PARTS } from './split';
import { PageViewer } from './PageViewer';

export type PdfTool = 'organize' | 'split' | 'images';
const TOOLS: [PdfTool, string][] = [['organize', 'Organize & extract'], ['split', 'Split'], ['images', 'PDF to image']];
const TILE: MergeOptions = {
  pageSize: 'a4', orientation: 'auto', customWidth: 210, customHeight: 297, margin: 0, mode: 'fit',
  pdfSizing: 'paper', imagesPerSheet: 1, spacing: 0,
};
const UNDO_LIMIT = 50;
let lastPage = 0;

export function PdfTools({ tool, setTool }: { tool: PdfTool; setTool: (t: PdfTool) => void }) {
  const [source, setSource] = useState<Source | null>(null);
  const [{ pages, past }, setList] = useState<{ pages: PageRef[]; past: PageRef[][] }>({ pages: [], past: [] });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<string[]>([]);
  const [opening, setOpening] = useState('');
  const [name, setName] = useState('');
  const [splitMode, setSplitMode] = useState<'ranges' | 'every' | 'each'>('ranges');
  const [ranges, setRanges] = useState('');
  const [perFile, setPerFile] = useState(2);
  const [format, setFormat] = useState<'jpg' | 'png'>('png');
  const [dpi, setDpi] = useState('150');
  const [quality, setQuality] = useState(90);
  const [which, setWhich] = useState<'all' | 'selected'>('all');
  const [progress, setProgress] = useState<number | null>(null);
  const [message, setMessage] = useState<{ error: boolean; text: string; warnings?: string[] } | null>(null);
  const [viewing, setViewing] = useState<number | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const cancel = useRef(false);
  const latest = useRef(0);
  const working = progress !== null;

  const change = (fn: (p: PageRef[]) => PageRef[]) => {
    setMessage(null);
    setList((l) => ({ pages: fn(l.pages), past: [...l.past, l.pages].slice(-UNDO_LIMIT) }));
  };
  const undo = () => {
    setSelected(new Set());
    setList((l) => (l.past.length ? { pages: l.past[l.past.length - 1]!, past: l.past.slice(0, -1) } : l));
  };
  const clear = () => {
    source?.close();
    setSource(null);
    setList({ pages: [], past: [] });
    setSelected(new Set());
    setName('');
    setRanges('');
    setWhich('all');
    setMessage(null);
    setViewing(null);
  };

  async function open(files: File[]) {
    const file = files[0];
    if (!file || working) return;
    if (source && past.length && !window.confirm('Open another PDF? Your page changes will be lost.')) return;
    const mine = ++latest.current;
    setErrors(files.length > 1 ? ['These tools work on one PDF at a time, so only the first file was opened. Use the Merger to combine files.'] : []);
    setOpening(`Opening ${file.name}`);
    try {
      const next = await readSource(file);
      if (mine !== latest.current) { next.close(); return; }
      if (next.kind !== 'pdf') {
        next.close();
        throw new Error(`"${file.name}" is not a PDF. Use Image to PDF for pictures.`);
      }
      clear();
      setSource(next);
      setList({ pages: next.pages.map((_, index) => ({ id: `pt${++lastPage}`, sourceId: next.id, index, turn: 0 as Turn })), past: [] });
    } catch (e) {
      if (mine === latest.current) setErrors((x) => [...x, e instanceof Error ? e.message : 'The file could not be opened.']);
    }
    if (mine === latest.current) setOpening('');
  }
  const drop = useDropzone((f) => void open(f));

  function reset() {
    if (source && !window.confirm('Reset PDF tools? The file, page changes and settings will be cleared.')) return;
    latest.current++;
    clear();
    setErrors([]);
    setOpening('');
    setSplitMode('ranges');
    setPerFile(2);
    setFormat('png');
    setDpi('150');
    setQuality(90);
  }

  // Pages of a file that has just been replaced are ignored.
  const live = useMemo(() => pages.filter((p) => p.sourceId === source?.id), [pages, source]);
  const sources = useMemo(() => new Map(source ? [[source.id, source]] : []), [source]);
  const tiles = useMemo(() => plan(live, (r) => ({ ...source!.pages[r.index]!, kind: 'pdf' }), TILE), [live, source]);
  const chosen = new Set(live.filter((p) => selected.has(p.id)).map((p) => p.id));
  const picked = live.filter((p) => chosen.has(p.id));

  const rotate = (ids: Set<string>) => change((p) => p.map((r) => (ids.has(r.id) ? { ...r, turn: ((r.turn + 90) % 360) as Turn } : r)));
  const remove = (ids: Set<string>) => { change((p) => p.filter((r) => !ids.has(r.id))); setSelected(new Set()); };
  const moveTo = (id: string, to: number) => change((p) => {
    const from = p.findIndex((r) => r.id === id);
    if (from < 0 || to < 0 || to >= p.length || from === to) return p;
    const next = [...p];
    next.splice(to, 0, ...next.splice(from, 1));
    return next;
  });

  const stem = source?.file.name.replace(/\.[^.]+$/, '') ?? 'document';
  const base = safeFilename(name.trim() || stem, 'document').replace(/\.pdf$/i, '');

  const split = useMemo((): { groups: number[][]; problem: string } => {
    if (!live.length) return { groups: [], problem: '' };
    try {
      const groups = splitMode === 'ranges' ? parseRanges(ranges, live.length) : everyN(live.length, splitMode === 'each' ? 1 : perFile);
      if (groups.length > MAX_PARTS) throw new Error(`That makes more than ${MAX_PARTS} files.`);
      return { groups, problem: '' };
    } catch (e) {
      return { groups: [], problem: e instanceof Error ? e.message : 'Check the split settings.' };
    }
  }, [live.length, splitMode, ranges, perFile]);

  async function run(make: (job: Job) => Promise<Output>) {
    cancel.current = false;
    setMessage(null);
    setProgress(0);
    try {
      const out = await make({ source: source!, onProgress: setProgress, isCancelled: () => cancel.current });
      download(out);
      setMessage({ error: false, warnings: out.warnings, text: `Download started: ${out.filename} (${formatBytes(out.blob.size)})` });
    } catch (e) {
      setMessage(e instanceof Cancelled
        ? { error: false, text: 'Cancelled. Nothing was downloaded.' }
        : { error: true, text: `It didn’t work. ${e instanceof Error ? e.message : 'The file may use unsupported PDF features, or memory may be low.'}` });
    } finally {
      setProgress(null);
    }
  }

  const savePdf = () => run((job) => buildPdfs(job, [live], [`${base}-edited`], base));
  const extract = () => run((job) => buildPdfs(job, [picked], [`${base}-extract`], base));
  const doSplit = () => run((job) => {
    const labels = split.groups.map((g) => `${base}-${partLabel(g, live.length)}`);
    // Repeated ranges would otherwise overwrite each other inside the ZIP.
    const names = labels.map((l, i) => (labels.indexOf(l) === i ? l : `${l}-copy${i + 1}`));
    return buildPdfs(job, split.groups.map((g) => g.map((n) => live[n - 1]!)), names, `${base}-split`);
  });
  const imagePages = (which === 'selected' ? picked : live).map((ref) => ({ ref, position: live.indexOf(ref) + 1 }));
  const toImages = () => run((job) => buildImages(job, imagePages, live.length, { format, dpi: Number(dpi), jpegQuality: quality / 100 }, base));

  const action = (label: string, onClick: () => void, disabled: boolean) => (
    <button type="button" className="btn-primary col-span-2 w-full justify-center" disabled={disabled || working} onClick={onClick}>
      <LuDownload aria-hidden /> {label}
    </button>
  );

  return (
    <div className="grid items-start gap-2 lg:grid-cols-[16rem_minmax(0,1fr)_18rem]">
      <aside className="space-y-2" aria-label="File">
        <button type="button" className="btn-reset" disabled={working} onClick={reset}>Reset PDF tools</button>
        <fieldset disabled={working} className="card space-y-2 p-2">
          <Dropzone label={source ? 'Open another PDF' : 'Open PDF'} hint="One PDF, up to 100 MB." accept=".pdf" onFiles={(f) => void open(f)} />
          {opening && <p role="status" className="text-sm break-words">{opening}</p>}
          {errors.length > 0 && (
            <div role="alert" className="alert">
              {errors.map((m, i) => <p key={i}>{m}</p>)}
              <button type="button" className="underline" onClick={() => setErrors([])}>Dismiss</button>
            </div>
          )}
        </fieldset>
        {source && (
          <div data-file className="card p-2 text-xs">
            <span className="block truncate font-medium">{source.file.name}</span>
            <span className="text-muted">{formatBytes(source.file.size)} · {source.pages.length} {source.pages.length === 1 ? 'page' : 'pages'}</span>
            {source.notes.map((n) => <p key={n} className="mt-1 text-amber-800">{n}</p>)}
          </div>
        )}
      </aside>

      <section aria-label="Pages" {...drop.props} className={`card min-w-0 ${source ? 'order-first lg:order-none' : ''} ${drop.over ? 'ring-2 ring-accent' : ''}`}>
        <fieldset disabled={working} className="flex flex-wrap gap-1 border-b border-line p-1 text-sm">
          <button type="button" className="btn" disabled={!past.length} onClick={undo}><LuUndo2 aria-hidden /> Undo</button>
          <button type="button" className="btn" disabled={!live.length} onClick={() => setSelected(chosen.size === live.length ? new Set() : new Set(live.map((p) => p.id)))}>
            {chosen.size && chosen.size === live.length ? 'Select none' : 'Select all'}
          </button>
          <button type="button" className="btn" disabled={!chosen.size} onClick={() => rotate(chosen)}><LuRotateCw aria-hidden /> Rotate ({chosen.size})</button>
          <button type="button" className="btn" disabled={!chosen.size} onClick={() => remove(chosen)}><LuTrash2 aria-hidden /> Delete ({chosen.size})</button>
        </fieldset>
        <div className="max-h-[60vh] min-h-48 overflow-auto bg-canvas p-2 lg:h-[calc(100vh-11rem)] lg:max-h-none">
          {!live.length && <p className="pt-12 text-center text-sm text-muted">{source ? 'All pages are deleted. Use Undo to bring them back.' : 'Open a PDF, or drop one here.'}</p>}
          <ol className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-2">
            {tiles.map((tile, i) => {
              const ref = tile.items[0]!.ref, label = `page ${ref.index + 1}`;
              return (
                <li key={ref.id} data-page={label} draggable={!working} onDragStart={() => setDrag(ref.id)} onDragEnd={() => setDrag(null)}
                  onDragOver={(e) => { if (drag) e.preventDefault(); }}
                  onDrop={(e) => { if (drag) { e.preventDefault(); e.stopPropagation(); moveTo(drag, i); setDrag(null); } }}
                  className={`card flex flex-col items-center gap-1 p-1.5 ${chosen.has(ref.id) ? 'ring-2 ring-accent' : ''}`}>
                  <div className="flex h-44 cursor-grab items-center"><SheetCanvas sheet={tile} sources={sources} background="#ffffff" label={`Thumbnail of ${label}`} /></div>
                  <label className="flex w-full items-center gap-1 text-xs">
                    <input type="checkbox" disabled={working} aria-label={`Select ${label}`} checked={chosen.has(ref.id)}
                      onChange={() => setSelected((x) => { const n = new Set(x); if (n.has(ref.id)) n.delete(ref.id); else n.add(ref.id); return n; })} />
                    <span className="min-w-0 truncate">{i + 1}.{ref.index === i ? '' : ` was page ${ref.index + 1}`}</span>
                    <button type="button" className="btn ml-auto" aria-label={`View ${label}`} onClick={() => setViewing(i)}><LuEye /></button>
                  </label>
                  <fieldset disabled={working} className="flex gap-1">
                    <button type="button" className="btn" aria-label={`Move earlier: ${label}`} disabled={i === 0} onClick={() => moveTo(ref.id, i - 1)}><LuArrowLeft /></button>
                    <button type="button" className="btn" aria-label={`Move later: ${label}`} disabled={i === tiles.length - 1} onClick={() => moveTo(ref.id, i + 1)}><LuArrowRight /></button>
                    <button type="button" className="btn" aria-label={`Rotate: ${label}`} onClick={() => rotate(new Set([ref.id]))}><LuRotateCw /></button>
                    <button type="button" className="btn" aria-label={`Delete: ${label}`} onClick={() => remove(new Set([ref.id]))}><LuTrash2 /></button>
                  </fieldset>
                </li>
              );
            })}
          </ol>
        </div>
      </section>

      <aside className="space-y-2 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto" aria-label="Tool settings">
        <div className="card flex flex-wrap gap-1 p-1 text-sm" role="group" aria-label="PDF tool">
          {TOOLS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={tool === id} disabled={working} onClick={() => { setTool(id); setMessage(null); }}
              className={`rounded-md px-2 py-1.5 ${tool === id ? 'bg-accent/10 font-semibold text-accent' : 'text-muted'}`}>{label}</button>
          ))}
        </div>
        <Panel title={TOOLS.find((t) => t[0] === tool)![1]}>
          <label className="field col-span-2"><span>File name</span><input type="text" value={name} placeholder={stem} disabled={working} onChange={(e) => setName(e.target.value)} /></label>
          <fieldset disabled={working} className="col-span-2 grid grid-cols-2 gap-2">
            {tool === 'organize' && <p className="col-span-2 text-xs text-muted">Reorder, rotate or delete pages, then save them all. Or tick pages and extract only those, in the order shown.</p>}
            {tool === 'split' && (
              <>
                <div className="col-span-2">
                  <SelectField<'ranges' | 'every' | 'each'> label="Split by" value={splitMode} onChange={setSplitMode}
                    options={[['ranges', 'Page ranges'], ['every', 'Every few pages'], ['each', 'Each page separately']]} />
                </div>
                {splitMode === 'ranges' && (
                  <label className="field col-span-2"><span>Page ranges</span><input type="text" inputMode="text" value={ranges} placeholder="1-3, 4, 5-" onChange={(e) => setRanges(e.target.value)} /></label>
                )}
                {splitMode === 'every' && <NumberField label="Pages per file" value={perFile} min={1} max={500} onChange={setPerFile} />}
                <p className="col-span-2 text-xs text-muted">
                  {split.problem || (split.groups.length ? `Makes ${split.groups.length} ${split.groups.length === 1 ? 'PDF' : 'PDFs in a ZIP'}.` : 'Open a PDF first.')}
                  {splitMode === 'ranges' && ' Each comma-separated range becomes one file. Numbers are positions as shown now.'}
                </p>
              </>
            )}
            {tool === 'images' && (
              <>
                <SelectField<'jpg' | 'png'> label="Format" value={format} onChange={setFormat} options={[['png', 'PNG'], ['jpg', 'JPG']]} />
                <SelectField label="Resolution" value={dpi} onChange={setDpi} options={[['72', '72 DPI'], ['150', '150 DPI'], ['200', '200 DPI'], ['300', '300 DPI']]} />
                {format === 'jpg' && <NumberField label="JPG quality (%)" value={quality} min={40} max={100} onChange={setQuality} />}
                <div className="col-span-2">
                  <SelectField<'all' | 'selected'> label="Pages" value={which} onChange={setWhich} options={[['all', `All (${live.length})`], ['selected', `Ticked (${picked.length})`]]} />
                </div>
                <p className="col-span-2 text-xs text-muted">Several images download as a ZIP. Pictures can differ slightly from other PDF viewers, especially with fonts that aren’t stored in the file, so check them.</p>
              </>
            )}
          </fieldset>
          {tool === 'organize' && (
            <>
              {action('Save PDF', savePdf, !live.length)}
              {action(`Extract ticked pages (${picked.length})`, extract, !picked.length)}
            </>
          )}
          {tool === 'split' && action('Split PDF', doSplit, !split.groups.length)}
          {tool === 'images' && action('Save as images', toImages, !imagePages.length)}
          <div className="col-span-2">
            {working && (
              <>
                <progress aria-label="Progress" className="w-full" value={progress} max={1} />
                <button type="button" className="btn w-full justify-center" onClick={() => { cancel.current = true; }}>Cancel</button>
              </>
            )}
            {message && (
              <div role={message.error ? 'alert' : 'status'} className={`text-sm break-words ${message.error ? 'alert' : ''}`}>
                <p>{message.text}</p>
                {message.warnings?.map((w) => <p key={w} className="mt-1 text-xs text-amber-800">{w}</p>)}
              </div>
            )}
            {tool !== 'images' && <p className="mt-2 text-xs text-muted">Bookmarks, internal page links, form filling and digital signatures are not preserved. Removing pages is not secure redaction.</p>}
          </div>
        </Panel>
      </aside>

      {viewing !== null && source && live[viewing] && <PageViewer source={source} pages={live} start={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}
