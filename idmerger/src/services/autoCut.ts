/** Decides whether a detected outline is safe to cut without asking first. Pure code. */
import type { Quad } from '../types';
import type { Detection } from './detectCard';
import { quadSize } from './perspective';

const ID_RATIO = 85.6 / 53.98;

export type CutDecision =
  | { cut: true }
  | { cut: false; reason: 'not-found' | 'already-cropped' | 'unsure' };

const areaOf = (q: Quad) =>
  Math.abs(q.reduce((s, a, i) => { const b = q[(i + 1) % 4]!; return s + a.x * b.y - b.x * a.y; }, 0)) / 2;

export function decideCut(found: Detection | null, width: number, height: number): CutDecision {
  // An image with exactly a card's proportions is most likely a scan or an earlier crop.
  const imageRatio = Math.max(width, height) / Math.min(width, height);
  if (Math.abs(imageRatio / ID_RATIO - 1) < 0.03) return { cut: false, reason: 'already-cropped' };
  if (!found) return { cut: false, reason: 'not-found' };
  // An outline filling nearly the whole picture is the card's own edge or a frame printed just inside it.
  if (areaOf(found.quad) > 0.8) return { cut: false, reason: 'already-cropped' };
  if (found.confidence < 0.75 || areaOf(found.quad) < 0.2) return { cut: false, reason: 'unsure' };
  const s = quadSize(found.quad.map((p) => ({ x: p.x * width, y: p.y * height })) as Quad);
  const ratio = Math.max(s.w, s.h) / Math.min(s.w, s.h);
  // Photo boxes and other documents have different proportions; those are left for the user.
  if (ratio < 1.38 || ratio > 1.85) return { cut: false, reason: 'unsure' };
  return { cut: true };
}
