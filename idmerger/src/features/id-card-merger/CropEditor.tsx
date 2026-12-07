import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { Crop, LoadedImage } from '../../types';
import { context2d } from '../../services/imageService';
import { clamp } from '../../utils/units';

type Handle = 'move' | 'nw' | 'ne' | 'sw' | 'se';
const MIN = 0.05;

export function dragCrop(c: Crop, handle: Handle, dx: number, dy: number): Crop {
  if (handle === 'move') return { ...c, x: clamp(c.x + dx, 0, 1 - c.w), y: clamp(c.y + dy, 0, 1 - c.h) };
  let l = c.x, t = c.y, r = c.x + c.w, b = c.y + c.h;
  if (handle.includes('w')) l = clamp(l + dx, 0, r - MIN); else r = clamp(r + dx, l + MIN, 1);
  if (handle.includes('n')) t = clamp(t + dy, 0, b - MIN); else b = clamp(b + dy, t + MIN, 1);
  return { x: l, y: t, w: r - l, h: b - t };
}

export function CropEditor({ image, initial, onApply, onCancel }:
  { image: LoadedImage; initial: Crop; onApply: (c: Crop) => void; onCancel: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const drag = useRef<{ handle: Handle; px: number; py: number; start: Crop } | null>(null);
  const [crop, setCrop] = useState(initial);

  useEffect(() => {
    dialog.current?.showModal();
    const el = canvas.current!;
    const k = Math.min(1, 1200 / Math.max(image.width, image.height));
    el.width = Math.round(image.width * k);
    el.height = Math.round(image.height * k);
    context2d(el).drawImage(image.bitmap, 0, 0, el.width, el.height);
  }, [image]);

  const down = (handle: Handle) => (e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag.current = { handle, px: e.clientX, py: e.clientY, start: crop };
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const box = canvas.current!.getBoundingClientRect();
    setCrop(dragCrop(d.start, d.handle, (e.clientX - d.px) / box.width, (e.clientY - d.py) / box.height));
  };
  const end = () => { drag.current = null; };
  const pct = (v: number) => `${v * 100}%`;

  return (
    <dialog ref={dialog} onCancel={onCancel} className="card m-auto max-w-[95vw] p-5">
      <h2 className="font-semibold">Crop and reposition</h2>
      <p className="mb-3 text-xs text-muted">Drag the corners to crop. Drag inside the box to move it.</p>
      <div className="relative mx-auto w-fit touch-none select-none" onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
        <canvas ref={canvas} className="block max-h-[60vh] max-w-full" />
        {/* Only the shading is clipped; the corner handles must stay fully grabbable. */}
        <div className="absolute inset-0 overflow-hidden">
          <div onPointerDown={down('move')} className="absolute cursor-move border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.55)]"
            style={{ left: pct(crop.x), top: pct(crop.y), width: pct(crop.w), height: pct(crop.h) }} />
        </div>
        {(['nw', 'ne', 'sw', 'se'] as const).map((h) => (
          <button key={h} type="button" aria-label={`Crop handle ${h}`} onPointerDown={down(h)}
            className="absolute size-7 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-accent"
            style={{ left: pct(crop.x + (h.includes('e') ? crop.w : 0)), top: pct(crop.y + (h.includes('s') ? crop.h : 0)) }} />
        ))}
      </div>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button className="btn mr-auto" onClick={() => setCrop({ x: 0, y: 0, w: 1, h: 1 })}>Use full image</button>
        <button className="btn" onClick={onCancel}>Cancel</button>
        <button className="btn-primary" onClick={() => onApply(crop)}>Apply crop</button>
      </div>
    </dialog>
  );
}
