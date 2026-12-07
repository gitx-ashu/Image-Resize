import { useEffect, useRef, useState } from 'react';
import { LuDownload, LuPrinter } from 'react-icons/lu';
import type { DocSettings, PageLayout } from '../../types';
import type { Assets } from '../../services/renderPage';
import { download, exportDocument, type ExportFormat } from '../../services/exportService';
import { printDocument } from '../../services/printService';
import { NumberField, Panel, SelectField } from '../PropertiesPanel/controls';

interface Props { pages: PageLayout[]; doc: DocSettings; assets: Assets; blockedReason: string; name?: string }

export function ExportPanel({ pages, doc, assets, blockedReason, name }: Props) {
  const [format, setFormat] = useState<ExportFormat>('pdf');
  const [quality, setQuality] = useState<'high' | 'standard' | 'custom'>('high');
  const [customDpi, setCustomDpi] = useState(300);
  const [which, setWhich] = useState('all');
  const [progress, setProgress] = useState<number | null>(null);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const dpi = quality === 'high' ? 300 : quality === 'standard' ? 150 : Math.round(customDpi);
  const pageIndex = which === 'all' || Number(which) >= pages.length ? 'all' as const : Number(which);

  const section = useRef<HTMLDivElement>(null);
  const canPrint = !blockedReason && progress === null;

  async function print() {
    setMessage(null);
    setProgress(0);
    try {
      const chosen = pageIndex === 'all' ? pages : [pages[pageIndex]!];
      await printDocument(chosen, doc, assets, setProgress);
      setMessage({ error: false, text: 'In the print dialog, set scale to 100% (“Actual size”) and check the paper size.' });
    } catch (e) {
      setMessage({ error: true, text: `Printing failed. ${e instanceof Error ? e.message : ''} Download the PDF and print that instead.` });
    } finally {
      setProgress(null);
    }
  }

  // Ctrl+P / ⌘P prints the card pages instead of the app screen, while the merger is visible.
  const shortcut = useRef<(e: KeyboardEvent) => void>(() => {});
  shortcut.current = (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== 'p') return;
    if (!section.current?.closest('main') || section.current.closest('[hidden]') || document.querySelector('dialog[open]')) return;
    if (!canPrint) return;
    e.preventDefault();
    void print();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => shortcut.current(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  async function run() {
    setMessage(null);
    setProgress(0);
    try {
      const result = await exportDocument(pages, doc, assets,
        { format, dpi, jpegQuality: quality === 'standard' ? 0.82 : 0.95, pageIndex, name }, setProgress);
      download(result);
      setMessage({ error: false, text: `Download started: ${result.filename}` });
    } catch (e) {
      setMessage({ error: true, text: `Export failed. ${e instanceof Error ? e.message : ''} Try Standard quality or a smaller page, then export again.` });
    } finally {
      setProgress(null);
    }
  }

  return (
    <Panel title="Export">
      <SelectField label="Format" value={format} onChange={setFormat} options={[['pdf', 'PDF'], ['jpg', 'JPG'], ['png', 'PNG']]} />
      <SelectField label="Quality" value={quality} onChange={setQuality}
        options={[['high', 'High (300 DPI)'], ['standard', 'Standard (150 DPI)'], ['custom', 'Custom DPI']]} />
      {quality === 'custom' && <NumberField label="DPI" value={customDpi} min={72} max={600} onChange={setCustomDpi} />}
      {pages.length > 1 && (
        <SelectField label="Pages" value={pageIndex === 'all' ? 'all' : which} onChange={setWhich}
          options={[['all', format === 'pdf' ? 'All pages' : 'All pages (ZIP)'], ...pages.map((_, i) => [String(i), `Page ${i + 1} only`] as [string, string])]} />
      )}
      <div ref={section} className="col-span-2">
        <button className="btn-primary w-full justify-center" disabled={!!blockedReason || progress !== null} onClick={run}>
          <LuDownload aria-hidden /> Download {format.toUpperCase()}
        </button>
        <button className="btn mt-2 w-full justify-center" disabled={!canPrint} onClick={print}>
          <LuPrinter aria-hidden /> Print
        </button>
        {blockedReason && <p className="mt-2 text-xs text-muted">{blockedReason}</p>}
        {progress !== null && <progress aria-label="Export progress" className="mt-2 w-full" value={progress} max={1} />}
        {message && <p role={message.error ? 'alert' : 'status'} className={`mt-2 text-sm ${message.error ? 'alert' : ''}`}>{message.text}</p>}
      </div>
    </Panel>
  );
}
