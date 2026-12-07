import type { DocSettings, LoadedImage, PageLayout, CardSettings } from '../types';

export type Assets = Partial<Record<string, { image: LoadedImage; card: Pick<CardSettings, 'width' | 'height' | 'crop'> }>>;
export const CUT_GUIDE_GAP = 1.5;

/** Draws a page onto a canvas. The preview and the JPG/PNG export both use this. */
export function renderPage(ctx: CanvasRenderingContext2D, page: PageLayout, doc: DocSettings, assets: Assets, pxPerMm: number) {
  ctx.save();
  ctx.setTransform(pxPerMm, 0, 0, pxPerMm, 0, 0);
  ctx.fillStyle = doc.background;
  ctx.fillRect(0, 0, page.width + 1, page.height + 1);
  ctx.imageSmoothingQuality = 'high';
  for (const item of page.items) {
    const a = assets[item.side];
    if (!a) continue;
    const { bitmap, width, height } = a.image;
    const c = a.card.crop;
    const { width: w, height: h } = item;
    ctx.save();
    ctx.translate(item.cx, item.cy);
    ctx.rotate((item.rotation * Math.PI) / 180);
    ctx.drawImage(bitmap, c.x * width, c.y * height, c.w * width, c.h * height, -w / 2, -h / 2, w, h);
    const bw = doc.borderWidth;
    if (bw > 0) {
      ctx.strokeStyle = doc.borderColor;
      ctx.lineWidth = bw;
      ctx.strokeRect(-w / 2 - bw / 2, -h / 2 - bw / 2, w + bw, h + bw);
    }
    if (doc.cutGuides) {
      const o = bw + CUT_GUIDE_GAP;
      ctx.strokeStyle = '#808080';
      ctx.lineWidth = 0.2;
      ctx.setLineDash([2, 1.5]);
      ctx.strokeRect(-w / 2 - o, -h / 2 - o, w + 2 * o, h + 2 * o);
    }
    ctx.restore();
  }
  ctx.restore();
}
