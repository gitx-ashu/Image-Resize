import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Production only (the dev server needs a websocket). connect-src 'none' makes the browser block fetch/XHR/websocket/beacon.
const CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; worker-src 'self'; font-src 'self' data:; connect-src 'none'; form-action 'none'; base-uri 'none'";
const csp = (): Plugin => ({
  name: 'csp', apply: 'build',
  transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' }],
});

export default defineConfig({ base: './', worker: { format: 'es' }, plugins: [react(), tailwindcss(), csp()] });
