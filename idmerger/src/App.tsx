import { useCallback, useEffect, useRef, useState } from 'react';
import { HASH, Header, type Route } from './components/Header/Header';
import { Dashboard } from './pages/Dashboard';
import { IdCardMerger, type Incoming } from './features/id-card-merger/IdCardMerger';
import { DocumentMerger } from './features/document-merger/DocumentMerger';
import { PdfTools, type PdfTool } from './features/pdf-tools/PdfTools';
import { ImageToPdf } from './features/image-to-pdf/ImageToPdf';
import { LayoutEditor } from './features/layout-editor/LayoutEditor';
import type { LibraryEntry } from './components/FileUploader/FileLibrary';

const routeFromHash = (): Route =>
  (Object.keys(HASH) as Route[]).find((r) => location.hash === `#${HASH[r]}`) ?? 'home';

export function App() {
  const [route, setRoute] = useState<Route>(routeFromHash);
  const [entries, setEntries] = useState<LibraryEntry[]>([]);
  const [incoming, setIncoming] = useState<Incoming | null>(null);

  // The editor is created on first visit, then stays mounted so its work is kept.
  const editorOpened = useRef(false);
  if (route === 'editor') editorOpened.current = true;
  const converterOpened = useRef(false);
  if (route === 'image-to-pdf') converterOpened.current = true;
  const mergerOpened = useRef(false);
  if (route === 'merger') mergerOpened.current = true;

  const toolsOpened = useRef(false);
  if (route === 'pdf-tools') toolsOpened.current = true;
  const [pdfTool, setPdfTool] = useState<PdfTool>('organize');

  useEffect(() => {
    const onHash = () => setRoute(routeFromHash());
    // A file dropped outside a drop zone must not make the browser navigate away.
    const stop = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('dragover', stop);
    window.addEventListener('drop', stop);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('dragover', stop);
      window.removeEventListener('drop', stop);
    };
  }, []);

  const go = (r: Route) => { location.hash = HASH[r]; setRoute(r); };
  const showMerger = useCallback(() => { location.hash = '/id-card'; setRoute('id-card'); }, []);

  return (
    <div className="min-h-screen">
      <Header route={route} go={go} />
      <main className="p-2">
        {route === 'home' && (
          <Dashboard openMerger={() => go('id-card')} openEditor={() => go('editor')} openConverter={() => go('image-to-pdf')} openDocMerger={() => go('merger')} openPdfTool={(t) => { setPdfTool(t); go('pdf-tools'); }} entries={entries} setEntries={setEntries}
            onUse={(side, file) => { setIncoming({ side, file, nonce: Date.now() }); go('id-card'); }} />
        )}
        {/* Stays mounted so navigating away does not discard work. */}
        <div hidden={route !== 'id-card'}><IdCardMerger incoming={incoming} onPasted={showMerger} pasteEnabled={route === 'home' || route === 'id-card'} /></div>
        {editorOpened.current && <div hidden={route !== 'editor'}><LayoutEditor active={route === 'editor'} /></div>}
        {converterOpened.current && <div hidden={route !== 'image-to-pdf'}><ImageToPdf active={route === 'image-to-pdf'} /></div>}
        {mergerOpened.current && <div hidden={route !== 'merger'}><DocumentMerger active={route === 'merger'} /></div>}
        {toolsOpened.current && <div hidden={route !== 'pdf-tools'}><PdfTools tool={pdfTool} setTool={setPdfTool} /></div>}
      </main>
      <footer className="px-4 py-2 text-center text-xs text-muted">
        Only your light or dark theme choice is saved in this browser. Closing or reloading the tab discards your work.
      </footer>
    </div>
  );
}
