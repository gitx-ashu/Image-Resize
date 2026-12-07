import { useEffect, useState, type ReactNode } from 'react';
import { clamp, round1 } from '../../utils/units';

interface NumProps { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void }

/** Lets the user type freely; applies in-range values live and clamps on blur. */
export function NumberField({ label, value, min, max, step = 1, onChange }: NumProps) {
  const [text, setText] = useState(String(round1(value)));
  const [focused, setFocused] = useState(false);
  useEffect(() => { if (!focused) setText(String(round1(value))); }, [value, focused]);
  return (
    <label className="field">
      <span>{label}</span>
      <input type="number" inputMode="decimal" min={min} max={max} step={step} value={text}
        onFocus={() => setFocused(true)}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value !== '' && n >= min && n <= max) onChange(n);
        }}
        onBlur={() => {
          setFocused(false);
          const n = Number(text);
          if (text !== '' && Number.isFinite(n) && n !== round1(value)) onChange(clamp(n, min, max));
          else setText(String(round1(value)));
        }} />
    </label>
  );
}

export function SelectField<T extends string>({ label, value, options, onChange }:
  { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
}

export function Panel({ title, children, open = true }: { title: string; children: ReactNode; open?: boolean }) {
  const [initial] = useState(open);
  return (
    <details className="card" open={initial}>
      <summary className="cursor-pointer px-2 py-1.5 text-sm font-semibold">{title}</summary>
      <div className="grid grid-cols-2 gap-1.5 border-t border-line p-2">{children}</div>
    </details>
  );
}
