/**
 * Finds a card's outline: gradient edges, then a Hough transform for straight lines, then the
 * four-line combination whose sides are best backed by real edges. Pure code, no dependencies.
 */
import type { Point, Quad } from '../types';
import { isValidQuad } from './perspective';

export const DETECT_SIZE = 500;
const MAX_LINES = 28;

interface Line { t: number; r: number } // x·cos t + y·sin t = r, t in degrees [0,180)
const RAD = Math.PI / 180;

/** Strongest colour-channel gradient after a light blur, thinned to one-pixel edges. */
function edgeMap(data: Uint8ClampedArray, w: number, h: number) {
  const mag = new Float32Array(w * h), gx = new Float32Array(w * h), gy = new Float32Array(w * h);
  for (let ch = 0; ch < 3; ch++) {
    const raw = new Float32Array(w * h), tmp = new Float32Array(w * h), img = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) raw[i] = data[i * 4 + ch]!;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      tmp[i] = (raw[x > 0 ? i - 1 : i]! + 2 * raw[i]! + raw[x < w - 1 ? i + 1 : i]!) / 4;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      img[i] = (tmp[y > 0 ? i - w : i]! + 2 * tmp[i]! + tmp[y < h - 1 ? i + w : i]!) / 4;
    }
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const dx = img[i - w + 1]! + 2 * img[i + 1]! + img[i + w + 1]! - img[i - w - 1]! - 2 * img[i - 1]! - img[i + w - 1]!;
      const dy = img[i + w - 1]! + 2 * img[i + w]! + img[i + w + 1]! - img[i - w - 1]! - 2 * img[i - w]! - img[i - w + 1]!;
      const m = Math.hypot(dx, dy);
      if (m > mag[i]!) { mag[i] = m; gx[i] = dx / m; gy[i] = dy / m; }
    }
  }
  // Non-maximum suppression along the gradient direction.
  const thin: number[] = [];
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x, m = mag[i]!;
    if (m < 24) continue;
    const sx = Math.round(gx[i]!), sy = Math.round(gy[i]!);
    if (m >= mag[i + sy * w + sx]! && m > mag[i - sy * w - sx]!) thin.push(i);
  }
  // Keep the strongest edges only, so texture does not swamp the vote.
  const sorted = thin.map((i) => mag[i]!).sort((a, b) => b - a);
  const cut = sorted[Math.min(sorted.length - 1, (w + h) * 8)] ?? Infinity;
  const points = thin.filter((i) => mag[i]! >= cut);
  const isEdge = new Uint8Array(w * h);
  for (const i of points) isEdge[i] = 1;
  return { points, isEdge, gx, gy };
}
type Edges = ReturnType<typeof edgeMap>;

function houghLines(e: Edges, w: number, h: number): Line[] {
  const diag = Math.ceil(Math.hypot(w, h)), nr = 2 * diag + 1;
  const acc = new Float32Array(180 * nr);
  const cos = Array.from({ length: 180 }, (_, t) => Math.cos(t * RAD));
  const sin = Array.from({ length: 180 }, (_, t) => Math.sin(t * RAD));
  for (const i of e.points) {
    const x = i % w, y = (i / w) | 0;
    const dir = Math.round(Math.atan2(e.gy[i]!, e.gx[i]!) / RAD);
    for (let d = -8; d <= 8; d++) {
      const t = (((dir + d) % 180) + 180) % 180;
      const r = Math.round(x * cos[t]! + y * sin[t]!) + diag;
      acc[t * nr + r]! += 1;
    }
  }
  const cand: { t: number; r: number; v: number }[] = [];
  const minVotes = Math.min(w, h) * 0.12;
  for (let t = 0; t < 180; t++) for (let r = 0; r < nr; r++) {
    const v = acc[t * nr + r]!;
    if (v >= minVotes) cand.push({ t, r: r - diag, v });
  }
  cand.sort((a, b) => b.v - a.v);
  const out: Line[] = [];
  for (const c of cand) {
    const duplicate = out.some((o) => {
      const dt = Math.abs(o.t - c.t);
      // Angles wrap at 180°, where the sign of r flips.
      return dt <= 90 ? dt < 8 && Math.abs(o.r - c.r) < 9 : 180 - dt < 8 && Math.abs(o.r + c.r) < 9;
    });
    if (!duplicate) out.push({ t: c.t, r: c.r });
    if (out.length === MAX_LINES) break;
  }
  return out;
}

function intersect(a: Line, b: Line): Point | null {
  const det = Math.sin((b.t - a.t) * RAD);
  if (Math.abs(det) < 0.3) return null;
  return {
    x: (a.r * Math.sin(b.t * RAD) - b.r * Math.sin(a.t * RAD)) / det,
    y: (b.r * Math.cos(a.t * RAD) - a.r * Math.cos(b.t * RAD)) / det,
  };
}

const angleGap = (a: number, b: number) => { const d = Math.abs(a - b) % 180; return Math.min(d, 180 - d); };

/** Fraction of a side that lies on edges running in the same direction. Also returns the matched pixels. */
function support(e: Edges, w: number, h: number, a: Point, b: Point) {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len;
  const hits: Point[] = [];
  const N = 64;
  for (let s = 0; s < N; s++) {
    const f = 0.06 + (0.88 * s) / (N - 1); // skip the rounded ends
    const px = a.x + (b.x - a.x) * f, py = a.y + (b.y - a.y) * f;
    for (const o of [0, -1, 1, -2, 2]) {
      const x = Math.round(px + nx * o), y = Math.round(py + ny * o);
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const i = y * w + x;
      if (e.isEdge[i] && Math.abs(e.gx[i]! * nx + e.gy[i]! * ny) > 0.9) { hits.push({ x, y }); break; }
    }
  }
  return { score: hits.length / N, hits };
}

/** Least-squares line through edge pixels (principal axis), for sub-pixel corners. */
function fitLine(p: Point[]): Line {
  const mx = p.reduce((s, q) => s + q.x, 0) / p.length, my = p.reduce((s, q) => s + q.y, 0) / p.length;
  let xx = 0, yy = 0, xy = 0;
  for (const q of p) { xx += (q.x - mx) ** 2; yy += (q.y - my) ** 2; xy += (q.x - mx) * (q.y - my); }
  const normal = 0.5 * Math.atan2(2 * xy, xx - yy) + Math.PI / 2;
  let t = normal / RAD, r = mx * Math.cos(normal) + my * Math.sin(normal);
  if (t < 0) { t += 180; r = -r; }
  if (t >= 180) { t -= 180; r = -r; }
  return { t, r };
}

/** Clockwise from the corner nearest the image's top-left. */
export function orderCorners(p: Point[]): Quad {
  const cx = p.reduce((s, q) => s + q.x, 0) / 4, cy = p.reduce((s, q) => s + q.y, 0) / 4;
  const ring = [...p].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  let first = 0;
  ring.forEach((q, i) => { if (q.x + q.y < ring[first]!.x + ring[first]!.y) first = i; });
  return [0, 1, 2, 3].map((i) => ring[(first + i) % 4]!) as Quad;
}

const area = (q: Quad) => Math.abs(q.reduce((s, a, i) => { const b = q[(i + 1) % 4]!; return s + a.x * b.y - b.x * a.y; }, 0)) / 2;

/** Rejects shapes that are too skewed, too small or too elongated to be a photographed card. */
function plausible(q: Quad, w: number, h: number) {
  if (!isValidQuad(q)) return false;
  const slackX = w * 0.02, slackY = h * 0.02;
  if (q.some((p) => p.x < -slackX || p.y < -slackY || p.x > w + slackX || p.y > h + slackY)) return false;
  const a = area(q) / (w * h);
  if (a < 0.08 || a > 0.97) return false;
  const side = q.map((p, i) => Math.hypot(q[(i + 1) % 4]!.x - p.x, q[(i + 1) % 4]!.y - p.y));
  for (let i = 0; i < 4; i++) {
    const p = q[i]!, n = q[(i + 1) % 4]!, m = q[(i + 3) % 4]!;
    const cos = ((n.x - p.x) * (m.x - p.x) + (n.y - p.y) * (m.y - p.y)) / (side[i]! * side[(i + 3) % 4]!);
    if (Math.abs(cos) > 0.71) return false; // corner outside 45°..135°
  }
  const u = side[0]! + side[2]!, v = side[1]! + side[3]!;
  const ratio = Math.max(u, v) / Math.min(u, v);
  return ratio >= 1.15 && ratio <= 2.3;
}

export interface Detection { quad: Quad; confidence: number }

/** Pixels should be at most about DETECT_SIZE on the long side. Corners are returned as fractions. */
export function detectCard(data: Uint8ClampedArray, w: number, h: number): Detection | null {
  const e = edgeMap(data, w, h);
  const lines = houghLines(e, w, h);
  const pairs: [number, number, number][] = []; // two roughly parallel lines and their mean angle
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
    const a = lines[i]!, b = lines[j]!;
    if (angleGap(a.t, b.t) > 30) continue;
    const flip = Math.abs(a.t - b.t) > 90;
    if (Math.abs(a.r - (flip ? -b.r : b.r)) < Math.min(w, h) * 0.18) continue;
    pairs.push([i, j, a.t]);
  }
  let best: { quad: Quad; score: number; mean: number; sides: Point[][] } | null = null;
  for (let m = 0; m < pairs.length; m++) for (let n = m + 1; n < pairs.length; n++) {
    const [i, j, t1] = pairs[m]!, [k, l, t2] = pairs[n]!;
    if (angleGap(t1, t2) < 50 || i === k || i === l || j === k || j === l) continue;
    const corners = [[i, k], [i, l], [j, l], [j, k]].map(([a, b]) => intersect(lines[a!]!, lines[b!]!));
    if (corners.some((c) => !c)) continue;
    const quad = orderCorners(corners as Point[]);
    if (!plausible(quad, w, h)) continue;
    const sides = quad.map((p, s) => support(e, w, h, p, quad[(s + 1) % 4]!));
    const min = Math.min(...sides.map((s) => s.score));
    const mean = sides.reduce((s, x) => s + x.score, 0) / 4;
    if (min < 0.4 || mean < 0.65) continue;
    // Area favours the card's outer edge over frames and photo boxes printed inside it.
    const score = mean * mean * (0.5 + min / 2) * (area(quad) / (w * h));
    if (!best || score > best.score) best = { quad, score, mean, sides: sides.map((s) => s.hits) };
  }
  if (!best) return null;

  const fitted = best.sides.map(fitLine);
  const refined = [0, 1, 2, 3].map((s) => intersect(fitted[(s + 3) % 4]!, fitted[s]!));
  let quad = best.quad;
  if (refined.every((p, s) => p && Math.hypot(p.x - quad[s]!.x, p.y - quad[s]!.y) < 6)) quad = refined as Quad;
  const unit = (v: number) => Math.min(1, Math.max(0, v));
  // Gradients are centred on pixel centres.
  return { quad: quad.map((p) => ({ x: unit((p.x + 0.5) / w), y: unit((p.y + 0.5) / h) })) as Quad, confidence: best.mean };
}
