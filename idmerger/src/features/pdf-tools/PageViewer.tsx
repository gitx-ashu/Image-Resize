import { useEffect, useRef, useState } from 'react';
import { context2d, releaseCanvas } from '../../services/imageService';
import type { PageRef } from '../document-merger/plan';
import type { Source } from '../document-merger/sources';

/** Large view of one page at a time. */
export function PageViewer({ source, pages, start, onClose }: { source: Source; pages: PageRef[]; start: number; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const target = useRef<HTMLCanvasElement>(null);
  const [at, setAt] = useState(start);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const ref = pages[at]!;

  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    let stale = false;
    setState('loading');
    const info = source.pages[ref.index]!;
    // About 1600 px on the long side, whatever the paper size (page sizes are in mm).
    const dpi = (1600 * 25.4) / Math.max(info.width, info.height);
    source.draw!(async (p) => {
      if (stale) return null;
      return p.render(ref.index, dpi, ref.turn, () => {});
    }).then((canvas) => {
      if (!canvas) return;
      const el = target.current;
      if (!stale && el) {
        el.width = canvas.width;
        el.height = canvas.height;
        context2d(el).drawImage(canvas, 0, 0);
        setState('ready');
      }
      releaseCanvas(canvas);
    }, () => { if (!stale) setState('failed'); });
    return () => { stale = true; };
  }, [source, ref]);

  return (
    <dialog ref={dialog} onClose={onClose} aria-label="Page preview" className="m-auto w-[min(56rem,96vw)] rounded-xl bg-surface p-3 backdrop:bg-black/60"
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' && at > 0) setAt(at - 1);
        if (e.key === 'ArrowRight' && at < pages.length - 1) setAt(at + 1);
      }}>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold">Page {at + 1} of {pages.length}</span>
        <button type="button" className="btn ml-auto" disabled={at === 0} onClick={() => setAt(at - 1)}>Previous</button>
        <button type="button" className="btn" disabled={at === pages.length - 1} onClick={() => setAt(at + 1)}>Next</button>
        <button type="button" className="btn" onClick={onClose}>Close</button>
      </div>
      <p role="status" className="h-5 text-sm">{state === 'loading' ? 'Drawing page…' : state === 'failed' ? 'Preview unavailable for this page.' : ''}</p>
      <div className="flex justify-center bg-canvas p-2">
        <canvas ref={target} data-testid="page-view" data-state={state} role="img" aria-label={`Page ${at + 1}`}
          className={`max-h-[70vh] max-w-full bg-white shadow ${state === 'ready' ? '' : 'invisible'}`} />
      </div>
    </dialog>
  );
}
