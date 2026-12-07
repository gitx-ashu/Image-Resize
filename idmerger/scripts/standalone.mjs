// Builds the whole app into one self-contained HTML file (needs only esbuild and tailwindcss).
import { build } from 'esbuild';
import { compile } from 'tailwindcss';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });

// PDF.js worker, bundled as a classic script and started from a blob URL.
const worker = (await build({
  entryPoints: [require.resolve('pdfjs-dist/legacy/build/pdf.worker.min.mjs')], bundle: true, minify: true, write: false,
  format: 'iife', logLevel: 'error', legalComments: 'eof',
})).outputFiles[0].text;
const inlineWorker = {
  name: 'inline-pdf-worker',
  setup(b) {
    b.onResolve({ filter: /\/pdfWorker$/ }, () => ({ path: 'pdf-worker', namespace: 'inline' }));
    b.onLoad({ filter: /.*/, namespace: 'inline' }, () => ({
      loader: 'js',
      contents: `const source = ${JSON.stringify(worker)};
        export const createPdfWorker = () => new Worker(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })));`,
    }));
  },
};

// PDF.js image decoders and symbol fonts, stored in the page and handed over from memory.
const assetFiles = ['wasm/jbig2.wasm', 'wasm/openjpeg.wasm', 'standard_fonts/FoxitSymbol.pfb', 'standard_fonts/FoxitDingbats.pfb'];
const pdfRoot = dirname(require.resolve('pdfjs-dist/package.json'));
const assets = Object.fromEntries(assetFiles.map((f) => [f.split('/')[1], readFileSync(join(pdfRoot, f)).toString('base64')]));
const inlineAssets = {
  name: 'inline-pdf-assets',
  setup(b) {
    b.onResolve({ filter: /\/pdfAssets$/ }, () => ({ path: 'pdf-assets', namespace: 'assets' }));
    b.onLoad({ filter: /.*/, namespace: 'assets' }, () => ({
      loader: 'js',
      contents: `const data = ${JSON.stringify(assets)};
        export const pdfAsset = async (name) => {
          if (!data[name]) throw new Error(name + ' is not included.');
          return Uint8Array.from(atob(data[name]), (c) => c.charCodeAt(0));
        };`,
    }));
  },
};

const js = (await build({
  entryPoints: ['src/main.tsx'], bundle: true, minify: true, write: false, format: 'iife', jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' }, loader: { '.css': 'empty' },
  nodePaths: (process.env.NODE_PATH ?? '').split(':').filter(Boolean), legalComments: 'eof', plugins: [inlineWorker, inlineAssets], logLevel: 'error',
})).outputFiles[0].text.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');

const compiler = await compile(readFileSync('src/index.css', 'utf8'), {
  loadStylesheet: async (id) => {
    const path = require.resolve(id === 'tailwindcss' ? 'tailwindcss/index.css' : id);
    return { path, base: dirname(path), content: readFileSync(path, 'utf8') };
  },
});
const classes = new Set(walk('src').filter((f) => f.endsWith('.tsx')).flatMap((f) => readFileSync(f, 'utf8').split(/[\s"'`]+/)));
const css = compiler.build([...classes]);

const hash = createHash('sha256').update(js).digest('base64');
const csp = `default-src 'none'; script-src 'sha256-${hash}' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src blob: data:; worker-src blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'`;
mkdirSync('dist-standalone', { recursive: true });
writeFileSync('dist-standalone/cardmerge.html', `<!doctype html>
<html lang="en"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0"><title>CardMerge</title>
<style>${css}</style></head><body><div id="root"></div><script>${js}</script></body></html>`);
console.log('dist-standalone/cardmerge.html');
