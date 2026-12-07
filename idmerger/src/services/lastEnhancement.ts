/**
 * The enhancement the user applied last, shared by the tools that can enhance.
 * Held in memory only: it holds slider values, never a picture, and is gone after a reload.
 */
import { isNeutral, type EnhanceParams } from './enhance';

export interface LastEnhancement { params: EnhanceParams | null; on: boolean }

let state: LastEnhancement = { params: null, on: true };
const listeners = new Set<() => void>();
const update = (next: LastEnhancement) => { state = next; listeners.forEach((l) => l()); };

export const lastEnhancement = {
  get: () => state,
  subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
  /** Applying "no change" forgets the saved one. */
  remember: (p: EnhanceParams) => update({ ...state, params: isNeutral(p) ? null : { ...p } }),
  setOn: (on: boolean) => update({ ...state, on }),
  forget: () => update({ ...state, params: null }),
  /** What a newly imported photo should get, if anything. */
  forNewImage: () => (state.on && state.params ? { ...state.params } : undefined),
};
