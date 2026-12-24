import { useEffect, useState } from 'react';

// Night is the default look. The choice is remembered on this phone only.
export type Mode = 'dark' | 'light';
const KEY = 'ar-mode';
const listeners = new Set<(m: Mode) => void>();

function read(): Mode {
  try { return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark'; } catch { return 'dark'; }
}

function apply(mode: Mode) {
  document.documentElement.dataset.mode = mode;
  const meta = document.querySelector('meta[name="theme-color"]');
  meta?.setAttribute('content', mode === 'dark' ? '#0e1916' : '#eef1ec');
}

apply(read());

export function setMode(mode: Mode) {
  try { localStorage.setItem(KEY, mode); } catch { /* private mode: still switch for this visit */ }
  apply(mode);
  listeners.forEach((fn) => fn(mode));
}

export function useMode() {
  const [mode, set] = useState<Mode>(read);
  useEffect(() => { listeners.add(set); return () => { listeners.delete(set); }; }, []);
  return { mode, toggle: () => setMode(mode === 'dark' ? 'light' : 'dark') };
}
