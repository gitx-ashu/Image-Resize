import { useEffect, useRef, type ReactNode } from 'react';
import type { LoadedImage } from '../../types';
import { useDropzone } from '../../hooks/useDropzone';
import { context2d } from '../../services/imageService';

function Thumb({ image }: { image: LoadedImage }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!;
    const k = 112 / Math.max(image.width, image.height);
    c.width = Math.max(1, Math.round(image.width * k));
    c.height = Math.max(1, Math.round(image.height * k));
    context2d(c).drawImage(image.bitmap, 0, 0, c.width, c.height);
  }, [image]);
  return <canvas ref={ref} className="max-h-10 max-w-14 rounded border border-line" />;
}

interface Props {
  name: string; image?: LoadedImage; selected: boolean; loading: boolean; error?: string; note?: string; onUndo: () => void;
  icons: { paste: ReactNode; browse: ReactNode; remove: ReactNode };
  onSelect: () => void; onFile: (f: File | undefined) => void; onPaste: () => void; onRemove: () => void;
}

/** One compact row per side: also a drop target. */
export function SideSlot(p: Props) {
  const input = useRef<HTMLInputElement>(null);
  const { over, props } = useDropzone((f) => p.onFile(f[0]));
  const side = p.name.toLowerCase();
  return (
    <div {...props} data-side={side} className={`card p-2 ${over ? 'bg-accent/10' : ''} ${p.selected && p.image ? 'ring-2 ring-accent' : ''}`}>
      <button type="button" className="flex w-full items-center gap-2 text-left" onClick={p.onSelect}>
        {p.image && <Thumb image={p.image} />}
        <span className="min-w-0">
          <span className="block text-sm font-semibold">{p.name}</span>
          <span className="block truncate text-xs text-muted">{p.loading ? 'Processing…' : p.image ? p.image.name : 'Paste, drop or browse'}</span>
        </span>
      </button>
      <div className="mt-2 flex gap-1">
        <button type="button" className="btn flex-1 justify-center" aria-label={`Paste ${side}`} onClick={p.onPaste}>{p.icons.paste} Paste</button>
        <button type="button" className="btn flex-1 justify-center" aria-label={`Browse ${side}`} onClick={() => input.current?.click()}>{p.icons.browse} Browse</button>
        {p.image && <button type="button" className="btn" aria-label={`Remove ${side} image`} onClick={p.onRemove}>{p.icons.remove}</button>}
      </div>
      <input ref={input} type="file" accept=".jpg,.jpeg,.png" className="hidden"
        onChange={(e) => { p.onFile(e.target.files?.[0]); e.target.value = ''; }} />
      {p.note && !p.loading && (
        <div className="mt-2 text-xs">
          <p role="status" data-note>{p.note} Check it before exporting.</p>
          <button type="button" className="btn mt-1" aria-label={`Use original ${side}`} onClick={p.onUndo}>Use original</button>
        </div>
      )}
      {p.error && <p role="alert" className="alert mt-2">{p.error}</p>}
    </div>
  );
}
