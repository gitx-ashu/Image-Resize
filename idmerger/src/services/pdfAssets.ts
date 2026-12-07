/// <reference types="vite/client" />
/**
 * Decoders and fonts PDF.js needs for some pages. They are built into the app as data,
 * so nothing is fetched (the content security policy blocks fetching).
 * The standalone build swaps this module for one that does the same without Vite.
 */
import jbig2 from 'pdfjs-dist/wasm/jbig2.wasm?inline';
import openjpeg from 'pdfjs-dist/wasm/openjpeg.wasm?inline';
import symbol from 'pdfjs-dist/standard_fonts/FoxitSymbol.pfb?inline';
import dingbats from 'pdfjs-dist/standard_fonts/FoxitDingbats.pfb?inline';

const data: Record<string, string> = {
  'jbig2.wasm': jbig2, 'openjpeg.wasm': openjpeg, 'FoxitSymbol.pfb': symbol, 'FoxitDingbats.pfb': dingbats,
};

export async function pdfAsset(name: string): Promise<Uint8Array> {
  const url = data[name];
  if (!url) throw new Error(`${name} is not included.`);
  return Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (c) => c.charCodeAt(0));
}
