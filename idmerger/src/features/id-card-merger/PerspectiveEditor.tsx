import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { LoadedImage, Point, Quad } from '../../types';
import { context2d } from '../../services/imageService';
import { isValidQuad } from '../../services/perspective';
import { correctPerspective, type OutputShape } from '../../services/correctImage';
import { detectInImage } from '../../services/detectInImage';
import { clamp } from '../../utils/units';

export const DEFAULT_QUAD: Quad = [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }, { x: 0.9, y: 0.9 }, { x: 0.1, y: 0.9 }];
const NAMES = ['Top-left', 'Top-right', 'Bottom-right', 'Bottom-left'];

interface Props {
  image: LoadedImage; initial: Quad; autoDetect: boolean; initialShape: OutputShape;
  /** Offers "Actual size" in place of the fixed ID card size. */
  keepPageSize?: boolean;
  onApply: (result: LoadedImage, quad: Quad, shape: OutputShape) => void;
  onCancel: () => void; onReset?: () => void;
}

export function PerspectiveEditor({ image, initial, autoDetect, initialShape, keepPageSize, onApply, onCancel, onReset }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const loupe = useRef<HTMLCanvasElement>(null);
  const grab = useRef<{ i: number; dx: number; dy: number } | null>(null);
  const alive = useRef(true);
  const [quad, setQuad] = useState<Quad>(initial);
  const [shape, setShape] = useState(initialShape);
  const [active, setActive] = useState<number | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const touched = useRef(false);
  const valid = isValidQuad(quad);

  function detect() {
    setStatus('Looking for the card…');
    touched.current = false;
    // Let the dialog and message paint before the (synchronous) search.
    setTimeout(() => {
      if (!alive.current) return;
      if (touched.current) { setStatus('Dots left where you put them.'); return; }
      try {
        const found = detectInImage(image);
        if (found) setQuad(found.quad);
        setStatus(found
          ? 'Suggested outline placed. It can be wrong, so check all four dots.'
          : 'No clear card outline found. Place the dots yourself.');
      } catch {
        setStatus('Automatic detection failed. Place the dots yourself.');
      }
    }, 50);
  }

  useEffect(() => {
    alive.current = true;
    if (!dialog.current!.open) dialog.current!.showModal();
    const el = canvas.current!;
    const k = Math.min(1, 1400 / Math.max(image.width, image.height));
    el.width = Math.round(image.width * k);
    el.height = Math.round(image.height * k);
    context2d(el).drawImage(image.bitmap, 0, 0, el.width, el.height);
    if (autoDetect) detect();
    return () => { alive.current = false; };
  }, [image]);

  // Magnifier: a finger or cursor hides the exact corner.
  useEffect(() => {
    const el = loupe.current;
    if (!el || active === null) return;
    const p = quad[active]!, ctx = context2d(el);
    const span = Math.max(image.width, image.height) * 0.08;
    ctx.fillStyle = '#374151';
    ctx.fillRect(0, 0, el.width, el.height);
    ctx.drawImage(image.bitmap, p.x * image.width - span / 2, p.y * image.height - span / 2, span, span, 0, 0, el.width, el.height);
    ctx.strokeStyle = '#ef4444';
    ctx.beginPath();
    ctx.moveTo(el.width / 2, 0); ctx.lineTo(el.width / 2, el.height);
    ctx.moveTo(0, el.height / 2); ctx.lineTo(el.width, el.height / 2);
    ctx.stroke();
  }, [active, quad, image]);

  const setCorner = (i: number, p: Point) => {
    touched.current = true; // never overwrite a dot the user has moved
    setQuad((q) => q.map((c, n) => (n === i ? { x: clamp(p.x, 0, 1), y: clamp(p.y, 0, 1) } : c)) as Quad);
  };

  const fraction = (e: PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };

  const keys = (i: number) => (e: KeyboardEvent) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d) return;
    e.preventDefault();
    const s = e.shiftKey ? 10 : 1;
    setCorner(i, { x: quad[i]!.x + (d[0]! * s) / image.width, y: quad[i]!.y + (d[1]! * s) / image.height });
  };

  async function apply() {
    setError('');
    setProgress(0);
    try {
      const result = await correctPerspective(image, quad, shape, setProgress);
      if (alive.current) onApply(result, quad, shape); else result.bitmap.close();
    } catch (e) {
      setError(`Correction failed. ${e instanceof Error ? e.message : ''} Adjust the corners and try again.`);
      setProgress(null);
    }
  }

  const busy = progress !== null;
  return (
    <dialog ref={dialog} onCancel={(e) => { e.preventDefault(); if (!busy) onCancel(); }} className="card m-auto max-h-[96vh] max-w-[96vw] overflow-auto p-4">
      <h2 className="font-semibold">Perspective correction</h2>
      <p className="text-xs text-muted">Put each dot on a corner of the card. 1 is the card’s top-left, then go clockwise. Arrow keys fine-tune (Shift: 10 px).</p>
      <div className="relative mx-auto my-2 w-fit p-4">
        <div className="relative touch-none select-none">
          <canvas ref={canvas} className="block max-h-[48vh] max-w-full" />
          <svg className="pointer-events-none absolute inset-0 size-full" viewBox="0 0 100 100" preserveAspectRatio="none">
            <polygon points={quad.map((p) => `${p.x * 100},${p.y * 100}`).join(' ')} fill="rgba(29,78,216,0.12)"
              stroke={valid ? '#1d4ed8' : '#dc2626'} strokeWidth="2" vectorEffect="non-scaling-stroke" />
          </svg>
          {quad.map((p, i) => (
            <button key={i} type="button" disabled={busy} aria-label={`${NAMES[i]} corner`}
              className="absolute flex size-8 -translate-x-1/2 -translate-y-1/2 cursor-grab items-center justify-center rounded-full border-2 border-white bg-accent/50 text-xs font-bold text-white shadow"
              style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
              onFocus={() => setActive(i)} onKeyDown={keys(i)}
              onPointerDown={(e) => {
                e.preventDefault();
                e.currentTarget.focus();
                // Once a dot is held, a pending detection must not move it.
                touched.current = true;
                e.currentTarget.setPointerCapture(e.pointerId);
                const at = fraction(e);
                grab.current = { i, dx: p.x - at.x, dy: p.y - at.y };
              }}
              onPointerMove={(e) => {
                const g = grab.current;
                if (!g || g.i !== i) return;
                const at = fraction(e);
                setCorner(i, { x: at.x + g.dx, y: at.y + g.dy });
              }}
              onPointerUp={() => { grab.current = null; }} onPointerCancel={() => { grab.current = null; }}>
              {i + 1}
            </button>
          ))}
        </div>
      </div>
      {/* The magnifier sits below the photo so it never hides a corner. */}
      <div className="flex items-center gap-3">
        <canvas ref={loupe} width={96} height={96} aria-hidden
          className={`shrink-0 rounded-lg border border-line bg-gray-700 ${active === null ? 'invisible' : ''}`} />
      <label className="field min-w-0 flex-1">
        <span>Output shape</span>
        <select value={shape} disabled={busy} onChange={(e) => setShape(e.target.value as OutputShape)}>
          {keepPageSize
            ? <option value="actual">Actual size (as on page)</option>
            : <option value="id1">ID card (85.6 × 53.98 mm)</option>}
          <option value="photo">Other (estimate from photo)</option>
        </select>
      </label>
      </div>
      {/* Always takes up the same space: a resize would shift the photo under a dragged dot. */}
      <p role="status" className="mt-2 h-10 overflow-hidden text-sm leading-5">{status}</p>
      {!valid && <p role="alert" className="alert mt-2">The corners cross or fold inward. Keep them in order 1 to 4, clockwise.</p>}
      {error && <p role="alert" className="alert mt-2">{error}</p>}
      {busy && <progress aria-label="Correction progress" className="mt-2 w-full" value={progress} max={1} />}
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        <button className="btn" disabled={busy} onClick={detect}>Auto-detect</button>
        <button className="btn" disabled={busy} onClick={() => { touched.current = true; setStatus(''); setQuad(DEFAULT_QUAD); }}>Reset dots</button>
        {onReset && <button className="btn" disabled={busy} onClick={onReset}>Remove correction</button>}
        <button className="btn ml-auto" disabled={busy} onClick={onCancel}>Cancel</button>
        <button className="btn-primary" disabled={busy || !valid} onClick={apply}>Straighten card</button>
      </div>
    </dialog>
  );
}
