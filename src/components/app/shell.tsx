"use client";
import {
  Bell,
  Check,
  ChevronsLeft,
  ChevronsRight,
  ChevronsUpDown,
  FileBarChart2,
  LayoutDashboard,
  Lightbulb,
  LineChart,
  ListChecks,
  LogOut,
  Menu,
  Monitor,
  Moon,
  PackageSearch,
  Plus,
  Settings,
  Sparkles,
  Store,
  Sun,
  Swords,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Suspense, useEffect, useState, type ReactNode } from "react";
import { Button, cn, Dropdown, MenuItem, Spinner, Tooltip } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { Logo } from "./bits";
import { useSession, type Theme } from "./session";

export const NAV: { group: string; items: { href: string; label: string; icon: ReactNode; badge?: "notifications" }[] }[] = [
  {
    group: "Genel",
    items: [
      { href: "/overview", label: "Genel Bakış", icon: <LayoutDashboard /> },
      { href: "/assistant", label: "AI Asistanı", icon: <Sparkles /> },
      { href: "/notifications", label: "Bildirimler", icon: <Bell />, badge: "notifications" },
    ],
  },
  {
    group: "Rekabet",
    items: [
      { href: "/competitors", label: "Rakipler", icon: <Swords /> },
      { href: "/products", label: "Ürün Analizi", icon: <PackageSearch /> },
      { href: "/market", label: "Fiyat ve Piyasa", icon: <LineChart /> },
      { href: "/opportunities", label: "Fırsatlar", icon: <Lightbulb /> },
    ],
  },
  {
    group: "Yönetim",
    items: [
      { href: "/actions", label: "Aksiyon Merkezi", icon: <ListChecks /> },
      { href: "/reports", label: "Raporlar", icon: <FileBarChart2 /> },
      { href: "/settings", label: "Mağazam ve Ayarlar", icon: <Store /> },
    ],
  },
];

function NavList({ collapsed, unread, onNavigate }: { collapsed: boolean; unread: number; onNavigate?: () => void }) {
  const path = usePathname();
  return (
    <nav className="flex flex-col gap-5">
      {NAV.map((g) => (
        <div key={g.group}>
          {!collapsed ? <div className="mb-1.5 px-3 text-[10.5px] font-semibold tracking-[0.08em] text-ink-3 uppercase">{g.group}</div> : <div className="mx-auto mb-2 h-px w-6 bg-line" />}
          <ul className="flex flex-col gap-0.5">
            {g.items.map((it) => {
              const active = path === it.href || path.startsWith(it.href + "/");
              const link = (
                <Link
                  href={it.href}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "group relative flex h-10 items-center gap-3 rounded-[var(--radius-control)] text-sm font-medium transition-colors duration-150 [&_svg]:size-[18px] [&_svg]:shrink-0",
                    collapsed ? "w-10 justify-center" : "px-3",
                    active ? "bg-accent-soft text-accent-text" : "text-ink-2 hover:bg-surface-hover hover:text-ink-1",
                  )}
                >
                  {active && <span className="absolute top-2.5 -left-3 h-5 w-[3px] rounded-r-full bg-accent" />}
                  <span className="transition-transform duration-200 group-hover:scale-110">{it.icon}</span>
                  {!collapsed && <span className="flex-1 truncate">{it.label}</span>}
                  {it.badge === "notifications" && unread > 0 && (
                    <span className={cn("grid min-w-5 place-items-center rounded-full bg-accent-solid px-1.5 text-[10.5px] font-semibold text-on-accent", collapsed && "absolute -top-1 -right-1")}>{unread > 99 ? "99+" : unread}</span>
                  )}
                </Link>
              );
              return (
                <li key={it.href} className={cn(collapsed && "flex justify-center")}>
                  {collapsed ? <Tooltip content={it.label}>{link}</Tooltip> : link}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function RailNav({ unread }: { unread: number }) {
  const path = usePathname();
  const items = NAV.flatMap((g) => g.items).filter((i) => i.href !== "/settings");
  return (
    <nav className="flex flex-col items-center gap-2.5">
      {items.map((it) => {
        const active = path === it.href || path.startsWith(it.href + "/");
        return (
          <Tooltip key={it.href} content={it.label} side="right">
            <Link
              href={it.href}
              aria-label={it.label}
              aria-current={active ? "page" : undefined}
              className={cn(
                "relative grid size-12 place-items-center rounded-2xl transition-all duration-200 [&_svg]:size-[21px] [&_svg]:stroke-[1.75]",
                active
                  ? "bg-[linear-gradient(145deg,color-mix(in_oklab,var(--accent)_30%,transparent),color-mix(in_oklab,var(--accent-2)_18%,transparent))] text-[color-mix(in_oklab,var(--accent-2)_70%,white)] shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--accent)_35%,transparent),0_8px_24px_-10px_var(--accent)]"
                  : "text-ink-3 hover:bg-surface-hover hover:text-ink-1",
              )}
            >
              {it.icon}
              {it.badge === "notifications" && unread > 0 && <span className="absolute top-2 right-2 size-2 rounded-full bg-accent ring-2 ring-[var(--rail)]" />}
            </Link>
          </Tooltip>
        );
      })}
    </nav>
  );
}

function ThemeCycle() {
  const { theme, setTheme } = useSession();
  const next: Record<Theme, Theme> = { dark: "light", light: "system", system: "dark" };
  const label = { dark: "Koyu tema", light: "Açık tema", system: "Sistem teması" }[theme];
  return (
    <Tooltip content={`${label} · değiştir`} side="right">
      <button onClick={() => setTheme(next[theme])} aria-label={`Tema: ${label}`} className="grid size-11 place-items-center rounded-2xl text-ink-3 transition hover:bg-surface-hover hover:text-ink-1 [&_svg]:size-[19px]">
        {theme === "dark" ? <Moon /> : theme === "light" ? <Sun /> : <Monitor />}
      </button>
    </Tooltip>
  );
}

function ThemeSwitch({ compact }: { compact?: boolean }) {
  const { theme, setTheme } = useSession();
  const opts: { v: Theme; icon: ReactNode; label: string }[] = [
    { v: "light", icon: <Sun className="size-4" />, label: "Açık" },
    { v: "dark", icon: <Moon className="size-4" />, label: "Koyu" },
    { v: "system", icon: <Monitor className="size-4" />, label: "Sistem" },
  ];
  return (
    <div className={cn("flex rounded-[var(--radius-control)] border border-line bg-surface-2 p-0.5", compact ? "flex-col" : "")} role="radiogroup" aria-label="Tema">
      {opts.map((o) => (
        <Tooltip key={o.v} content={`${o.label} tema`}>
          <button
            role="radio"
            aria-checked={theme === o.v}
            onClick={() => setTheme(o.v)}
            className={cn("grid size-8 place-items-center rounded-[var(--radius-sm)] transition-colors", theme === o.v ? "bg-surface-1 text-accent-text shadow-[var(--shadow-sm)] ring-1 ring-line" : "text-ink-3 hover:text-ink-1")}
          >
            {o.icon}
          </button>
        </Tooltip>
      ))}
    </div>
  );
}

function StoreSwitcher() {
  const { me, store, setStore } = useSession();
  const router = useRouter();
  if (!store) return null;
  return (
    <Dropdown
      align="left"
      width="w-72"
      trigger={() => (
        <button className="flex h-10 max-w-64 items-center gap-2.5 rounded-[var(--radius-control)] border border-line bg-surface-1 pr-2.5 pl-1.5 text-left transition-colors hover:border-line-strong">
          <span className="grid size-7 shrink-0 place-items-center rounded-[var(--radius-sm)] bg-gradient-to-br from-accent to-accent-2 text-xs font-semibold text-white">{store.name.slice(0, 1).toUpperCase()}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] leading-tight font-medium text-ink-1">{store.name}</span>
            <span className="flex items-center gap-1 text-[11px] text-ink-3">
              <span className={cn("size-1.5 rounded-full", store.status === "connected" ? "bg-success" : store.status === "setup" ? "bg-warning" : "bg-danger")} />
              {store.status === "connected" ? "Bağlı" : store.status === "setup" ? "Kurulum" : "Bağlantı yok"} · {store.domain}
            </span>
          </span>
          <ChevronsUpDown className="size-4 text-ink-3" />
        </button>
      )}
    >
      {(close) => (
        <div>
          <div className="px-2.5 pt-1 pb-2 text-[11px] font-medium tracking-wide text-ink-3 uppercase">Mağazalar</div>
          {me?.stores?.map((s) => (
            <MenuItem
              key={s.id}
              active={s.id === store.id}
              icon={s.id === store.id ? <Check /> : <Store />}
              onClick={() => {
                setStore(s.id);
                close();
                router.push(s.onboardingCompletedAt ? "/overview" : "/setup");
              }}
            >
              {s.name}
            </MenuItem>
          ))}
          <div className="my-1.5 h-px bg-line" />
          <MenuItem
            icon={<Plus />}
            onClick={() => {
              close();
              router.push("/setup?new=1");
            }}
          >
            Yeni mağaza ekle
          </MenuItem>
        </div>
      )}
    </Dropdown>
  );
}

function UserMenu() {
  const { me } = useSession();
  if (!me?.user) return null;
  const initials = me.user.name.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();
  return (
    <Dropdown
      trigger={() => (
        <button className="grid size-10 place-items-center rounded-full bg-surface-3 text-[13px] font-semibold text-ink-1 ring-1 ring-line transition hover:ring-line-strong" aria-label="Hesap">
          {initials}
        </button>
      )}
    >
      {() => (
        <div>
          <div className="px-2.5 py-2">
            <div className="truncate text-sm font-medium text-ink-1">{me.user!.name}</div>
            <div className="truncate text-xs text-ink-3">{me.user!.email}</div>
          </div>
          <div className="my-1 h-px bg-line" />
          <MenuItem icon={<Store />} onClick={() => (window.location.href = "/settings")}>
            Mağazam ve Ayarlar
          </MenuItem>
          <MenuItem
            icon={<LogOut />}
            danger
            onClick={async () => {
              await api("/auth/logout", { method: "POST" }).catch(() => {});
              localStorage.removeItem("pw-store");
              window.location.href = "/login";
            }}
          >
            Çıkış yap
          </MenuItem>
        </div>
      )}
    </Dropdown>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { me, loading, store, collapsed, setCollapsed } = useSession();
  const router = useRouter();
  const path = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const notif = useApi<{ unread: number }>(store ? `/stores/${store.id}/notifications?unread=1&limit=1` : null, { refreshMs: 45_000 });
  const unread = notif.data?.unread ?? store?.unread ?? 0;

  useEffect(() => {
    if (loading) return;
    if (!me?.user) router.replace("/login");
    else if (!me.stores?.length && path !== "/setup") router.replace("/setup");
  }, [loading, me, path, router]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- tarayıcıya özgü durumla eşitleme
  useEffect(() => setMobileOpen(false), [path]);

  if (loading || !me?.user) {
    return (
      <div className="grid min-h-screen place-items-center">
        <div className="flex flex-col items-center gap-4">
          <Logo />
          <Spinner />
        </div>
        {/* İçerik oturum doğrulanana kadar gizli kalır (sayfalar mağaza seçilmeden veri istemez). */}
        <div hidden>
          <Suspense>{children}</Suspense>
        </div>
      </div>
    );
  }
  const isSetup = path === "/setup";
  return (
    <div className="flex min-h-screen">
      {!isSetup && (
        collapsed ? (
          <aside className="sticky top-0 hidden h-screen w-[88px] shrink-0 flex-col items-center border-r border-line bg-rail py-5 lg:flex">
            <Link href="/overview" aria-label="PriceWatch ana sayfa" className="grid h-10 w-14 place-items-center rounded-full border border-line-strong bg-surface-2 text-[color-mix(in_oklab,var(--accent)_75%,white)] shadow-[0_0_24px_-6px_var(--accent)] transition hover:scale-105">
              <Sparkles className="size-5 fill-current" />
            </Link>
            <div className="mt-9 flex-1 overflow-y-auto">
              <RailNav unread={unread} />
            </div>
            <div className="flex flex-col items-center gap-1.5">
              <ThemeCycle />
              <Tooltip content="Mağazam ve Ayarlar" side="right">
                <Link href="/settings" aria-label="Mağazam ve Ayarlar" className={cn("grid size-11 place-items-center rounded-2xl transition [&_svg]:size-[20px] [&_svg]:stroke-[1.75]", path.startsWith("/settings") ? "bg-accent-soft text-accent-text" : "text-ink-3 hover:bg-surface-hover hover:text-ink-1")}>
                  <Settings />
                </Link>
              </Tooltip>
              <Tooltip content="Menüyü genişlet" side="right">
                <button onClick={() => setCollapsed(false)} aria-label="Kenar çubuğunu genişlet" className="grid size-9 place-items-center rounded-xl text-ink-3 transition hover:bg-surface-hover hover:text-ink-1">
                  <ChevronsRight className="size-4" />
                </button>
              </Tooltip>
            </div>
          </aside>
        ) : (
          <aside className="sticky top-0 hidden h-screen w-[252px] shrink-0 flex-col border-r border-line bg-rail lg:flex">
            <div className="flex h-16 items-center px-5">
              <Link href="/overview" aria-label="PriceWatch ana sayfa">
                <Logo />
              </Link>
            </div>
            <div className="flex-1 overflow-y-auto px-3.5 py-4">
              <NavList collapsed={false} unread={unread} />
            </div>
            <div className="flex items-center justify-between gap-2 border-t border-line p-3">
              <ThemeSwitch />
              <Tooltip content="Daralt">
                <Button variant="ghost" size="icon" onClick={() => setCollapsed(true)} aria-label="Kenar çubuğunu daralt">
                  <ChevronsLeft className="size-4" />
                </Button>
              </Tooltip>
            </div>
          </aside>
        )
      )}

      {mobileOpen && (
        <div className="fixed inset-0 z-[70] lg:hidden">
          <div className="absolute inset-0 animate-fade-in bg-[var(--overlay)]" onClick={() => setMobileOpen(false)} />
          <div className="absolute inset-y-0 left-0 flex w-[280px] animate-slide-in flex-col border-r border-line bg-bg-elev">
            <div className="flex h-16 items-center justify-between px-5">
              <Logo />
              <Button variant="ghost" size="icon" onClick={() => setMobileOpen(false)} aria-label="Menüyü kapat">
                <X className="size-4" />
              </Button>
            </div>
            <div className="flex-1 overflow-y-auto px-3.5 py-3">
              <NavList collapsed={false} unread={unread} onNavigate={() => setMobileOpen(false)} />
            </div>
            <div className="border-t border-line p-3">
              <ThemeSwitch />
            </div>
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-40 flex h-16 items-center gap-3 bg-[color-mix(in_oklab,var(--bg)_70%,transparent)] px-4 backdrop-blur-xl md:px-8">
          {!isSetup && (
            <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Menüyü aç">
              <Menu className="size-5" />
            </Button>
          )}
          {isSetup && <Logo />}
          {!isSetup && <StoreSwitcher />}
          <div className="flex-1" />
          {!isSetup && store && (
            <>
              <Link href="/assistant" className="hidden sm:block">
                <Button variant="soft" size="sm" icon={<Sparkles className="size-4" />}>
                  AI'a sor
                </Button>
              </Link>
              <Link href="/notifications" aria-label={`Bildirimler${unread ? ` (${unread} okunmamış)` : ""}`} className="relative grid size-10 place-items-center rounded-full text-ink-2 transition hover:bg-surface-hover hover:text-ink-1">
                <Bell className="size-[18px]" />
                {unread > 0 && <span className="absolute top-2 right-2 size-2 rounded-full bg-accent ring-2 ring-bg" />}
              </Link>
            </>
          )}
          {isSetup && <ThemeSwitch />}
          <UserMenu />
        </header>
        <main className="mx-auto w-full max-w-[1400px] flex-1 animate-fade-in px-4 pt-2 pb-8 md:px-10 md:pb-10">
          <Suspense fallback={<div className="grid min-h-[40vh] place-items-center"><Spinner /></div>}>{children}</Suspense>
        </main>
      </div>
    </div>
  );
}
