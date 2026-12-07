export const MM_PER_INCH = 25.4;
export const mmToPt = (mm: number) => (mm * 72) / MM_PER_INCH;
export const mmToPx = (mm: number, dpi: number) => (mm * dpi) / MM_PER_INCH;
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const round1 = (v: number) => Math.round(v * 10) / 10;
export const formatBytes = (b: number) =>
  b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(1)} MB`;
