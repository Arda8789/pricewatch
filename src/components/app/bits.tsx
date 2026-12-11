"use client";
import { ArrowDownRight, ArrowUpRight, Boxes, Megaphone, MessageSquareText, PackageMinus, PackagePlus, PackageX, Search, Tag, TrendingDown, TrendingUp } from "lucide-react";
import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { Badge, cn, type Tone } from "@/components/ui";
import { pct } from "@/lib/format";

export function Logo({ compact, className }: { compact?: boolean; className?: string }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <svg viewBox="0 0 64 64" className="size-8 shrink-0" aria-hidden>
        <defs>
          <linearGradient id="pwg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#8576ff" />
            <stop offset="1" stopColor="#2f6fe8" />
          </linearGradient>
        </defs>
        <rect width="64" height="64" rx="18" fill="#12142b" />
        <circle cx="31" cy="31" r="14" fill="none" stroke="url(#pwg)" strokeWidth="5" />
        <path d="M41 41l9 9" stroke="url(#pwg)" strokeWidth="5" strokeLinecap="round" />
        <path d="M24 34l5-6 4 4 6-8" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {!compact && (
        <div className="leading-none">
          <div className="font-display text-[17px] font-semibold tracking-tight text-ink-1">PriceWatch</div>
          <div className="mt-1 text-[10.5px] tracking-wide text-ink-3">Rekabet istihbaratı</div>
        </div>
      )}
    </div>
  );
}

export function ScoreRing({ value, size = 120, stroke = 10, label, sub }: { value: number | null; size?: number; stroke?: number; label?: string; sub?: ReactNode }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = value ?? 0;
  const tone = value === null ? "var(--text-3)" : v >= 70 ? "var(--success)" : v >= 45 ? "var(--warning)" : "var(--danger)";
  return (
    <div className="relative inline-grid place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <defs>
          <linearGradient id={`ring-${size}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="var(--accent)" />
            <stop offset="1" stopColor="var(--accent-2)" />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface-3)" strokeWidth={stroke} />
        {value !== null && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={`url(#ring-${size})`}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={c * (1 - v / 100)}
            style={{ transition: "stroke-dashoffset 900ms cubic-bezier(.22,1,.36,1)" }}
          />
        )}
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">
        <div>
          <div className="font-display text-[28px] leading-none font-semibold tabular-nums text-ink-1" style={{ fontSize: size / 4.2 }}>
            {value === null ? "—" : Math.round(v)}
          </div>
          {label && <div className="mt-1 text-[11px] text-ink-3">{label}</div>}
          {sub && (
            <div className="mt-1 text-[11px]" style={{ color: tone }}>
              {sub}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export const POSITION: Record<string, { label: string; tone: Tone }> = {
  cheapest: { label: "En uygun", tone: "success" },
  competitive: { label: "Rekabetçi", tone: "info" },
  expensive: { label: "Pahalı", tone: "danger" },
  unknown: { label: "Karşılaştırılamıyor", tone: "neutral" },
};

export function PositionBadge({ position, diffPct }: { position: string; diffPct?: number | null }) {
  const p = POSITION[position] ?? POSITION.unknown;
  return (
    <Badge tone={p.tone} dot>
      {p.label}
      {diffPct !== null && diffPct !== undefined && position !== "unknown" && <span className="tabular-nums opacity-80">{pct(diffPct)}</span>}
    </Badge>
  );
}

export function ConfidenceBadge({ value }: { value: number }) {
  const tone: Tone = value >= 95 ? "success" : value >= 80 ? "info" : value >= 60 ? "warning" : "neutral";
  const label = value >= 95 ? "Çok yüksek" : value >= 80 ? "Yüksek" : value >= 60 ? "Kontrol önerilir" : "Belirsiz";
  return (
    <Badge tone={tone}>
      <span className="tabular-nums">%{value}</span> · {label}
    </Badge>
  );
}

export const PRIORITY: Record<number, { label: string; tone: Tone }> = {
  1: { label: "Kritik", tone: "danger" },
  2: { label: "Yüksek", tone: "warning" },
  3: { label: "Orta", tone: "info" },
  4: { label: "Düşük", tone: "neutral" },
};
export function PriorityBadge({ value }: { value: number }) {
  const p = PRIORITY[value] ?? PRIORITY[3];
  return (
    <Badge tone={p.tone} dot>
      {p.label}
    </Badge>
  );
}

export const EVENT_META: Record<string, { icon: ReactNode; tone: Tone; label: string }> = {
  price_drop: { icon: <TrendingDown className="size-4" />, tone: "danger", label: "Fiyat düşürdü" },
  price_increase: { icon: <TrendingUp className="size-4" />, tone: "success", label: "Fiyat artırdı" },
  new_product: { icon: <PackagePlus className="size-4" />, tone: "accent", label: "Yeni ürün" },
  product_removed: { icon: <PackageMinus className="size-4" />, tone: "neutral", label: "Ürün kaldırıldı" },
  stock_out: { icon: <PackageX className="size-4" />, tone: "success", label: "Stok tükendi" },
  stock_in: { icon: <Boxes className="size-4" />, tone: "warning", label: "Stoğa girdi" },
  campaign_start: { icon: <Megaphone className="size-4" />, tone: "warning", label: "Kampanya başladı" },
  campaign_end: { icon: <Tag className="size-4" />, tone: "neutral", label: "Kampanya bitti" },
  new_review: { icon: <MessageSquareText className="size-4" />, tone: "info", label: "Yeni yorum" },
  seo_change: { icon: <Search className="size-4" />, tone: "info", label: "SEO değişikliği" },
};

export function EventIcon({ type }: { type: string }) {
  const m = EVENT_META[type] ?? { icon: <Tag className="size-4" />, tone: "neutral" as Tone };
  const cls: Record<Tone, string> = { neutral: "bg-surface-3 text-ink-2", accent: "bg-accent-soft text-accent-text", success: "bg-success-soft text-success", warning: "bg-warning-soft text-warning", danger: "bg-danger-soft text-danger", info: "bg-info-soft text-info" };
  return <span className={cn("grid size-9 shrink-0 place-items-center rounded-[var(--radius-control)]", cls[m.tone])}>{m.icon}</span>;
}

export function Delta({ value, suffix = "", inverse }: { value: number | null | undefined; suffix?: string; inverse?: boolean }) {
  if (value === null || value === undefined || value === 0) return <span className="text-ink-3">—</span>;
  const up = value > 0;
  const good = inverse ? !up : up;
  return (
    <span className={cn("inline-flex items-center gap-0.5 text-xs font-medium tabular-nums", good ? "text-success" : "text-danger")}>
      {up ? <ArrowUpRight className="size-3.5" /> : <ArrowDownRight className="size-3.5" />}
      {Math.abs(value).toLocaleString("tr-TR", { maximumFractionDigits: 1 })}
      {suffix}
    </span>
  );
}

/**
 * Güvenli Markdown işleyici (AI yanıtları için). HTML'i asla doğrudan eklemez; yalnızca başlık, paragraf, liste,
 * tablo, kalın/italik, satır içi kod ve bağlantıları React öğelerine çevirir. Bağlantılar yalnızca uygulama içi (/...)
 * ya da http(s) olabilir.
 */
export function Markdown({ text, className }: { text: string; className?: string }) {
  const lines = text.replace(/\r/g, "").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) {
      i++;
      continue;
    }
    if (/^#{1,4}\s/.test(l)) {
      blocks.push(<h4 key={key++}>{inline(l.replace(/^#+\s/, ""))}</h4>);
      i++;
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(l) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      const head = splitRow(l);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(splitRow(lines[i++]));
      blocks.push(
        <div key={key++} className="overflow-x-auto">
          <table>
            <thead>
              <tr>{head.map((h, j) => <th key={j}>{inline(h)}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri}>{r.map((c, j) => <td key={j}>{inline(c)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^\s*([-*•]|\d+[.)])\s+/.test(l)) {
      const ordered = /^\s*\d+[.)]/.test(l);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*•]|\d+[.)])\s+/, ""));
      const L = ordered ? "ol" : "ul";
      blocks.push(<L key={key++}>{items.map((it, j) => <li key={j}>{inline(it)}</li>)}</L>);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|\s*([-*•]|\d+[.)])\s+|\s*\|)/.test(lines[i])) para.push(lines[i++]);
    if (!para.length) para.push(lines[i++]);
    blocks.push(
      <p key={key++}>
        {para.map((p, j) => (
          <Fragment key={j}>
            {j > 0 && <br />}
            {inline(p)}
          </Fragment>
        ))}
      </p>,
    );
  }
  return <div className={cn("prose-ai text-sm leading-relaxed text-ink-1", className)}>{blocks}</div>;
}

function splitRow(l: string) {
  return l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
}

function inline(s: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\)|\*[^*]+\*|_[^_]+_)/g;
  let last = 0;
  let k = 0;
  for (const m of s.matchAll(re)) {
    if (m.index! > last) out.push(s.slice(last, m.index));
    const t = m[0];
    if (t.startsWith("**")) out.push(<strong key={k++}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith("`")) out.push(<code key={k++}>{t.slice(1, -1)}</code>);
    else if (t.startsWith("[")) {
      const mm = t.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/)!;
      const href = mm[2];
      if (href.startsWith("/") && !href.startsWith("//")) out.push(<Link key={k++} href={href}>{mm[1]}</Link>);
      else if (/^https?:\/\//.test(href))
        out.push(
          <a key={k++} href={href} target="_blank" rel="noopener noreferrer nofollow">
            {mm[1]}
          </a>,
        );
      else out.push(mm[1]);
    } else out.push(<em key={k++}>{t.slice(1, -1)}</em>);
    last = m.index! + t.length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}
