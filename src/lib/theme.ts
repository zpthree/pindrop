import { writable } from 'svelte/store';

const storageKey = 'fieldnotes-theme';
export type ThemeChoice = 'system' | 'dark' | 'light';

function normalize(value: string | null | undefined): ThemeChoice {
 return value === 'light' || value === 'dark' ? value : 'system';
}

const preference = writable<ThemeChoice>('system', set => {
 if (typeof window === 'undefined') return;
 set(normalize(document.documentElement.dataset.theme));
 function sync(event: StorageEvent) {
  if (event.key !== storageKey) return;
  const next = normalize(event.newValue);
  document.documentElement.dataset.theme = next;
  set(next);
 }
 window.addEventListener('storage', sync);
 return () => window.removeEventListener('storage', sync);
});

export const theme = {
 subscribe: preference.subscribe,
 set(value: string) {
  const next = normalize(value);
  document.documentElement.dataset.theme = next;
  preference.set(next);
  try { localStorage.setItem(storageKey, next); } catch {}
 }
};
