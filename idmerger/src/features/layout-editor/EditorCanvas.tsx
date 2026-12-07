import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { LuRedo2, LuUndo2, LuZoomIn, LuZoomOut } from 'react-icons/lu';
import type { DocSettings, PageLayout } from '../../types';
import { renderPage, type Assets } from '../../services/renderPage';
import { context2d } from '../../services/imageService';
import { useDropzone } from '../../hooks/useDropzone';
import { clamp } from '../../utils/units';
import { angleTo, newId, resizeItem, type Item } from './model';

const CSS_PX_PER_MM = 96 / 25.4;
const HANDLES = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]] as const;

type Gesture =
  | { kind: 'move'; key: string; x: number; y: number; start: Item[] }
  | { kind: 'resize'; key: string; sx: number; sy: number; start: Item }
  | { kind: 'rotate'; key: string; start: Item };

interface Props {
  layout: PageLayout; items: Item[]; settings: DocSettings; assets: Assets;
  selection: ReadonlySet<string>; setSelection: (s: Set<string>) => void;
  /** Replace the given items. Calls sharing a key merge into one undo step. */
  onChange: (changed: Item[], key: string) => void;
  onGestureEnd: () => void;
  onFiles: (files: File[]) => void;
  canUndo: boolean; canRedo: boolean; onUndo: () => void; onRedo: () => void;
  active: boolean;
}

export function EditorCanvas(p: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [zoom, setZoom] = useState<number | 'fit'>('fit');
  const drop = useDropzone(p.onFiles);

  useEffect(() => {
    const el = scroller.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { width, height } = p.layout;
  // Leave room around the page for the rotate handle.
  const fit = size.w ? Math.max(0.05, Math.min((size.w - 48) / (width * CSS_PX_PER_MM), (size.h - 64) / (height * CSS_PX_PER_MM))) : 0.5;
  const z = zoom === 'fit' ? fit : zoom;
  const scale = z * CSS_PX_PER_MM;
  const w = width * scale, h = height * scale;

  useEffect(() => {
    const el = canvas.current!;
    const k = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(16_000_000 / (w * h)));
    el.width = Math.round(w * k);
    el.height = Math.round(h * k);
    renderPage(context2d(el), p.layout, p.settings, p.assets, el.width / width);
  }, [p.layout, p.settings, p.assets, w, h, width]);

  useEffect(() => {
    if (!p.active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || /INPUT|SELECT|TEXTAREA/.test((e.target as HTMLElement).tagName) || document.querySelector('dialog[open]')) return;
      if (e.key === '+' || e.key === '=') setZoom(clamp(z * 1.25, 0.1, 4));
      else if (e.key === '-') setZoom(clamp(z / 1.25, 0.1, 4));
      else if (e.key === '0') setZoom('fit');
      else if (e.key === '1') setZoom(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [z, p.active]);

  const point = (e: PointerEvent) => {
    const r = sheet.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
  };
  const begin = (e: PointerEvent, g: Gesture) => {
    e.preventDefault();
    e.stopPropagation();
    sheet.current!.setPointerCapture(e.pointerId);
    gesture.current = g;
  };

  function downItem(e: PointerEvent, item: Item) {
    (e.currentTarget as HTMLElement).focus({ preventScroll: true });
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    let next = new Set(p.selection);
    if (additive) { if (next.has(item.id)) next.delete(item.id); else next.add(item.id); }
    else if (!next.has(item.id)) next = new Set([item.id]);
    p.setSelection(next);
    if (!next.has(item.id)) { e.stopPropagation(); return; }
    const at = point(e);
    begin(e, { kind: 'move', key: newId('g'), x: at.x, y: at.y, start: p.items.filter((i) => next.has(i.id)) });
  }

  function move(e: PointerEvent) {
    const g = gesture.current;
    if (!g) return;
    const at = point(e);
    if (g.kind === 'move') {
      let dx = at.x - g.x, dy = at.y - g.y;
      if (Math.hypot(dx, dy) * scale < 3) { dx = 0; dy = 0; } // a click is not a drag
      // Item centres stay on the page so nothing can be lost off-screen.
      for (const i of g.start) {
        dx = clamp(dx, Math.min(0, -i.cx), Math.max(0, width - i.cx));
        dy = clamp(dy, Math.min(0, -i.cy), Math.max(0, height - i.cy));
      }
      if (dx || dy) p.onChange(g.start.map((i) => ({ ...i, cx: i.cx + dx, cy: i.cy + dy })), g.key);
    } else if (g.kind === 'resize') {
      p.onChange([resizeItem(g.start, g.sx, g.sy, at.x, at.y)], g.key);
    } else {
      p.onChange([{ ...g.start, rotation: angleTo(g.start, at.x, at.y, e.shiftKey) }], g.key);
    }
  }
  const end = () => { if (gesture.current) { gesture.current = null; p.onGestureEnd(); } };

  const single = p.selection.size === 1 ? p.items.find((i) => p.selection.has(i.id)) : undefined;
  const frame = (i: Item) => ({
    left: (i.cx - i.width / 2) * scale, top: (i.cy - i.height / 2) * scale,
    width: i.width * scale, height: i.height * scale, transform: `rotate(${i.rotation}deg)`,
  });

  return (
    <div className={`card flex min-w-0 flex-col ${drop.over ? 'ring-2 ring-accent' : ''}`} {...drop.props}>
      <div className="flex flex-wrap items-center gap-1 border-b border-line p-1 text-sm">
        <button className="btn" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!p.canUndo} onClick={p.onUndo}><LuUndo2 /></button>
        <button className="btn" aria-label="Redo" title="Redo (Ctrl+Shift+Z or Ctrl+Y)" disabled={!p.canRedo} onClick={p.onRedo}><LuRedo2 /></button>
        <button className="btn ml-2" aria-label="Zoom out" onClick={() => setZoom(clamp(z * 0.8, 0.1, 4))}><LuZoomOut /></button>
        <span className="w-12 text-center tabular-nums">{Math.round(z * 100)}%</span>
        <button className="btn" aria-label="Zoom in" onClick={() => setZoom(clamp(z * 1.25, 0.1, 4))}><LuZoomIn /></button>
        <button className="btn" onClick={() => setZoom('fit')}>Fit to screen</button>
        <button className="btn" onClick={() => setZoom(1)}>Reset zoom</button>
      </div>
      <div ref={scroller} className="flex h-[55vh] overflow-auto bg-canvas lg:h-[calc(100vh-12.5rem)]"
        onPointerDown={(e) => { if (e.target === e.currentTarget) p.setSelection(new Set()); }}>
        <div className="m-auto p-6 pt-10">
          <div ref={sheet} data-testid="editor-sheet" className="relative shadow-lg ring-1 ring-black/15 select-none" style={{ width: w, height: h }}
            onPointerDown={() => p.setSelection(new Set())} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
            <canvas ref={canvas} data-testid="editor-canvas" className="block" style={{ width: w, height: h }} />
            <div className="pointer-events-none absolute border border-dashed border-sky-500/60" style={{ inset: p.settings.margin * scale }} />
            {p.items.map((i) => (
              <button key={i.id} type="button" data-item aria-label={`Item ${i.name}`} aria-pressed={p.selection.has(i.id)}
                onPointerDown={(e) => downItem(e, i)}
                // Keyboard activation only; pointer selection is handled on pointer down.
                onClick={(e) => { if (e.detail === 0) p.setSelection(new Set([i.id])); }}
                className={`absolute cursor-move touch-none ${p.selection.has(i.id) ? 'outline-2 outline-accent' : ''}`} style={frame(i)} />
            ))}
            {single && (
              <div className="pointer-events-none absolute" style={frame(single)}>
                <button type="button" aria-label="Rotate handle" title="Drag to rotate; Shift snaps to 15°"
                  onPointerDown={(e) => begin(e, { kind: 'rotate', key: newId('g'), start: single })}
                  className="pointer-events-auto absolute -top-7 left-1/2 size-4 -translate-x-1/2 cursor-grab touch-none rounded-full border-2 border-white bg-accent shadow pointer-coarse:size-6" />
                {HANDLES.filter(([sx, sy]) => !single.lockAspect || (sx && sy)).map(([sx, sy]) => (
                  <button key={`${sx}${sy}`} type="button" aria-label={`Resize handle ${sx} ${sy}`}
                    onPointerDown={(e) => begin(e, { kind: 'resize', key: newId('g'), sx, sy, start: single })}
                    className="pointer-events-auto absolute size-3.5 -translate-x-1/2 -translate-y-1/2 cursor-pointer touch-none border-2 border-accent bg-white pointer-coarse:size-6"
                    style={{ left: `${(sx + 1) * 50}%`, top: `${(sy + 1) * 50}%` }} />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
