import type { Point, Quad } from '../types';

/** 3×3 matrix (row-major, last element 1) mapping the rectangle (0,0)-(w,h) onto the quad. */
export function homography(w: number, h: number, q: Quad): number[] {
  const rect: Point[] = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
  const m: number[][] = [];
  rect.forEach(({ x, y }, i) => {
    const { x: u, y: v } = q[i]!;
    m.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  });
  // Gauss-Jordan elimination with partial pivoting.
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[p]![c]!)) p = r;
    [m[c], m[p]] = [m[p]!, m[c]!];
    const pivot = m[c]![c]!;
    if (Math.abs(pivot) < 1e-10) throw new Error('These corners do not form a usable shape.');
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = m[r]![c]! / pivot;
      for (let k = c; k < 9; k++) m[r]![k]! -= f * m[c]![k]!;
    }
  }
  return [...m.map((row, i) => row[8]! / row[i]!), 1];
}

export function project(H: number[], x: number, y: number): Point {
  const d = H[6]! * x + H[7]! * y + 1;
  return { x: (H[0]! * x + H[1]! * y + H[2]!) / d, y: (H[3]! * x + H[4]! * y + H[5]!) / d };
}

/** Corners must run top-left, top-right, bottom-right, bottom-left around a convex shape. */
export function isValidQuad(q: Quad): boolean {
  return q.every((a, i) => {
    const b = q[(i + 1) % 4]!, c = q[(i + 2) % 4]!;
    return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) > 1e-6;
  });
}

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Average lengths of opposite edges. */
export const quadSize = ([tl, tr, br, bl]: Quad) => ({
  w: (dist(tl, tr) + dist(bl, br)) / 2,
  h: (dist(tl, bl) + dist(tr, br)) / 2,
});

/** Fills destination rows [from, to) by sampling the source bilinearly. H maps destination to source pixels. */
export function warpRows(
  src: Uint8ClampedArray, sw: number, sh: number,
  dst: Uint8ClampedArray, dw: number, H: number[], from: number, to: number,
) {
  for (let y = from; y < to; y++) {
    for (let x = 0; x < dw; x++) {
      const px = x + 0.5, py = y + 0.5;
      const d = H[6]! * px + H[7]! * py + 1;
      const u = Math.min(sw - 1, Math.max(0, (H[0]! * px + H[1]! * py + H[2]!) / d - 0.5));
      const v = Math.min(sh - 1, Math.max(0, (H[3]! * px + H[4]! * py + H[5]!) / d - 0.5));
      const x0 = u | 0, y0 = v | 0, fx = u - x0, fy = v - y0;
      const x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1);
      const a = (y0 * sw + x0) * 4, b = (y0 * sw + x1) * 4, c = (y1 * sw + x0) * 4, e = (y1 * sw + x1) * 4;
      const o = (y * dw + x) * 4;
      for (let k = 0; k < 4; k++) {
        const top = src[a + k]! + (src[b + k]! - src[a + k]!) * fx;
        const bottom = src[c + k]! + (src[e + k]! - src[c + k]!) * fx;
        dst[o + k] = top + (bottom - top) * fy;
      }
    }
  }
}
