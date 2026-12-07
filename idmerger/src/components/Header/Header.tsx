import { useSyncExternalStore } from 'react';
import { LuIdCard, LuMoon, LuShieldCheck, LuSun } from 'react-icons/lu';
import { theme } from '../../services/theme';

export type Route = 'home' | 'id-card' | 'editor' | 'image-to-pdf' | 'merger' | 'pdf-tools';
export const HASH: Record<Route, string> = { home: '/', 'id-card': '/id-card', editor: '/editor', 'image-to-pdf': '/image-to-pdf', merger: '/merger', 'pdf-tools': '/pdf-tools' };

export function Header({ route, go }: { route: Route; go: (r: Route) => void }) {
  const dark = useSyncExternalStore(theme.subscribe, theme.get) === 'dark';
  return (
    <header className="border-b border-line bg-surface">
      <div className="flex flex-wrap items-center gap-2 px-3 py-1">
        <span className="flex items-center gap-2 font-bold"><LuIdCard aria-hidden className="size-6 text-accent" /> CardMerge</span>
        <nav className="ml-auto flex flex-wrap justify-end gap-1" aria-label="Main">
          {([['home', 'Dashboard'], ['id-card', 'ID Card Merger'], ['editor', 'Layout Editor'], ['image-to-pdf', 'Image to PDF'], ['merger', 'Merger'], ['pdf-tools', 'PDF Tools']] as const).map(([r, label]) => (
            <a key={r} href={`#${HASH[r]}`} aria-current={route === r ? 'page' : undefined}
              onClick={(e) => { e.preventDefault(); go(r); }}
              className={`rounded-lg px-2 py-1 text-sm ${route === r ? 'bg-accent/10 font-semibold text-accent' : 'text-muted'}`}>{label}</a>
          ))}
        </nav>
        <button type="button" className="btn" onClick={theme.toggle} title={dark ? 'Switch to light theme' : 'Switch to dark theme'}>
          {dark ? <><LuSun aria-hidden /> Light</> : <><LuMoon aria-hidden /> Dark</>}
          <span className="sr-only"> theme</span>
        </button>
      </div>
      <p className="flex items-center justify-center gap-1.5 border-t border-line bg-privacy px-3 py-0.5 text-center text-xs text-privacy-ink">
        <LuShieldCheck aria-hidden className="shrink-0" />
        Your files never leave your device. All document processing happens locally in your browser.
      </p>
    </header>
  );
}
