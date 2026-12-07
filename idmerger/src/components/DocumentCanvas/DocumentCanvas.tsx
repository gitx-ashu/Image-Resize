import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { LuZoomIn, LuZoomOut } from 'react-icons/lu';
import type { DocSettings, PageLayout, Placement, Side } from '../../types';
import { renderPage, type Assets } from '../../services/renderPage';
import { context2d } from '../../services/imageService';
import { bounds } from '../../features/id-card-merger/layout';
import { clamp } from '../../utils/units';

const CSS_PX_PER_MM = 96 / 25.4;

interface Props {
  pages: PageLayout[]; doc: DocSettings; assets: Assets;
  selected: Side; onSelect: (s: Side) => void; onMove: (s: Side, cx: number, cy: number) => void;
}

function PageView({ page, scale, ...p }: Props & { page: PageLayout; scale: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ side: Side; px: number; py: number; cx: number; cy: number } | null>(null);
  const w = page.width * scale, h = page.height * scale;
  const custom = p.doc.layout === 'custom';

  useEffect(() => {
    const el = ref.current!;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const k = Math.min(dpr, Math.sqrt(16_000_000 / (w * h))); // cap preview memory
    el.width = Math.round(w * k);
    el.height = Math.round(h * k);
    renderPage(context2d(el), page, p.doc, p.assets, el.width / page.width);
  }, [page, p.doc, p.assets, w, h]);

  const move = (i: Placement, cx: number, cy: number) => p.onMove(i.side, clamp(cx, 0, page.width), clamp(cy, 0, page.height));
  const keys = (i: Placement) => (e: KeyboardEvent) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d || !custom) return;
    e.preventDefault();
    const s = e.shiftKey ? 10 : 1;
    move(i, i.cx + d[0]! * s, i.cy + d[1]! * s);
  };
  const down = (i: Placement) => (e: PointerEvent<HTMLButtonElement>) => {
    p.onSelect(i.side);
    if (!custom) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { side: i.side, px: e.clientX, py: e.clientY, cx: i.cx, cy: i.cy };
  };

  return (
    <div className="relative mx-auto shrink-0 shadow-lg ring-1 ring-black/15" style={{ width: w, height: h }}>
      <canvas ref={ref} data-testid="page-canvas" className="block" style={{ width: w, height: h }} />
      <div className="pointer-events-none absolute border border-dashed border-sky-500/60" style={{ inset: p.doc.margin * scale }} />
      <div className="absolute inset-0 overflow-hidden">
        {page.items.map((i) => {
          const b = bounds(i.width, i.height, 0);
          return (
            <button key={i.side} type="button" aria-label={`${i.side} card${custom ? ', drag or use arrow keys to move' : ''}`}
              onPointerDown={down(i)} onKeyDown={keys(i)} onClick={() => p.onSelect(i.side)}
              onPointerMove={(e) => {
                const d = drag.current;
                if (d && d.side === i.side) move(i, d.cx + (e.clientX - d.px) / scale, d.cy + (e.clientY - d.py) / scale);
              }}
              onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
              className={`absolute ${custom ? 'cursor-move touch-none' : 'cursor-pointer'} ${p.selected === i.side ? 'outline-2 outline-accent' : ''}`}
              style={{ left: (i.cx - b.w / 2) * scale, top: (i.cy - b.h / 2) * scale, width: b.w * scale, height: b.h * scale, transform: `rotate(${i.rotation}deg)` }} />
          );
        })}
      </div>
    </div>
  );
}

export function DocumentCanvas(p: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [zoom, setZoom] = useState<number | 'fit'>('fit');
  const first = p.pages[0]!;

  useEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fit = size.w ? Math.max(0.05, Math.min((size.w - 24) / (first.width * CSS_PX_PER_MM), (size.h - 24) / (first.height * CSS_PX_PER_MM))) : 0.5;
  const z = zoom === 'fit' ? fit : zoom;
  const step = (f: number) => setZoom(clamp(z * f, 0.1, 4));

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || /INPUT|SELECT|TEXTAREA/.test(t.tagName) || !box.current?.offsetParent || document.querySelector('dialog[open]')) return;
      if (e.key === '+' || e.key === '=') setZoom(clamp(z * 1.25, 0.1, 4));
      else if (e.key === '-') setZoom(clamp(z / 1.25, 0.1, 4));
      else if (e.key === '0') setZoom('fit');
      else if (e.key === '1') setZoom(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [z]);

  return (
    <div className="card flex min-w-0 flex-col">
      <div className="flex flex-wrap items-center gap-1 border-b border-line p-1 text-sm">
        <button className="btn" aria-label="Zoom out" onClick={() => step(0.8)}><LuZoomOut /></button>
        <span className="w-12 text-center tabular-nums">{Math.round(z * 100)}%</span>
        <button className="btn" aria-label="Zoom in" onClick={() => step(1.25)}><LuZoomIn /></button>
        <button className="btn" onClick={() => setZoom('fit')}>Fit to screen</button>
        <button className="btn" onClick={() => setZoom(1)}>Reset zoom</button>
        <span className="ml-auto text-xs text-muted">Keys: + − 0 1</span>
      </div>
      <div ref={box} className="flex h-[45vh] flex-col gap-3 overflow-auto bg-canvas p-3 lg:h-[calc(100vh-12.5rem)]">
        {p.pages.map((page, n) => <PageView key={n} {...p} page={page} scale={z * CSS_PX_PER_MM} />)}
      </div>
    </div>
  );
}
