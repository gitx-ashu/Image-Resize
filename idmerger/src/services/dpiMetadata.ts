/** Canvas output carries no usable print resolution, so write it in; otherwise pages print at the wrong size. */
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
export function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function setPngDpi(png: Uint8Array, dpi: number): Uint8Array<ArrayBuffer> {
  const chunk = new Uint8Array(21);
  const v = new DataView(chunk.buffer);
  const ppm = Math.round(dpi / 0.0254);
  v.setUint32(0, 9);
  chunk.set([0x70, 0x48, 0x59, 0x73], 4); // pHYs
  v.setUint32(8, ppm);
  v.setUint32(12, ppm);
  chunk[16] = 1;
  v.setUint32(17, crc32(chunk.subarray(4, 17)));
  // Copy chunks, dropping any existing pHYs, and insert ours right after IHDR (ends at byte 33).
  const parts: Uint8Array[] = [png.subarray(0, 33), chunk];
  const src = new DataView(png.buffer, png.byteOffset, png.byteLength);
  for (let i = 33; i + 12 <= png.length;) {
    const end = i + 12 + src.getUint32(i);
    if (String.fromCharCode(...png.subarray(i + 4, i + 8)) !== 'pHYs') parts.push(png.subarray(i, end));
    i = end;
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export function setJpegDpi(jpg: Uint8Array, dpi: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(jpg);
  const isJfif = out[2] === 0xff && out[3] === 0xe0 && String.fromCharCode(...out.subarray(6, 10)) === 'JFIF';
  if (!isJfif) return out;
  out[13] = 1; // dots per inch
  out[14] = dpi >> 8; out[15] = dpi & 255;
  out[16] = dpi >> 8; out[17] = dpi & 255;
  return out;
}
