import { useEffect, useRef, useState } from 'react';
import type { DocSettings } from '../../types';
import { context2d } from '../../services/imageService';
import { renderPage, type Assets } from '../../services/renderPage';
import type { Sheet } from './plan';
import type { Source } from './sources';

/** Draws one output sheet. Thumbnails are only rendered once the sheet scrolls into view. */
export function SheetCanvas({ sheet, sources, background, label }:
  { sheet: Sheet; sources: Map<string, Source>; background: string; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { setVisible(true); io.disconnect(); } }, { rootMargin: '200px' });
    io.observe(ref.current!);
    return () => io.disconnect();
  }, []);

  const { width, height } = sheet.layout;
  const k = 300 / Math.max(width, height);

  useEffect(() => {
    const el = ref.current!;
    let stale = false;
    el.width = Math.max(1, Math.round(width * k));
    el.height = Math.max(1, Math.round(height * k));
    const ctx = context2d(el);
    ctx.fillStyle = sheet.type === 'copy' ? '#ffffff' : background;
    ctx.fillRect(0, 0, el.width, el.height);
    if (!visible) return;
    Promise.all(sheet.items.map((i) => sources.get(i.ref.sourceId)!.thumb(i.ref.index))).then((bitmaps) => {
      if (stale) return;
      const assets: Assets = Object.fromEntries(sheet.items.map((item, n) => {
        const b = bitmaps[n]!;
        return [item.ref.id, { image: { name: '', size: 0, mime: 'image/png' as const, bitmap: b, width: b.width, height: b.height }, card: { width: item.width, height: item.height, crop: item.crop } }];
      }));
      const settings = { background: sheet.type === 'copy' ? '#ffffff' : background, borderWidth: 0, cutGuides: false } as DocSettings;
      renderPage(ctx, sheet.layout, settings, assets, el.width / width);
      el.dataset.drawn = 'true';
      setFailed(false);
    }, () => { if (!stale) setFailed(true); });
    return () => { stale = true; };
  }, [sheet, sources, background, visible, width, height, k]);

  return (
    <div className="flex flex-col items-center">
      <canvas ref={ref} aria-label={label} role="img" data-testid="sheet" className="max-h-44 max-w-full bg-white shadow ring-1 ring-black/15" />
      {failed && <span className="text-xs text-amber-800">Preview unavailable</span>}
    </div>
  );
}
