import type { LoadedImage, Quad } from '../types';
import { decideCut } from './autoCut';
import { correctPerspective } from './correctImage';
import { detectInImage } from './detectInImage';
import type { EnhanceParams } from './enhance';
import { enhanceImage, suggestEnhancement } from './enhanceImage';

export interface AutoOutcome {
  image: LoadedImage;
  correction?: { original: LoadedImage; quad: Quad; shape: 'id1' };
  enhancement?: { base: LoadedImage; params: EnhanceParams };
  summary: string;
}

const KEPT = {
  'not-found': 'Not cut: no card outline found',
  'already-cropped': 'Not cut: looks already cropped',
  unsure: 'Not cut: unsure of the outline',
} as const;

/**
 * Cut (only when safe) then enhance. A failed step is skipped; the original is never closed or changed.
 * `saved` replaces the automatic enhancement; with `cut` false the photo is only enhanced.
 */
export async function autoProcess(original: LoadedImage, saved?: EnhanceParams, cut = true): Promise<AutoOutcome> {
  // Let the "working" message paint before the synchronous search.
  await new Promise<void>((r) => setTimeout(r, 30));
  let base = original;
  let correction: AutoOutcome['correction'];
  let cutNote = '';
  if (cut) try {
    const found = detectInImage(original);
    const decision = decideCut(found, original.width, original.height);
    if (decision.cut) {
      base = await correctPerspective(original, found!.quad, 'id1', () => {});
      correction = { original, quad: found!.quad, shape: 'id1' };
      cutNote = 'Auto cut';
    } else cutNote = KEPT[decision.reason];
  } catch {
    cutNote = 'Not cut: automatic cut failed';
  }
  const note = (text: string) => (cutNote ? `${cutNote}. ${text}` : text);
  try {
    const params = saved ?? suggestEnhancement(base).params;
    const image = await enhanceImage(base, params);
    return { image, correction, enhancement: { base, params }, summary: note(saved ? 'Your last enhancement applied.' : 'Enhanced.') };
  } catch {
    return { image: base, correction, summary: note('Enhancement failed.') };
  }
}
