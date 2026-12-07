/**
 * Pixel adjustments for card photos. Pure code. Every step only re-maps or filters existing
 * pixels; nothing is generated, so text and photos are never invented.
 */
export interface EnhanceParams {
  levels: number;       // 0..100 stretch the tonal range
  whiteBalance: number; // 0..100 neutralise a colour cast
  lighting: number;     // 0..100 even out shadows
  glare: number;        // 0..100 tone down bright patches
  brightness: number;   // -100..100
  contrast: number;     // -100..100
  saturation: number;   // -100..100
  text: number;         // 0..100 darken strokes against their surroundings
  sharpen: number;      // 0..100
  blur: number;         // 0..100
  grayscale: boolean;
}

export const NEUTRAL: EnhanceParams = {
  levels: 0, whiteBalance: 0, lighting: 0, glare: 0, brightness: 0, contrast: 0,
  saturation: 0, text: 0, sharpen: 0, blur: 0, grayscale: false,
};
export const isNeutral = (p: EnhanceParams) =>
  (Object.keys(NEUTRAL) as (keyof EnhanceParams)[]).every((k) => p[k] === NEUTRAL[k]);

const luma = (d: Uint8ClampedArray, i: number) => 0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!;
const lumaPlane = (d: Uint8ClampedArray, n: number) => {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = luma(d, i * 4);
  return out;
};

function percentile(hist: Uint32Array, total: number, f: number) {
  let sum = 0;
  for (let v = 0; v < 256; v++) { sum += hist[v]!; if (sum >= total * f) return v; }
  return 255;
}
function histogram(d: Uint8ClampedArray) {
  const h = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) h[luma(d, i) | 0]!++;
  return h;
}

/** Running-sum box blur of one plane (two passes approximate a smooth filter). */
export function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  const pass = (a: Float32Array, b: Float32Array, len: number, lines: number, step: number, stride: number) => {
    for (let l = 0; l < lines; l++) {
      const at = (k: number) => a[l * stride + Math.min(len - 1, Math.max(0, k)) * step]!;
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += at(k);
      for (let k = 0; k < len; k++) {
        b[l * stride + k * step] = sum / (2 * r + 1);
        sum += at(k + r + 1) - at(k - r);
      }
    }
  };
  pass(src, tmp, w, h, 1, w);
  pass(tmp, out, h, w, w, 1);
  return out;
}

/** A smooth map of one brightness percentile per tile, used to model illumination. */
function tileMap(y: Float32Array, w: number, h: number, q: number) {
  const nx = 8, ny = Math.max(3, Math.round((8 * h) / w));
  const grid = new Float32Array(nx * ny);
  for (let gy = 0; gy < ny; gy++) for (let gx = 0; gx < nx; gx++) {
    const hist = new Uint32Array(256);
    let n = 0;
    for (let py = Math.floor((gy * h) / ny); py < Math.floor(((gy + 1) * h) / ny); py++) {
      for (let px = Math.floor((gx * w) / nx); px < Math.floor(((gx + 1) * w) / nx); px++) { hist[Math.min(255, y[py * w + px]! | 0)]!++; n++; }
    }
    grid[gy * nx + gx] = percentile(hist, n || 1, q);
  }
  const smooth = boxBlur(grid, nx, ny, 1);
  const sample = (px: number, py: number) => {
    const u = Math.min(nx - 1, Math.max(0, ((px + 0.5) / w) * nx - 0.5)), v = Math.min(ny - 1, Math.max(0, ((py + 0.5) / h) * ny - 0.5));
    const x0 = u | 0, y0 = v | 0, x1 = Math.min(nx - 1, x0 + 1), y1 = Math.min(ny - 1, y0 + 1);
    const a = smooth[y0 * nx + x0]!, b = smooth[y0 * nx + x1]!, c = smooth[y1 * nx + x0]!, e = smooth[y1 * nx + x1]!;
    const top = a + (b - a) * (u - x0);
    return top + (c + (e - c) * (u - x0) - top) * (v - y0);
  };
  return { sample, values: smooth };
}

/** Colour cast measured on the brightest unclipped, nearly neutral pixels. */
function castGains(d: Uint8ClampedArray): [number, number, number] {
  const cut = Math.max(100, percentile(histogram(d), d.length / 4, 0.75));
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) {
    const max = Math.max(d[i]!, d[i + 1]!, d[i + 2]!), min = Math.min(d[i]!, d[i + 1]!, d[i + 2]!);
    if (luma(d, i) >= cut && max < 252 && (max - min) / max < 0.22) { r += d[i]!; g += d[i + 1]!; b += d[i + 2]!; n++; }
  }
  if (n < d.length / 4 / 100) return [1, 1, 1];
  const grey = (r + g + b) / 3;
  const limit = (v: number) => Math.min(1.18, Math.max(0.85, v));
  return [limit(grey / r), limit(grey / g), limit(grey / b)];
}

/** Adds a luminance change to all channels, which keeps hue. */
const shift = (d: Uint8ClampedArray, i: number, delta: number) => {
  d[i] = d[i]! + delta; d[i + 1] = d[i + 1]! + delta; d[i + 2] = d[i + 2]! + delta;
};

/** Modifies `d` in place. Filter sizes scale with the image, so previews match the final result. */
export function enhance(d: Uint8ClampedArray, w: number, h: number, p: EnhanceParams): void {
  const n = w * h, long = Math.max(w, h);

  if (p.whiteBalance > 0) {
    const gains = castGains(d), s = p.whiteBalance / 100;
    for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) d[i + c] = d[i + c]! * (1 + (gains[c]! - 1) * s);
  }
  if (p.lighting > 0) {
    const map = tileMap(lumaPlane(d, n), w, h, 0.9);
    const sorted = [...map.values].sort((a, b) => a - b);
    const target = sorted[(sorted.length * 3) >> 2]!, s = p.lighting / 100;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const gain = Math.min(1.8, Math.max(0.8, target / Math.max(40, map.sample(x, y))));
      const i = (y * w + x) * 4, k = 1 + (gain - 1) * s;
      for (let c = 0; c < 3; c++) d[i + c] = d[i + c]! * k;
    }
  }
  let lo = 0, hi = 255;
  if (p.levels > 0) {
    const hist = histogram(d), s = p.levels / 100;
    const black = percentile(hist, n, 0.01), white = percentile(hist, n, 0.99);
    if (white - black > 30) { lo = black * s; hi = 255 - (255 - white) * s; }
  }
  const slope = p.contrast >= 0 ? 1 + p.contrast / 100 : 1 + p.contrast / 200;
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) lut[v] = (((v - lo) * 255) / (hi - lo) - 128) * slope + 128 + p.brightness * 1.1;
  const sat = p.grayscale ? 0 : 1 + p.saturation / 100;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = lut[d[i]!]!; d[i + 1] = lut[d[i + 1]!]!; d[i + 2] = lut[d[i + 2]!]!;
    if (sat !== 1) {
      const l = luma(d, i);
      for (let c = 0; c < 3; c++) d[i + c] = l + (d[i + c]! - l) * sat;
    }
  }
  // After the tonal stretch, which would otherwise push bright patches back to white.
  if (p.glare > 0) {
    const map = tileMap(lumaPlane(d, n), w, h, 0.5), s = p.glare / 100;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, l = luma(d, i);
      const knee = Math.max(150, map.sample(x, y) + 15);
      if (l > knee) shift(d, i, -(l - knee) * 0.75 * s);
    }
  }
  if (p.blur > 0) {
    const radius = Math.max(1, Math.round((long / 400) * (p.blur / 100) * 2));
    const mix = Math.min(1, p.blur / 25);
    for (let c = 0; c < 3; c++) {
      const plane = new Float32Array(n);
      for (let i = 0; i < n; i++) plane[i] = d[i * 4 + c]!;
      const soft = boxBlur(boxBlur(plane, w, h, radius), w, h, radius);
      for (let i = 0; i < n; i++) d[i * 4 + c] = plane[i]! + (soft[i]! - plane[i]!) * mix;
    }
  }
  if (p.text > 0) {
    const y = lumaPlane(d, n), local = boxBlur(y, w, h, Math.max(3, Math.round(long / 100))), s = p.text / 100;
    for (let i = 0; i < n; i++) {
      const diff = y[i]! - local[i]!;
      if (Math.abs(diff) < 4) continue; // leave flat areas and noise alone
      shift(d, i * 4, diff * s * (diff < 0 ? 1.1 : 0.35));
    }
  }
  if (p.sharpen > 0) {
    const y = lumaPlane(d, n), r = Math.max(1, Math.round(long / 1200)), soft = boxBlur(y, w, h, r), s = (p.sharpen / 100) * 1.8;
    for (let i = 0; i < n; i++) {
      const diff = y[i]! - soft[i]!;
      if (Math.abs(diff) >= 2) shift(d, i * 4, Math.max(-50, Math.min(50, diff * s)));
    }
  }
}

export interface AutoResult { params: EnhanceParams; notes: string[] }

/** Chooses conservative settings from measurements of the photo. Pass a downscaled copy. */
export function autoEnhance(d: Uint8ClampedArray, w: number, h: number): AutoResult {
  const n = w * h, p: EnhanceParams = { ...NEUTRAL }, notes: string[] = [];
  const hist = histogram(d), low = percentile(hist, n, 0.01), high = percentile(hist, n, 0.99), mid = percentile(hist, n, 0.5);
  if (low > 25 || high < 230) { p.levels = 60; notes.push('stretched a flat tonal range'); }
  if (mid < 90) { p.brightness = Math.round(Math.min(25, (90 - mid) / 2)); notes.push('brightened a dark photo'); }
  const gains = castGains(d);
  if (Math.max(...gains) - Math.min(...gains) > 0.07) { p.whiteBalance = 60; notes.push('reduced a colour cast'); }

  const y = lumaPlane(d, n);
  const bright = [...tileMap(y, w, h, 0.9).values].sort((a, b) => a - b);
  const spread = (bright[Math.floor(bright.length * 0.9)]! - bright[Math.floor(bright.length * 0.1)]!) / Math.max(1, bright[bright.length >> 1]!);
  if (spread > 0.18) { p.lighting = Math.round(Math.min(65, spread * 160)); notes.push('evened out the lighting'); }

  // Glare: a small clipped area that stands far above its surroundings.
  const base = tileMap(y, w, h, 0.5);
  let hot = 0;
  for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) if (y[py * w + px]! > 248 && base.sample(px, py) < 205) hot++;
  if (hot / n > 0.004 && hot / n < 0.12) { p.glare = 35; notes.push('toned down possible glare'); }

  // Edge strength relative to tonal range indicates how soft the photo is.
  const edges: number[] = [];
  for (let py = 1; py < h - 1; py++) for (let px = 1; px < w - 1; px++) {
    const i = py * w + px;
    edges.push(Math.abs(y[i + 1]! - y[i - 1]!) + Math.abs(y[i + w]! - y[i - w]!));
  }
  edges.sort((a, b) => a - b);
  const crisp = (edges[Math.floor(edges.length * 0.98)] ?? 0) / Math.max(40, high - low);
  p.sharpen = crisp < 0.35 ? 55 : 25;
  p.text = 25;
  notes.push(crisp < 0.35 ? 'sharpened a soft photo' : 'lightly sharpened text');
  return { params: p, notes };
}
