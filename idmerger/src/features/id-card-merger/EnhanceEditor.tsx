import { useEffect, useMemo, useRef, useState } from 'react';
import type { LoadedImage } from '../../types';
import { context2d } from '../../services/imageService';
import { NEUTRAL, enhance, isNeutral, type EnhanceParams } from '../../services/enhance';
import { PREVIEW_SIZE, readPixels, suggestEnhancement } from '../../services/enhanceImage';

type NumericKey = Exclude<keyof EnhanceParams, 'grayscale'>;
const GROUPS: [string, [NumericKey, string, number][]][] = [
  ['Text and detail', [['text', 'Text clarity', 0], ['sharpen', 'Sharpen', 0], ['blur', 'Blur / smooth noise', 0]]],
  ['Light', [['brightness', 'Brightness', -100], ['contrast', 'Contrast', -100], ['levels', 'Auto levels', 0], ['lighting', 'Even lighting (shadows)', 0], ['glare', 'Reduce reflection / glare', 0]]],
  ['Color', [['saturation', 'Saturation', -100], ['whiteBalance', 'Fix color cast', 0]]],
];

interface Props {
  /** The un-enhanced image. */
  image: LoadedImage; initial: EnhanceParams; busy: boolean;
  onApply: (p: EnhanceParams) => void; onCancel: () => void;
}

export function EnhanceEditor({ image, initial, busy, onApply, onCancel }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const source = useMemo(() => readPixels(image, PREVIEW_SIZE), [image]);
  const [params, setParams] = useState(initial);
  const [compare, setCompare] = useState(false);
  const [note, setNote] = useState('');

  useEffect(() => { if (!dialog.current!.open) dialog.current!.showModal(); }, []);

  useEffect(() => {
    // Short delay so a moving slider does not queue a render for every step.
    const t = setTimeout(() => {
      const el = canvas.current!;
      el.width = source.width;
      el.height = source.height;
      const out = new ImageData(new Uint8ClampedArray(source.data), source.width, source.height);
      if (!compare) enhance(out.data, out.width, out.height, params);
      context2d(el).putImageData(out, 0, 0);
    }, 60);
    return () => clearTimeout(t);
  }, [source, params, compare]);

  function auto() {
    const { params: next, notes } = suggestEnhancement(image);
    setParams({ ...next, grayscale: params.grayscale });
    setNote(`Auto: ${notes.join(', ')}.`);
  }

  return (
    <dialog ref={dialog} onCancel={(e) => { e.preventDefault(); if (!busy) onCancel(); }} className="card m-auto max-h-[96vh] w-[60rem] max-w-[96vw] overflow-auto p-3">
      <h2 className="font-semibold">Enhance image</h2>
      <div className="mt-2 grid gap-3 md:grid-cols-[minmax(0,1fr)_17rem]">
        {/* On narrow screens the preview stays visible while the sliders scroll. */}
        <div className="sticky top-0 z-10 self-start bg-surface pb-2">
          <canvas ref={canvas} data-testid="enhance-preview" className="mx-auto block max-h-[32vh] max-w-full md:max-h-[68vh]" />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button className="btn-primary" disabled={busy} onClick={auto}>Auto enhance</button>
            <button className="btn" disabled={busy} onClick={() => { setParams(NEUTRAL); setNote(''); }}>Reset</button>
            <button className="btn" aria-pressed={compare} onClick={() => setCompare((c) => !c)}>{compare ? 'Show enhanced' : 'Show original'}</button>
          </div>
          <p role="status" className="mt-1 text-xs text-muted">{note}</p>
        </div>
        <div className="space-y-3 md:max-h-[72vh] md:overflow-y-auto md:pr-1">
          {GROUPS.map(([group, sliders]) => (
            <fieldset key={group} disabled={busy}>
              <legend className="text-sm font-semibold">{group}</legend>
              {sliders.map(([key, label, min]) => (
                <label key={key} className="block text-xs text-muted">
                  <span className="flex justify-between"><span>{label}</span><span className="tabular-nums">{params[key]}</span></span>
                  <input type="range" aria-label={label} min={min} max={100} value={params[key]} className="h-7 w-full accent-blue-700"
                    onChange={(e) => { setCompare(false); setParams((p) => ({ ...p, [key]: Number(e.target.value) })); }} />
                </label>
              ))}
              {group === 'Color' && (
                <label className="flex gap-2 text-sm">
                  <input type="checkbox" checked={params.grayscale} onChange={(e) => setParams((p) => ({ ...p, grayscale: e.target.checked }))} /> Black and white (grayscale)
                </label>
              )}
            </fieldset>
          ))}
        </div>
      </div>
      <p className="mt-2 text-xs text-muted">Enhancing can’t recover details lost to heavy blur or solid white glare. Check names, numbers and the photo against your card before using the result.</p>
      <div className="mt-2 flex items-center justify-end gap-2">
        {busy && <span role="status" className="mr-auto text-sm">Applying at full size…</span>}
        <button className="btn" disabled={busy} onClick={onCancel}>Cancel</button>
        <button className="btn-primary" disabled={busy} onClick={() => onApply(params)}>{isNeutral(params) ? 'Keep original' : 'Apply'}</button>
      </div>
    </dialog>
  );
}
