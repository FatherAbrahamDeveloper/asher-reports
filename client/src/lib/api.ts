// Small fetch wrapper. The access token lives in memory only; the refresh token is an httpOnly cookie.
export type FieldError = { field: string; message: string };

export class ApiError extends Error {
  status: number;
  code: string;
  details?: FieldError[];
  constructor(status: number, code: string, message: string, details?: FieldError[]) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
  fieldErrors(): Record<string, string> {
    return Object.fromEntries((this.details ?? []).map((d) => [d.field, d.message]));
  }
}

let accessToken: string | null = null;
let onSessionLost: (() => void) | null = null;
export const setAccessToken = (t: string | null) => { accessToken = t; };
export const setSessionLostHandler = (fn: () => void) => { onSessionLost = fn; };

let refreshing: Promise<boolean> | null = null;
export function refreshSession(): Promise<boolean> {
  refreshing ??= fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'include' })
    .then(async (r) => {
      if (!r.ok) { accessToken = null; return false; }
      accessToken = (await r.json()).data.accessToken;
      return true;
    })
    .catch(() => false)
    .finally(() => { refreshing = null; });
  return refreshing;
}

async function parse(r: Response) {
  const body = await r.json().catch(() => null);
  if (r.ok) return body?.data;
  const e = body?.error;
  throw new ApiError(r.status, e?.code ?? 'ERROR', e?.message ?? `Request failed (${r.status})`, e?.details);
}

export async function api<T = unknown>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const doFetch = () => {
    const headers = new Headers(init.headers);
    if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
    if (init.json !== undefined) headers.set('Content-Type', 'application/json');
    return fetch(`/api/v1${path}`, {
      ...init, headers, credentials: 'include',
      body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
    });
  };
  let r: Response;
  try {
    r = await doFetch();
  } catch {
    throw new ApiError(0, 'OFFLINE', 'No internet connection. Please check your network and try again.');
  }
  if (r.status === 401 && accessToken && !path.startsWith('/auth/login')) {
    if (await refreshSession()) r = await doFetch();
    else onSessionLost?.();
  }
  return parse(r);
}

/** Downloads a file (e.g. an Excel export) that needs the access token. */
export async function apiDownload(path: string): Promise<void> {
  const go = () => fetch(`/api/v1${path}`, { headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {}, credentials: 'include' });
  let r = await go();
  if (r.status === 401 && (await refreshSession())) r = await go();
  if (!r.ok) { await parse(r); return; }
  const name = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') ?? '')?.[1] ?? 'export.xlsx';
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Fetches an image that needs the access token (e.g. staff photos) and returns an object URL. */
export async function apiImage(path: string): Promise<string> {
  const r = await fetch(`/api/v1${path}`, { headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {} });
  if (!r.ok) throw new ApiError(r.status, 'IMAGE', 'Could not load image');
  return URL.createObjectURL(await r.blob());
}
