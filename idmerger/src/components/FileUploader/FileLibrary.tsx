import { useState } from 'react';
import { LuArrowDown, LuArrowUp, LuGripVertical, LuX } from 'react-icons/lu';
import { PDFDocument } from 'pdf-lib';
import { Dropzone } from './Dropzone';
import { validateFile, type FileKind } from '../../services/fileValidation';
import { loadImage } from '../../services/imageService';
import { formatBytes } from '../../utils/units';
import type { Side } from '../../types';

export interface LibraryEntry { id: string; file: File; kind: FileKind; pages: number }

let lastId = 0; // crypto.randomUUID is unavailable over plain HTTP

async function inspect(file: File): Promise<LibraryEntry> {
  const kind = await validateFile(file);
  let pages = 1;
  if (kind === 'pdf') {
    try {
      pages = (await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false })).getPageCount();
      if (pages < 1) throw new Error('no pages');
    } catch (e) {
      const locked = e instanceof Error && /encrypted/i.test(e.message);
      throw new Error(locked
        ? `"${file.name}" is encrypted. Save an unprotected copy and add that instead.`
        : `"${file.name}" could not be read as a PDF. It may be corrupted.`);
    }
  } else {
    (await loadImage(file)).bitmap.close(); // proves the image decodes
  }
  return { id: String(++lastId), file, kind, pages };
}

interface Props {
  entries: LibraryEntry[];
  setEntries: (fn: (prev: LibraryEntry[]) => LibraryEntry[]) => void;
  onUse: (side: Side, file: File) => void;
}

export function FileLibrary({ entries, setEntries, onUse }: Props) {
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState('');
  const [drag, setDrag] = useState<number | null>(null);

  async function add(files: File[]) {
    if (!files.length) return;
    const failed: string[] = [];
    // One at a time keeps peak memory low.
    for (const [i, f] of files.entries()) {
      setBusy(`Checking file ${i + 1} of ${files.length}…`);
      try {
        const entry = await inspect(f);
        setEntries((prev) => [...prev, entry]);
      } catch (e) {
        failed.push(e instanceof Error ? e.message : `"${f.name}" could not be read.`);
      }
    }
    setErrors(failed);
    setBusy('');
  }

  const move = (from: number, to: number) => setEntries((prev) => {
    if (to < 0 || to >= prev.length) return prev;
    const next = [...prev];
    next.splice(to, 0, ...next.splice(from, 1));
    return next;
  });

  return (
    <section aria-label="Uploaded files" className="card p-4">
      <Dropzone label="Browse files" hint="Or drop them here. JPG and PNG up to 25 MB, PDF up to 100 MB."
        accept=".jpg,.jpeg,.png,.pdf" multiple onFiles={add} />
      {busy && <p role="status" className="mt-2 text-sm">{busy}</p>}
      {errors.length > 0 && (
        <div role="alert" className="alert mt-3">
          {errors.map((m, i) => <p key={i}>{m}</p>)}
          <button className="mt-1 underline" onClick={() => setErrors([])}>Dismiss</button>
        </div>
      )}
      {entries.length > 0 && (
        <>
          <ul className="mt-3 space-y-2">
            {entries.map((e, i) => (
              <li key={e.id} draggable onDragStart={() => setDrag(i)} onDragEnd={() => setDrag(null)}
                onDragOver={(ev) => { if (drag !== null) ev.preventDefault(); }}
                onDrop={(ev) => { if (drag !== null) { ev.preventDefault(); move(drag, i); } }}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-line p-2 text-sm">
                <LuGripVertical aria-hidden className="cursor-grab text-muted" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{e.file.name}</span>
                  <span className="text-xs text-muted">
                    {e.kind.toUpperCase()} · {formatBytes(e.file.size)} · {e.pages} {e.pages === 1 ? 'page' : 'pages'}
                  </span>
                </span>
                {e.kind !== 'pdf' && (['front', 'back'] as const).map((s) => (
                  <button key={s} className="btn" onClick={() => onUse(s, e.file)}>Use as {s}</button>
                ))}
                <button className="btn" aria-label={`Move ${e.file.name} up`} disabled={i === 0} onClick={() => move(i, i - 1)}><LuArrowUp /></button>
                <button className="btn" aria-label={`Move ${e.file.name} down`} disabled={i === entries.length - 1} onClick={() => move(i, i + 1)}><LuArrowDown /></button>
                <button className="btn" aria-label={`Remove ${e.file.name}`} onClick={() => setEntries((p) => p.filter((x) => x.id !== e.id))}><LuX /></button>
              </li>
            ))}
          </ul>
          <button className="btn mt-3" onClick={() => { setEntries(() => []); setErrors([]); }}>Clear all</button>
        </>
      )}
    </section>
  );
}
