import { useCallback, useEffect, useRef, useState } from 'react';
export class ApiError extends Error { constructor(public status: number, m: string) { super(m); } }
export async function api<T = any>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, json.error || 'The server did not answer. Try again.');
  return json;
}
/** Loads a path and keeps it fresh. Old answers that arrive late are dropped. */
export function useLive<T = any>(path: string | null, everyMs: number) {
  const [data, setData] = useState<T | null>(null), [error, setError] = useState<ApiError | null>(null);
  const turn = useRef(0);
  const load = useCallback(async () => {
    if (!path) return;
    const mine = ++turn.current;
    try { const d = await api<T>(path); if (mine === turn.current) { setData(d); setError(null); } }
    catch (e) { if (mine === turn.current) setError(e as ApiError); }
  }, [path]);
  useEffect(() => {
    setData(null); void load();
    const t = setInterval(() => { if (!document.hidden) void load(); }, everyMs);
    return () => { clearInterval(t); turn.current++; };
  }, [load, everyMs]);
  return { data, error, reload: load };
}
export const time = (s: string) => new Date(s).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
export const when = (s: string | null) => (s ? new Date(s).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : 'Not yet');
