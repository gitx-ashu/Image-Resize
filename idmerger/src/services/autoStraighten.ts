import type { LoadedImage, Quad } from '../types';
import { decideCut } from './autoCut';
import { correctPerspective, type OutputShape } from './correctImage';
import { detectInImage } from './detectInImage';

const WHY = {
  'not-found': 'No clear card outline was found.',
  'already-cropped': 'This picture looks already cropped.',
  unsure: 'The outline was not certain enough.',
} as const;

export type Straightened = { image: LoadedImage; quad: Quad } | { reason: string };

/** One-click detect and straighten. Uses the same safety rules as auto cut. */
export async function autoStraighten(original: LoadedImage, shape: OutputShape): Promise<Straightened> {
  await new Promise<void>((r) => setTimeout(r, 30)); // let the "working" message paint
  const found = detectInImage(original);
  const decision = decideCut(found, original.width, original.height);
  if (!decision.cut) return { reason: WHY[decision.reason] };
  return { image: await correctPerspective(original, found!.quad, shape, () => {}), quad: found!.quad };
}
