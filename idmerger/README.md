# CardMerge

Client-side ID card front/back merger. Files are processed in the browser only.

## Status
| Stage | Feature | State |
|---|---|---|
| 1-2 | Project setup, responsive dashboard | Done |
| 3 | Upload, validation, file list (reorder, remove, clear, page counts) | Done |
| 4 | ID Card Front & Back Merger, with PDF/JPG/PNG export | Done |
| 5 | Image to PDF | Done |
| 6 | Document / PDF merger | Done |
| 7 | Document Layout Editor (images) | Done |
| 8 | PDF page tools | Not built |
| 9 | Export | Done for the built tools |
| 10 | Performance, privacy, testing | Partial: covers what is built |

## Clipboard paste
Ctrl+V / ⌘V fills the front, then the back; with both filled it replaces the selected side. Each side also has a
Paste button, which may prompt for permission or be unavailable in some browsers. Pasting a screenshot or a
copied image works with PNG/JPEG data; copying a file in a file manager depends on the browser and OS.
Pasted images stay in the tab like uploaded ones. The clipboard itself is not cleared by the app.

## Perspective correction
Select a card, choose **Correct perspective**, put dots 1-4 on its corners (clockwise from top-left) and apply.
"ID card" outputs an exact 85.6 × 53.98 mm card (or turned, if portrait); "Other" estimates the ratio from edge
lengths, which is only approximate for steeply angled photos. Correction resets crop and size; position and
rotation are kept. The original stays in memory for re-editing. Lens distortion
and bent cards are not corrected. Output is at most 2400 px on the long side.

## Automatic card detection
Opening **Correct perspective** on an uncorrected photo places the dots automatically (**Auto-detect** runs it
again). Nothing is changed until you press **Straighten card**. It runs locally with no model or library:
edges, Hough lines, then the best-supported four-sided shape. It needs all four sides visible and in contrast
with the background. It can fail or choose a wrong rectangle (low contrast, patterned or cluttered backgrounds,
strong shadows, fingers over edges, another rectangle in view). On an already tightly cropped card it may pick a frame printed inside the card. It cannot tell whether a card is upside down,
and for a card rotated close to 45° dot 1 may not be its top-left. Tested on generated images only.

## Image enhancement
**Enhance image** offers text clarity, sharpen, blur, brightness, contrast, auto levels, even lighting, glare
reduction, saturation, colour-cast fix and grayscale. **Auto enhance** sets the sliders from measurements
(rule-based, no AI model). It is non-destructive: Reset restores the original, and the settings are re-applied
after perspective changes. Output is at most 3000 px on the long side. The preview is 900 px, so fine
sharpening can differ slightly in the export. It only filters existing pixels: clipped glare and heavy blur
cannot be recovered. Glare reduction can also dim legitimate white areas.

## Auto cut and enhance
On by default (checkbox in the merger; not saved across reloads). Each pasted or uploaded image is cut and
straightened to ID card size, then auto-enhanced. It is cut only when the outline is fairly confident, covers
20-80% of the picture and has roughly ID card proportions, and the image itself is not already card-shaped.
Otherwise it is only enhanced. **Use original** restores the untouched image. Perspective and enhancement
editors still work on the result. These rules were tuned on generated images, not real cards; check every result.
Turn the option off for non-ID documents.

## Print
**Print** (or Ctrl+P / ⌘P in the merger) sends only the card pages to the browser's print dialog, rendered at up
to 300 DPI, honouring the Pages selection. The Format and Quality settings do not affect printing. Set scale to
100% / "Actual size" and choose the matching paper; browsers and printer drivers can override the requested size,
and printers may clip content near the edges. If a browser ignores it (some mobile or in-app browsers), print
the downloaded PDF. The temporary print copy is removed at your next click or key press after printing.

## Document Layout Editor
Multiple JPG/PNG items on multiple pages: drag, corner resize (side handles when the ratio is unlocked),
rotate handle (Shift snaps to 15°), crop, perspective, enhance, duplicate, delete, layer order, shift-click
multi-select, align (to margins, or to each other), center on page, margins, background, borders, pages
(add, copy, reorder, delete), zoom, PDF/JPG/PNG export and print. All pages share one paper size.
Undo/redo keeps 60 steps; images needed by those steps stay in memory, so many large images or repeated
enhancements use a lot of memory. "Reset editor" frees it. PDF pages cannot be placed yet. There is no
snapping, text or shape tool, group resize or rotate, and the layout is lost on reload. Auto cut and enhance
is off by default here.

## Image to PDF
Up to 100 JPG/PNG images, one per page, with reorder, rotate and remove. Paper: A4, A5, A3, Letter, Legal or
custom; auto, portrait or landscape per page; fit, fill (trims edges) or stretch; margins; background; quality
presets or custom DPI/JPEG quality. Only small previews stay decoded; full images are processed one at a time,
though the finished PDF is still assembled in memory, so very large sets can fail on low-memory devices.
Images are re-encoded (even at Maximum), which removes photo metadata such as location and may change colour
profiles. Processing runs on the main thread. Output is PDF only; print it from a PDF viewer.

## Document / PDF Merger
Combine PDF, JPG and PNG files; reorder, rotate and delete individual pages (with undo); output one PDF.
PDF pages are copied as they are at their original size, or scaled (never trimmed) onto chosen paper. Images
get their own page or share one (2, 4 or 6). Limits: 500 pages, 300 MB of input in total.

Not preserved: bookmarks, internal page links, named destinations, interactive forms (flattened where
possible), digital signatures, attachments, accessibility tags and document metadata. Web links and common
comments stay on copied pages; pages scaled onto paper lose links and comments. Links to other pages are
removed on purpose, so a deleted page is not carried along through them. **This is not redaction**: pages can
share fonts, images or other resources, so do not rely on deletion to remove sensitive content.

Previews use PDF.js in a worker, with no downloaded fonts, character maps or image decoders. Some previews
(certain scanned-image formats, non-embedded or CJK fonts) may look different or blank; the merged PDF copies
the original page data and does not depend on the preview. Merging itself runs on the main thread. The CSP
allows workers from blob: URLs in the standalone build, for the inlined PDF.js worker.

**Deleting pages is not redaction.** Some PDFs share one list of images and fonts across all pages. In that case, data belonging only to a deleted page can remain hidden inside the output. To remove sensitive content for certain, use a dedicated redaction tool.

## Requirements and install
Node.js 20.19+ or 22.12+.

    npm install

**Not yet verified:** this project was written where packages could not be installed. `npm install`,
`npm run dev` and `npm run build` have not been run. Vite, its plugins and the React type packages
were unavailable, so the `.tsx` files have not been type-checked; `npm run build` runs that check first
and may report type errors. There is no lock file yet; commit the one `npm install` creates.

## Develop
    npm run dev          # http://localhost:5173

## Production build
    npm run build        # type check + Vite build into dist/
    npm run preview

## Standalone single file
    npm run build:standalone    # dist-standalone/cardmerge.html
This uses esbuild and Tailwind's compiler, and is the build that was tested.

## Deploy
Upload the contents of `dist/` (or just `cardmerge.html`) to any static host: your own site, GitHub Pages,
Netlify, Cloudflare Pages. No server code. `base: './'` allows a subfolder; routing uses the URL hash.
Use HTTPS. If your site injects analytics or other scripts into pages, the app's Content Security Policy
blocks them in this page; do not add third-party scripts to a page that handles IDs.

## Privacy
- No uploads, analytics, external APIs, fonts or CDNs.
- Production builds set a Content Security Policy with `connect-src 'none'`. The dev server does not.
- No localStorage, IndexedDB or service worker.
- Download URLs are revoked after 10 s; image bitmaps are closed when replaced or removed.
  Removing a file from the dashboard list does not remove a copy already loaded into the merger.
- Runtime dependencies: react, react-dom, pdf-lib, pdfjs-dist (previews), jszip, react-icons.

## Testing
    npm test             # layout geometry, file signatures, PDF placement and page size

Manual checklist: JPG front + PNG back; each layout; each paper size; rotate, crop, border;
export PDF/JPG/PNG; empty, corrupt and renamed files; image over 50 MP; phone-width screen.
In DevTools > Network, confirm no requests occur after the page loads.
Print a PDF at "Actual size" and measure a card with a ruler.

## Known limitations
- The ID merger takes JPG and PNG only, not PDF or HEIC.
- Cropping is a rectangle; card detection is used only by perspective correction.
- In custom layout, cards resize through the width/height fields (no drag handles).
- No themes, saved projects or PWA yet. The ID Card Merger has no undo/redo.
- Processing runs on the main thread (no Web Worker); very large images can pause the page briefly.
- Konva/Fabric and lucide-react are not used. Dragging uses pointer events; Lucide icons come from react-icons.
- PDF page counting reads the whole file; encrypted PDFs are rejected.
- JPG sources are re-encoded on export. Images are downsampled to the chosen DPI, never upscaled.
- JPG/PNG export of several pages downloads as a ZIP.

**Layout Editor, Correct perspective:** the output shape "Actual size (as on page)" keeps the selected area at the size it has on the page now. Its proportions are estimated from the photo, so it is not a measured real-world size. The ID Card Merger still offers the fixed ID card size (85.6 × 53.98 mm).

## PDF Tools (stage 8)

One PDF at a time. To combine files, use the Document / PDF Merger.

- **Organize & extract:** reorder, rotate, delete (with undo), view pages large, save all pages, or extract the ticked ones.
- **Split:** by ranges (`1-3, 4, 5-`, one file per entry), every N pages, or each page. Several files download as a ZIP. Numbers are positions in the arrangement shown.
- **PDF to image:** PNG or JPG at 72 to 300 DPI, all or ticked pages. Several images download as a ZIP.

Limits: 100 MB input, 500 pages, 500 split files, 500 MB output, 80 megapixels per image. Encrypted PDFs are not supported. Saved PDFs do not keep bookmarks, internal links, fillable forms or valid signatures. Removing pages is not redaction (see above).

Images are drawn by PDF.js and can differ from other viewers. Fonts not stored in the PDF are replaced by fonts on your device. Extra character maps (used by some Chinese, Japanese and Korean PDFs without embedded fonts) are not included, so such text can be missing. A damaged picture inside a PDF can also come out blank without an error, so check exported images.

## PDF decoders and content security policy

Fax (CCITT/JBIG2) and JPEG 2000 images need PDF.js's WebAssembly decoders. They are stored inside the app, along with two symbol fonts; nothing is downloaded. To run them the policy allows `'wasm-unsafe-eval'`, which permits compiling WebAssembly but not evaluating JavaScript strings. `connect-src 'none'` still blocks network requests.

## Apply last enhancement to new photos

In the ID Card Merger and Layout Editor, pressing **Apply** in Enhance saves those slider settings. While "Apply my last enhancement to new photos" is ticked (the default), each new photo gets them instead of the automatic enhancement, even if auto cut and enhance is off. Auto cut, when on, still runs first. **Forget**, or applying "Keep original", clears it. The settings are shared by both tools, kept in memory only and lost on reload. Image to PDF and the mergers do not enhance.

**Layout Editor, Fit image to page size:** makes the one selected image as large as the page allows, centred. It keeps proportions and rotation, ignores margins, and does not stretch or crop, so blank space can remain on two sides.

**Auto straighten** (ID Card Merger and Layout Editor): one click detects the card and straightens it, using the same safety rules as auto cut (card-like proportions and a confident outline). Otherwise the corner editor opens with a message. It is meant for ID-card shapes; use the corner editor for other documents. Detection can be wrong, so check the result.

## Light and dark theme

The header button switches themes. Until used, the app follows the device setting. The choice (`light` or `dark`) is saved in `localStorage` under `cardmerge-theme`; documents, images and settings are not stored. If storage is blocked, the choice lasts until reload. Document pages, previews' page areas, exports and printing keep their own colours.
