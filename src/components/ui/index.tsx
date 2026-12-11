"use client";
/**
 * PriceWatch arayüz bileşenleri. Yalnızca tasarım tokenlarını kullanır (globals.css); sabit renk yok.
 * Köşe sistemi: kart 20 (rounded-[var(--radius-card)]), iç öğe 14, kontrol 12, küçük 8, hap 999.
 */
import clsx, { type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Info, Loader2, X, XCircle } from "lucide-react";
import { createContext, forwardRef, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export const cn = (...a: ClassValue[]) => twMerge(clsx(a));

// ───────────────────────────── yüzeyler

export function Card({ className, children, interactive, as: As = "div", ...rest }: React.HTMLAttributes<HTMLDivElement> & { interactive?: boolean; as?: "div" | "section" | "article" }) {
  return (
    <As
      className={cn(
        "rounded-[var(--radius-card)] border border-line bg-surface-1 shadow-[var(--shadow-card)]",
        interactive && "transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-0.5 hover:border-line-strong hover:shadow-[var(--shadow-pop)]",
        className,
      )}
      {...rest}
    >
      {children}
    </As>
  );
}

export function CardHeader({ title, subtitle, action, icon, className }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode; icon?: ReactNode; className?: string }) {
  // Referans biçimi: "İkon  Başlık · kısa alt başlık" tek satırda; uzun alt başlık alt satıra iner.
  const inline = typeof subtitle === "string" && subtitle.length <= 34;
  return (
    <div className={cn("flex items-start justify-between gap-3 px-5 pt-5 pb-3", className)}>
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-2.5">
          {icon && <span className="shrink-0 text-ink-1 [&>svg]:size-[18px] [&>svg]:stroke-[1.75]">{icon}</span>}
          <h3 className="truncate text-[15px] font-semibold tracking-tight text-ink-1">{title}</h3>
          {inline && subtitle && <span className="hidden truncate text-[13px] text-ink-3 sm:inline">· {subtitle}</span>}
        </div>
        {subtitle && !inline && <p className={cn("mt-1 text-[13px] text-ink-3", icon && "pl-[28px]")}>{subtitle}</p>}
        {subtitle && inline && <p className={cn("mt-1 text-[13px] text-ink-3 sm:hidden", icon && "pl-[28px]")}>{subtitle}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function PageHeader({ title, description, actions, eyebrow }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
      <div className="min-w-0">
        {eyebrow && <div className="mb-1.5 text-xs font-medium tracking-wide text-accent-text uppercase">{eyebrow}</div>}
        <h1 className="font-display text-[26px] leading-tight font-semibold tracking-tight text-ink-1 md:text-[28px]">{title}</h1>
        {description && <p className="mt-1.5 max-w-2xl text-sm text-ink-2">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

// ───────────────────────────── düğmeler

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" | "danger" | "soft"; size?: "sm" | "md" | "lg" | "icon"; loading?: boolean; icon?: ReactNode };

export const Button = forwardRef<HTMLButtonElement, BtnProps>(function Button({ variant = "secondary", size = "md", loading, icon, className, children, disabled, ...rest }, ref) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        "inline-flex select-none items-center justify-center gap-2 rounded-[var(--radius-control)] font-medium whitespace-nowrap transition-[background-color,border-color,color,transform,box-shadow] duration-150 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-55",
        size === "sm" && "h-8 px-3 text-[13px]",
        size === "md" && "h-10 px-4 text-sm",
        size === "lg" && "h-11 px-5 text-[15px]",
        size === "icon" && "size-9",
        variant === "primary" && "bg-accent-solid text-on-accent shadow-[0_6px_18px_-8px_var(--accent)] hover:bg-accent-hover",
        variant === "secondary" && "border border-line bg-surface-1 text-ink-1 hover:border-line-strong hover:bg-surface-hover",
        variant === "ghost" && "text-ink-2 hover:bg-surface-hover hover:text-ink-1",
        variant === "soft" && "bg-accent-soft text-accent-text hover:brightness-105",
        variant === "danger" && "bg-danger text-white hover:brightness-110",
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="size-4 animate-spin" /> : icon}
      {children}
    </button>
  );
});

// ───────────────────────────── rozetler

export type Tone = "neutral" | "accent" | "success" | "warning" | "danger" | "info";
const toneCls: Record<Tone, string> = {
  neutral: "bg-surface-3 text-ink-2",
  accent: "bg-accent-soft text-accent-text",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
  info: "bg-info-soft text-info",
};

export function Badge({ tone = "neutral", children, className, dot, icon }: { tone?: Tone; children: ReactNode; className?: string; dot?: boolean; icon?: ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap", toneCls[tone], className)}>
      {dot && <span className="size-1.5 rounded-full bg-current" />}
      {icon}
      {children}
    </span>
  );
}

// ───────────────────────────── form

const fieldCls =
  "h-10 w-full rounded-[var(--radius-control)] border border-line bg-surface-1 px-3 text-sm text-ink-1 placeholder:text-ink-3 transition-[border-color,box-shadow] outline-none hover:border-line-strong focus:border-accent focus:shadow-[0_0_0_3px_var(--ring)] disabled:opacity-60";

export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement> & { icon?: ReactNode }>(function Input({ className, icon, ...rest }, ref) {
  if (!icon) return <input ref={ref} className={cn(fieldCls, className)} {...rest} />;
  return (
    <div className={cn("relative", className)}>
      <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3">{icon}</span>
      <input ref={ref} className={cn(fieldCls, "pl-9")} {...rest} />
    </div>
  );
});

export const Textarea = forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...rest }, ref) {
  return <textarea ref={ref} className={cn(fieldCls, "h-auto min-h-24 py-2.5 leading-relaxed", className)} {...rest} />;
});

export function Select({ className, children, ...rest }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cn(fieldCls, "cursor-pointer appearance-none bg-[length:16px] bg-[right_10px_center] bg-no-repeat pr-9", className)} style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")" }} {...rest}>
      {children}
    </select>
  );
}

export function Field({ label, hint, error, children, htmlFor }: { label: ReactNode; hint?: ReactNode; error?: string | null; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-[13px] font-medium text-ink-2">
        {label}
      </label>
      {children}
      {error ? <p className="text-xs text-danger">{error}</p> : hint ? <p className="text-xs text-ink-3">{hint}</p> : null}
    </div>
  );
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; disabled?: boolean }) {
  return (
    <label className={cn("inline-flex cursor-pointer items-center gap-2.5 text-sm text-ink-2", disabled && "opacity-60")}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn("relative h-6 w-10 rounded-full transition-colors", checked ? "bg-accent-solid" : "bg-surface-3 ring-1 ring-line-strong ring-inset")}
      >
        <span className={cn("absolute top-1 left-1 size-4 rounded-full bg-white shadow transition-transform", checked && "translate-x-4")} />
      </button>
      {label}
    </label>
  );
}

// ───────────────────────────── sekmeler ve segment

export function Tabs<T extends string>({ value, onChange, items, className }: { value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode; count?: number | null }[]; className?: string }) {
  return (
    <div role="tablist" className={cn("inline-flex max-w-full gap-1 overflow-x-auto rounded-[var(--radius-control)] border border-line bg-surface-2 p-1", className)}>
      {items.map((it) => (
        <button
          key={it.value}
          role="tab"
          aria-selected={value === it.value}
          onClick={() => onChange(it.value)}
          className={cn(
            "inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-sm)] px-3 text-[13px] font-medium whitespace-nowrap transition-colors",
            value === it.value ? "bg-surface-1 text-ink-1 shadow-[var(--shadow-sm)] ring-1 ring-line" : "text-ink-3 hover:text-ink-1",
          )}
        >
          {it.label}
          {it.count !== undefined && it.count !== null && <span className={cn("rounded-full px-1.5 text-[11px]", value === it.value ? "bg-accent-soft text-accent-text" : "bg-surface-3")}>{it.count}</span>}
        </button>
      ))}
    </div>
  );
}

// ───────────────────────────── durumlar

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("skeleton rounded-[var(--radius-sm)]", className)} aria-hidden />;
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn("size-5 animate-spin text-accent", className)} aria-label="Yükleniyor" />;
}

export function EmptyState({ icon, title, description, action, className }: { icon?: ReactNode; title: ReactNode; description?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-6 py-14 text-center", className)}>
      {icon && <div className="mb-4 grid size-14 place-items-center rounded-2xl bg-accent-soft text-accent-text">{icon}</div>}
      <h3 className="text-[15px] font-semibold text-ink-1">{title}</h3>
      {description && <p className="mt-1.5 max-w-md text-sm text-ink-3">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: { message: string } | null; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
      <div className="grid size-12 place-items-center rounded-2xl bg-danger-soft text-danger">
        <AlertTriangle className="size-5" />
      </div>
      <p className="text-sm text-ink-2">{error?.message || "Veriler yüklenemedi."}</p>
      {onRetry && (
        <Button size="sm" onClick={onRetry}>
          Tekrar dene
        </Button>
      )}
    </div>
  );
}

export function Notice({ tone = "info", title, children, action }: { tone?: Tone; title?: ReactNode; children?: ReactNode; action?: ReactNode }) {
  const Icon = tone === "danger" ? XCircle : tone === "warning" ? AlertTriangle : tone === "success" ? CheckCircle2 : Info;
  return (
    <div className={cn("flex items-start gap-3 rounded-[var(--radius-inner)] border px-4 py-3 text-sm", tone === "neutral" ? "border-line bg-surface-2" : "border-transparent", toneCls[tone])}>
      <Icon className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1 text-ink-1">
        {title && <div className="font-medium">{title}</div>}
        {children && <div className={cn("text-ink-2", title && "mt-0.5")}>{children}</div>}
      </div>
      {action}
    </div>
  );
}

// ───────────────────────────── katmanlar

function usePortal() {
  const [el, setEl] = useState<HTMLElement | null>(null);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- tarayıcıya özgü durumla eşitleme
  useEffect(() => setEl(document.body), []);
  return el;
}

function useEscape(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", h);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);
}

export function Modal({ open, onClose, title, description, children, footer, size = "md" }: { open: boolean; onClose: () => void; title: ReactNode; description?: ReactNode; children?: ReactNode; footer?: ReactNode; size?: "sm" | "md" | "lg" }) {
  const portal = usePortal();
  const id = useId();
  useEscape(open, onClose);
  if (!open || !portal) return null;
  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-end justify-center p-0 sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-labelledby={id}>
      <div className="absolute inset-0 animate-fade-in bg-[var(--overlay)] backdrop-blur-[2px]" onClick={onClose} />
      <div
        className={cn(
          "relative flex max-h-[92vh] w-full animate-scale-in flex-col rounded-t-[var(--radius-card)] border border-line bg-surface-1 shadow-[var(--shadow-pop)] sm:rounded-[var(--radius-card)]",
          size === "sm" && "sm:max-w-md",
          size === "md" && "sm:max-w-lg",
          size === "lg" && "sm:max-w-3xl",
        )}
      >
        <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-3">
          <div>
            <h2 id={id} className="text-base font-semibold text-ink-1">
              {title}
            </h2>
            {description && <p className="mt-1 text-sm text-ink-3">{description}</p>}
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Kapat">
            <X className="size-4" />
          </Button>
        </div>
        <div className="overflow-y-auto px-6 pb-5">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-line px-6 py-4">{footer}</div>}
      </div>
    </div>,
    portal,
  );
}

export function Drawer({ open, onClose, title, children, width = "max-w-xl" }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; width?: string }) {
  const portal = usePortal();
  useEscape(open, onClose);
  if (!open || !portal) return null;
  return createPortal(
    <div className="fixed inset-0 z-[75]" role="dialog" aria-modal="true">
      <div className="absolute inset-0 animate-fade-in bg-[var(--overlay)]" onClick={onClose} />
      <div className={cn("absolute top-0 right-0 flex h-full w-full animate-slide-in flex-col border-l border-line bg-surface-1 shadow-[var(--shadow-pop)]", width)}>
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 className="text-base font-semibold text-ink-1">{title}</h2>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Kapat">
            <X className="size-4" />
          </Button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">{children}</div>
      </div>
    </div>,
    portal,
  );
}

export function Tooltip({ content, children, side = "top" }: { content: ReactNode; children: ReactNode; side?: "top" | "bottom" | "right" }) {
  return (
    <span className="group/tt relative inline-flex">
      {children}
      <span
        role="tooltip"
        className={cn(
          "pointer-events-none absolute left-1/2 z-50 w-max max-w-64 -translate-x-1/2 rounded-[var(--radius-sm)] border border-line bg-surface-1 px-2.5 py-1.5 text-xs text-ink-2 opacity-0 shadow-[var(--shadow-pop)] transition-opacity duration-150 group-hover/tt:opacity-100 group-focus-within/tt:opacity-100",
          side === "top" ? "bottom-full mb-2" : side === "bottom" ? "top-full mt-2" : "top-1/2 left-full ml-3 translate-x-0 -translate-y-1/2",
        )}
      >
        {content}
      </span>
    </span>
  );
}

export function Dropdown({ trigger, children, align = "right", width = "w-56" }: { trigger: (open: boolean) => ReactNode; children: (close: () => void) => ReactNode; align?: "left" | "right"; width?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", h);
    document.addEventListener("keydown", k);
    return () => {
      document.removeEventListener("mousedown", h);
      document.removeEventListener("keydown", k);
    };
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <div onClick={() => setOpen((o) => !o)}>{trigger(open)}</div>
      {open && (
        <div className={cn("absolute top-full z-[60] mt-2 animate-scale-in rounded-[var(--radius-inner)] border border-line bg-surface-1 p-1.5 shadow-[var(--shadow-pop)]", width, align === "right" ? "right-0" : "left-0")}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export function MenuItem({ children, onClick, icon, active, danger }: { children: ReactNode; onClick?: () => void; icon?: ReactNode; active?: boolean; danger?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={cn("flex w-full items-center gap-2.5 rounded-[var(--radius-sm)] px-2.5 py-2 text-left text-sm transition-colors", active ? "bg-accent-soft text-accent-text" : danger ? "text-danger hover:bg-danger-soft" : "text-ink-2 hover:bg-surface-hover hover:text-ink-1")}
    >
      {icon && <span className="shrink-0 [&>svg]:size-4">{icon}</span>}
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </button>
  );
}

// ───────────────────────────── bildirim (toast)

type ToastT = { id: number; tone: Tone; title: string; body?: string };
const ToastCtx = createContext<(t: Omit<ToastT, "id">) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastT[]>([]);
  const push = useCallback((t: Omit<ToastT, "id">) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x.slice(-3), { ...t, id }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), t.tone === "danger" ? 7000 : 4200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed right-4 bottom-4 z-[90] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2" aria-live="polite">
        {items.map((t) => {
          const Icon = t.tone === "danger" ? XCircle : t.tone === "warning" ? AlertTriangle : t.tone === "success" ? CheckCircle2 : Info;
          return (
            <div key={t.id} className="pointer-events-auto flex animate-slide-in items-start gap-3 rounded-[var(--radius-inner)] border border-line bg-surface-1 px-4 py-3 shadow-[var(--shadow-pop)]">
              <span className={cn("mt-0.5 grid size-6 shrink-0 place-items-center rounded-full", toneCls[t.tone])}>
                <Icon className="size-3.5" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-ink-1">{t.title}</div>
                {t.body && <div className="mt-0.5 text-[13px] text-ink-3">{t.body}</div>}
              </div>
              <button className="text-ink-3 hover:text-ink-1" onClick={() => setItems((x) => x.filter((i) => i.id !== t.id))} aria-label="Kapat">
                <X className="size-4" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastCtx.Provider>
  );
}

// ───────────────────────────── tablo

export function Table({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("overflow-x-auto", className)}>
      <table className="w-full border-separate border-spacing-0 text-sm">{children}</table>
    </div>
  );
}
export function Th({ children, className, align = "left" }: { children?: ReactNode; className?: string; align?: "left" | "right" | "center" }) {
  return <th className={cn("sticky top-0 z-[1] border-b border-line bg-surface-2 px-4 py-2.5 text-xs font-medium whitespace-nowrap text-ink-3 first:rounded-tl-[var(--radius-sm)] last:rounded-tr-[var(--radius-sm)]", align === "right" ? "text-right" : align === "center" ? "text-center" : "text-left", className)}>{children}</th>;
}
export function Td({ children, className, align = "left" }: { children?: ReactNode; className?: string; align?: "left" | "right" | "center" }) {
  return <td className={cn("border-b border-line px-4 py-3 align-middle text-ink-1", align === "right" ? "text-right tabular-nums" : align === "center" ? "text-center" : "", className)}>{children}</td>;
}

export function Pagination({ page, pageSize, total, onChange }: { page: number; pageSize: number; total: number; onChange: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return null;
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3 text-[13px] text-ink-3">
      <span>
        {(page - 1) * pageSize + 1}–{Math.min(total, page * pageSize)} / {total.toLocaleString("tr-TR")}
      </span>
      <div className="flex items-center gap-1">
        <Button size="icon" variant="ghost" disabled={page <= 1} onClick={() => onChange(page - 1)} aria-label="Önceki sayfa">
          <ChevronLeft className="size-4" />
        </Button>
        <span className="px-2 text-ink-2">
          {page} / {pages}
        </span>
        <Button size="icon" variant="ghost" disabled={page >= pages} onClick={() => onChange(page + 1)} aria-label="Sonraki sayfa">
          <ChevronRight className="size-4" />
        </Button>
      </div>
    </div>
  );
}

export function Progress({ value, className, tone = "accent" }: { value: number; className?: string; tone?: "accent" | "success" | "warning" | "danger" }) {
  const bar = { accent: "bg-accent", success: "bg-success", warning: "bg-warning", danger: "bg-danger" }[tone];
  return (
    <div className={cn("h-1.5 w-full overflow-hidden rounded-full bg-surface-3", className)} role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}>
      <div className={cn("h-full rounded-full transition-[width] duration-500 ease-out", bar)} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded-md border border-line bg-surface-2 px-1.5 py-0.5 font-sans text-[11px] text-ink-3">{children}</kbd>;
}
