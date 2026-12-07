import { LuFiles, LuFileOutput, LuIdCard, LuImage, LuLayers, LuLayoutDashboard, LuPenTool, LuScissors } from 'react-icons/lu';
import { FileLibrary, type LibraryEntry } from '../components/FileUploader/FileLibrary';
import type { Side } from '../types';
import type { PdfTool } from '../features/pdf-tools/PdfTools';

const PDF_TOOLS = [
  { name: 'PDF Splitter', text: 'Split a PDF by ranges or page count.', tool: 'split', Icon: LuScissors },
  { name: 'PDF Page Organizer', text: 'Reorder, rotate, delete and extract pages.', tool: 'organize', Icon: LuLayoutDashboard },
  { name: 'PDF to Image', text: 'Save pages as JPG or PNG.', tool: 'images', Icon: LuFileOutput },
] as const;

interface Props {
  openMerger: () => void;
  openEditor: () => void;
  openConverter: () => void;
  openDocMerger: () => void;
  openPdfTool: (tool: PdfTool) => void;
  entries: LibraryEntry[];
  setEntries: (fn: (prev: LibraryEntry[]) => LibraryEntry[]) => void;
  onUse: (side: Side, file: File) => void;
}

export function Dashboard({ openMerger, openEditor, openConverter, openDocMerger, openPdfTool, entries, setEntries, onUse }: Props) {
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <section className="text-center">
        <h1 className="text-2xl font-bold tracking-tight">Put both sides of your ID on one page</h1>
        <p className="mx-auto mt-2 max-w-xl text-muted">Copy an image and press Ctrl+V (⌘V on Mac), or browse. Arrange and crop, then download a PDF, JPG or PNG.</p>
        <button className="btn-primary mt-2" onClick={openMerger}><LuIdCard aria-hidden /> Open ID Card Merger</button>
      </section>
      <section>
        <h2 className="mb-1 font-semibold">Your files</h2>
        <p className="mb-2 text-sm text-muted">Images here can be sent to the ID Card Merger. To combine PDFs, add them in the Document Merger.</p>
        <FileLibrary entries={entries} setEntries={setEntries} onUse={onUse} />
      </section>
      <section>
        <h2 className="mb-2 font-semibold">Tools</h2>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <li>
            <button onClick={openMerger} className="card h-full w-full p-4 text-left ring-2 ring-accent hover:shadow-md">
              <LuIdCard aria-hidden className="mb-2 size-6 text-accent" />
              <span className="block font-semibold">ID Card Merger</span>
              <span className="text-sm text-muted">Front and back on one page or two.</span>
              <span className="mt-2 block text-xs font-semibold text-accent">Ready to use</span>
            </button>
          </li>
          <li>
            <button onClick={openEditor} className="card h-full w-full p-4 text-left ring-2 ring-accent hover:shadow-md">
              <LuPenTool aria-hidden className="mb-2 size-6 text-accent" />
              <span className="block font-semibold">Document Layout Editor</span>
              <span className="text-sm text-muted">Arrange many images freely on one or more pages.</span>
              <span className="mt-2 block text-xs font-semibold text-accent">Ready to use</span>
            </button>
          </li>
          <li>
            <button onClick={openConverter} className="card h-full w-full p-4 text-left ring-2 ring-accent hover:shadow-md">
              <LuImage aria-hidden className="mb-2 size-6 text-accent" />
              <span className="block font-semibold">Image to PDF</span>
              <span className="text-sm text-muted">Turn JPG and PNG files into one PDF.</span>
              <span className="mt-2 block text-xs font-semibold text-accent">Ready to use</span>
            </button>
          </li>
          <li>
            <button onClick={openDocMerger} className="card h-full w-full p-4 text-left ring-2 ring-accent hover:shadow-md">
              <LuFiles aria-hidden className="mb-2 size-6 text-accent" />
              <span className="block font-semibold">Document Merger</span>
              <span className="text-sm text-muted">Combine PDFs and images into one PDF.</span>
              <span className="mt-2 block text-xs font-semibold text-accent">Ready to use</span>
            </button>
          </li>
          <li>
            <button onClick={openDocMerger} className="card h-full w-full p-4 text-left ring-2 ring-accent hover:shadow-md">
              <LuLayers aria-hidden className="mb-2 size-6 text-accent" />
              <span className="block font-semibold">PDF Merger</span>
              <span className="text-sm text-muted">Join PDFs. Opens the Document Merger.</span>
              <span className="mt-2 block text-xs font-semibold text-accent">Ready to use</span>
            </button>
          </li>
          {PDF_TOOLS.map(({ name, text, tool, Icon }) => (
            <li key={name}>
              <button onClick={() => openPdfTool(tool)} className="card h-full w-full p-4 text-left ring-2 ring-accent hover:shadow-md">
                <Icon aria-hidden className="mb-2 size-6 text-accent" />
                <span className="block font-semibold">{name}</span>
                <span className="text-sm text-muted">{text}</span>
                <span className="mt-2 block text-xs font-semibold text-accent">Ready to use</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
