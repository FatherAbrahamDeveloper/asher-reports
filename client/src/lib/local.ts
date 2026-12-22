// Small wrapper around localStorage for unsent reports and drafts on this phone.
// Only the signed-in person's own unsent work is kept here; it's removed on sign-out.
const PREFIX = 'ar.';

export function readLocal<T>(key: string): T | null {
  try {
    const v = localStorage.getItem(PREFIX + key);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}
export function writeLocal(key: string, value: unknown) {
  try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch { /* storage full or blocked */ }
}
export function removeLocal(key: string) {
  try { localStorage.removeItem(PREFIX + key); } catch { /* ignore */ }
}
export function clearLocalData() {
  try {
    Object.keys(localStorage).filter((k) => k.startsWith(PREFIX)).forEach((k) => localStorage.removeItem(k));
  } catch { /* ignore */ }
}
export const newKey = () => (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);
