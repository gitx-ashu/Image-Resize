import { useSyncExternalStore } from 'react';
import { lastEnhancement } from '../services/lastEnhancement';

export function LastEnhancementToggle() {
  const { params, on } = useSyncExternalStore(lastEnhancement.subscribe, lastEnhancement.get);
  return (
    <div data-testid="last-enhancement" className="text-sm">
      <label className="flex gap-2 font-medium">
        <input type="checkbox" checked={on} onChange={(e) => lastEnhancement.setOn(e.target.checked)} /> Apply my last enhancement to new photos
      </label>
      <p className="text-xs text-muted">
        {params ? (on ? 'Saved. New photos get the same settings.' : 'Saved, but switched off.') : 'Nothing saved yet. Use Enhance on a photo and press Apply.'}
        {params && <> <button type="button" className="underline" onClick={lastEnhancement.forget}>Forget</button></>}
      </p>
    </div>
  );
}
