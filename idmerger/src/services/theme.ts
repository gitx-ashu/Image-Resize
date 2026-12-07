/**
 * Light or dark screen theme. Follows the device until the user picks one.
 * Only that choice ("light" or "dark") is stored in the browser, never documents.
 */
export type Theme = 'light' | 'dark';
const KEY = 'cardmerge-theme';
const system = window.matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();

// Storage can be missing or blocked (private windows, some file:// setups).
function stored(): Theme | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : null;
  } catch { return null; }
}

let chosen = stored();
const current = (): Theme => chosen ?? (system.matches ? 'dark' : 'light');
const show = () => { document.documentElement.dataset.theme = current(); listeners.forEach((l) => l()); };

system.addEventListener('change', show);
show();

export const theme = {
  get: current,
  subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
  toggle() {
    chosen = current() === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(KEY, chosen); } catch { /* the choice still applies until reload */ }
    show();
  },
};
