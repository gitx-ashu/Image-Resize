export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
export const MAX_PDF_BYTES = 100 * 1024 * 1024;
export const MAX_PIXELS = 50_000_000;

export type FileKind = 'jpeg' | 'png' | 'pdf';
export class FileError extends Error {}

/** Identify a file by its leading bytes; the name and declared MIME type are not trusted. */
export function sniff(b: Uint8Array): FileKind | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)) return 'png';
  if (String.fromCharCode(...b.subarray(0, 5)) === '%PDF-') return 'pdf';
  return null;
}

/** Read pixel dimensions from the header, so huge images are rejected before decoding. */
export function headerSize(b: Uint8Array, kind: FileKind): { w: number; h: number } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (kind === 'png') return b.length >= 24 ? { w: v.getUint32(16), h: v.getUint32(20) } : null;
  if (kind !== 'jpeg') return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1]!;
    if (m === 0xff) { i++; continue; }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd9)) { i += 2; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { h: v.getUint16(i + 5), w: v.getUint16(i + 7) };
    }
    i += 2 + v.getUint16(i + 2);
  }
  return null;
}

export async function validateFile(file: File): Promise<FileKind> {
  if (file.size === 0) throw new FileError(`"${file.name}" is empty. Choose a different file.`);
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const kind = sniff(head);
  if (!kind) throw new FileError(`"${file.name}" is not a JPG, PNG or PDF file. Convert it to one of these and try again.`);
  const max = kind === 'pdf' ? MAX_PDF_BYTES : MAX_IMAGE_BYTES;
  if (file.size > max) throw new FileError(`"${file.name}" is larger than the ${max / 1048576} MB limit. Resize or compress it first.`);
  return kind;
}
