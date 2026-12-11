"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, setCsrf } from "@/lib/api";

export type Theme = "system" | "light" | "dark";
export type StoreSummary = { id: string; name: string; domain: string; platform: string; status: string; logoUrl: string | null; onboardingCompletedAt: string | null; unread: number };
export type Me = {
  user: { id: string; email: string; name: string } | null;
  csrfToken?: string;
  preferences?: { theme: Theme; sidebarCollapsed: boolean; activeStoreId: string | null; notificationPrefs: Record<string, boolean> };
  stores?: StoreSummary[];
  features?: { ai: boolean; appCredentials: boolean };
};

type Ctx = {
  me: Me | null;
  loading: boolean;
  store: StoreSummary | null;
  setStore: (id: string) => void;
  refresh: () => Promise<Me | null>;
  theme: Theme;
  setTheme: (t: Theme) => void;
  collapsed: boolean;
  setCollapsed: (v: boolean) => void;
};

const SessionCtx = createContext<Ctx | null>(null);

export function useSession() {
  const c = useContext(SessionCtx);
  if (!c) throw new Error("SessionProvider eksik");
  return c;
}

/** Aktif mağaza kimliğini döndürür (sayfalar mağaza yolu kurmak için kullanır). */
export function useStoreId() {
  return useSession().store?.id ?? null;
}

function applyTheme(t: Theme, animate = true) {
  const dark = t === "dark" || (t === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  const el = document.documentElement;
  if (animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    el.classList.add("theme-transition");
    setTimeout(() => el.classList.remove("theme-transition"), 320);
  }
  el.setAttribute("data-theme", dark ? "dark" : "light");
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [storeId, setStoreId] = useState<string | null>(null);
  const [theme, setThemeState] = useState<Theme>("system");
  const [collapsed, setCollapsedState] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const m = await api<Me>("/auth/me");
      setMe(m);
      if (m.csrfToken) setCsrf(m.csrfToken);
      if (m.preferences) {
        setCollapsedState(m.preferences.sidebarCollapsed);
        const local = (localStorage.getItem("pw-theme") as Theme | null) ?? m.preferences.theme;
        setThemeState(local);
        if (!localStorage.getItem("pw-theme")) {
          localStorage.setItem("pw-theme", m.preferences.theme);
          applyTheme(m.preferences.theme, false);
        }
        const stored = localStorage.getItem("pw-store");
        const ids = (m.stores ?? []).map((s) => s.id);
        setStoreId((cur) => (cur && ids.includes(cur) ? cur : stored && ids.includes(stored) ? stored : m.preferences!.activeStoreId && ids.includes(m.preferences!.activeStoreId) ? m.preferences!.activeStoreId : (ids[0] ?? null)));
      }
      return m;
    } catch {
      setMe({ user: null });
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- açılışta oturum ve tarayıcı tercihleriyle eşitleme
    void refresh();
    setThemeState((localStorage.getItem("pw-theme") as Theme | null) ?? "system");
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => (localStorage.getItem("pw-theme") ?? "system") === "system" && applyTheme("system");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [refresh]);

  const setTheme = useCallback((t: Theme) => {
    localStorage.setItem("pw-theme", t);
    setThemeState(t);
    applyTheme(t);
    void api("/me/preferences", { method: "PUT", body: { theme: t } }).catch(() => {});
  }, []);

  const setCollapsed = useCallback((v: boolean) => {
    setCollapsedState(v);
    void api("/me/preferences", { method: "PUT", body: { sidebarCollapsed: v } }).catch(() => {});
  }, []);

  const setStore = useCallback((id: string) => {
    setStoreId(id);
    localStorage.setItem("pw-store", id);
    void api("/me/preferences", { method: "PUT", body: { activeStoreId: id } }).catch(() => {});
  }, []);

  const store = useMemo(() => me?.stores?.find((s) => s.id === storeId) ?? null, [me, storeId]);
  const value = useMemo(() => ({ me, loading, store, setStore, refresh, theme, setTheme, collapsed, setCollapsed }), [me, loading, store, setStore, refresh, theme, setTheme, collapsed, setCollapsed]);
  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>;
}
