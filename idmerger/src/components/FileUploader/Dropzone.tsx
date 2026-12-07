import { useRef } from 'react';
import { LuUpload } from 'react-icons/lu';
import { useDropzone } from '../../hooks/useDropzone';

interface Props { label: string; hint: string; accept: string; multiple?: boolean; onFiles: (f: File[]) => void }

export function Dropzone({ label, hint, accept, multiple, onFiles }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const { over, props } = useDropzone((f) => onFiles(multiple ? f : f.slice(0, 1)));
  return (
    <div {...props} className={`rounded-xl border-2 border-dashed p-4 text-center ${over ? 'border-accent bg-accent/10' : 'border-line'}`}>
      <button type="button" className="btn-primary" onClick={() => input.current?.click()}>
        <LuUpload aria-hidden /> {label}
      </button>
      <p className="mt-2 text-xs text-muted">{hint}</p>
      <input ref={input} type="file" accept={accept} multiple={multiple} className="hidden"
        onChange={(e) => { onFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
    </div>
  );
}
