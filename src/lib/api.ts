"use client";
/** İstemci API yardımcıları: CSRF belirteci, hata mesajları, SWR benzeri veri kancası. */
import { useCallback, useEffect, useState } from "react";

let csrf = "";
export function setCsrf(t: string) {
  csrf = t;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
  ) {
    super(message);
  }
}

// Oturum bilgisi gelmeden gönderilen değiştirme istekleri (ör. sayfa açılışında tercih kaydı) belirteci bekler.
let csrfLoading: Promise<void> | null = null;
async function ensureCsrf() {
  if (csrf) return;
  csrfLoading ??= fetch("/api/auth/me", { credentials: "same-origin" })
    .then((r) => (r.ok ? r.json() : null))
    .then((m: { csrfToken?: string } | null) => {
      if (m?.csrfToken && !csrf) csrf = m.csrfToken;
    })
    .catch(() => {})
    .finally(() => {
      csrfLoading = null;
    });
  await csrfLoading;
}

export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const method = init.method ?? "GET";
  if (method !== "GET" && !path.startsWith("/auth/")) await ensureCsrf();
  const res = await fetch(`/api${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(method !== "GET" ? { "x-csrf-token": csrf } : {}) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    credentials: "same-origin",
    signal: init.signal,
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const d = data as { error?: string; code?: string } | null;
    if (res.status === 401 && typeof window !== "undefined" && !path.startsWith("/auth/")) window.location.href = "/login";
    throw new ApiError(d?.error || `İstek başarısız (${res.status})`, res.status, d?.code);
  }
  return data as T;
}

const cache = new Map<string, { data: unknown; at: number }>();
const listeners = new Map<string, Set<() => void>>();

/** Önbellekli veri kancası; `mutate()` ile tazelenir, `refreshMs` ile periyodik yenilenir. */
export function useApi<T>(path: string | null, opts: { refreshMs?: number } = {}) {
  type S = { path: string | null; data: T | undefined; error: ApiError | null; done: boolean };
  const [state, setState] = useState<S>(() => ({ path, data: path ? (cache.get(path)?.data as T | undefined) : undefined, error: null, done: false }));

  const load = useCallback(async () => {
    if (!path) return;
    try {
      const d = await api<T>(path);
      cache.set(path, { data: d, at: Date.now() });
      setState((s) => (s.path === path || !s.path ? { path, data: d, error: null, done: true } : s));
    } catch (e) {
      setState((s) => (s.path === path || !s.path ? { ...s, path, error: e as ApiError, done: true } : s));
    }
  }, [path]);

  useEffect(() => {
    if (!path) return;
    let alive = true;
    void (async () => {
      await Promise.resolve();
      if (!alive) return;
      setState((s) => (s.path === path ? s : { path, data: cache.get(path)?.data as T | undefined, error: null, done: false }));
      await load();
    })();
    const set = listeners.get(path) ?? new Set();
    set.add(load);
    listeners.set(path, set);
    return () => {
      alive = false;
      set.delete(load);
    };
  }, [path, load]);

  useEffect(() => {
    if (!path || !opts.refreshMs) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, opts.refreshMs);
    return () => clearInterval(t);
  }, [path, opts.refreshMs, load]);

  // Yol değiştiyse ve yeni yolun verisi henüz yüklenmediyse önbellekteki (varsa) veri gösterilir.
  const same = state.path === path;
  const data = same ? state.data : path ? (cache.get(path)?.data as T | undefined) : undefined;
  const setData = useCallback((d: T) => setState((s) => ({ ...s, data: d })), []);
  return { data, error: same ? state.error : null, loading: Boolean(path) && !data && !(same && state.done), mutate: load, setData };
}

/** Önbellekteki, verilen önekle başlayan bütün sorguları tazeler. */
export function invalidate(prefix: string) {
  for (const [k, set] of listeners) if (k.startsWith(prefix)) for (const fn of set) void fn();
  for (const k of cache.keys()) if (k.startsWith(prefix)) cache.delete(k);
}
