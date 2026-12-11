"use client";
/**
 * Grafikler (Recharts). Renkler yalnızca tema tokenlarından (--series-N); seri sırası sabittir ve doğrulanmıştır
 * (docs/DESIGN_SYSTEM.md → Grafik paleti). Tek eksen, ince çizgiler, ızgara geri planda, her grafikte üzerine gelince ipucu.
 */
import { useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { cn } from "@/components/ui";
import { dateOnly, dateTime, money } from "@/lib/format";

export const SERIES = Array.from({ length: 8 }, (_, i) => `var(--series-${i + 1})`);

function TipBox({ title, rows }: { title: string; rows: { color: string; label: string; value: string }[] }) {
  return (
    <div className="min-w-44 rounded-[var(--radius-sm)] border border-line bg-surface-1 px-3 py-2 text-xs shadow-[var(--shadow-pop)]">
      <div className="mb-1.5 font-medium text-ink-1">{title}</div>
      {rows.map((r) => (
        <div key={r.label} className="flex items-center justify-between gap-4 py-0.5">
          <span className="flex items-center gap-1.5 text-ink-2">
            <span className="size-2 rounded-full" style={{ background: r.color }} />
            {r.label}
          </span>
          <span className="font-medium tabular-nums text-ink-1">{r.value}</span>
        </div>
      ))}
    </div>
  );
}

export function ScoreTrend({ data, height = 120 }: { data: { t: string; overall: number | null }[]; height?: number }) {
  const pts = data.filter((d) => d.overall !== null).map((d) => ({ t: new Date(d.t).getTime(), v: d.overall }));
  if (pts.length < 2) return <div className="grid place-items-center text-xs text-ink-3" style={{ height }}>Puan geçmişi birkaç analizden sonra oluşur.</div>;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={pts} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id="st-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--accent)" stopOpacity={0.28} />
            <stop offset="1" stopColor="var(--accent)" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} strokeDasharray="0" />
        <XAxis dataKey="t" type="number" domain={["dataMin", "dataMax"]} scale="time" tickFormatter={(v) => new Date(v).toLocaleDateString("tr-TR", { day: "2-digit", month: "short" })} tickLine={false} axisLine={false} minTickGap={40} />
        <YAxis domain={[0, 100]} tickLine={false} axisLine={false} width={30} ticks={[0, 50, 100]} />
        <Tooltip content={({ active, payload }) => (active && payload?.length ? <TipBox title={dateOnly(new Date(payload[0].payload.t))} rows={[{ color: "var(--accent)", label: "Rekabet puanı", value: String(payload[0].value) }]} /> : null)} />
        <Area type="monotone" dataKey="v" stroke="var(--accent)" strokeWidth={2} fill="url(#st-fill)" animationDuration={900} activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--surface-1)" }} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export type Series = { key: string; label: string; kind: "own" | "competitor"; points: { t: string; price: number | null }[] };

/** Fiyat geçmişi: basamaklı çizgiler (fiyat bir sonraki değişikliğe kadar sabittir). */
export function PriceHistoryChart({ series, height = 300 }: { series: Series[]; height?: number }) {
  const [now] = useState(() => Date.now());
  const times = [...new Set(series.flatMap((s) => s.points.map((p) => new Date(p.t).getTime())))].sort((a, b) => a - b);
  if (!times.length) return <div className="grid place-items-center text-sm text-ink-3" style={{ height }}>Bu aralıkta fiyat kaydı yok.</div>;
  const allTimes = [...times, now];
  // Her zaman noktasında her serinin o ana kadarki son fiyatı (basamak)
  const rows = allTimes.map((t) => {
    const row: Record<string, number | null> = { t };
    for (const s of series) {
      const last = [...s.points].reverse().find((p) => new Date(p.t).getTime() <= t);
      row[s.key] = last ? last.price : null;
    }
    return row;
  });
  const colorOf = (i: number) => SERIES[Math.min(i, SERIES.length - 1)];
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1.5">
        {series.map((s, i) => (
          <span key={s.key} className="flex items-center gap-1.5 text-xs text-ink-2">
            <span className={cn("h-[3px] w-4 rounded-full")} style={{ background: colorOf(i) }} />
            {s.label}
          </span>
        ))}
      </div>
      <ResponsiveContainer width="100%" height={height}>
        <LineChart data={rows} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
          <CartesianGrid vertical={false} />
          <XAxis dataKey="t" type="number" scale="time" domain={["dataMin", "dataMax"]} tickFormatter={(v) => new Date(v).toLocaleDateString("tr-TR", { day: "2-digit", month: "short" })} tickLine={false} axisLine={false} minTickGap={48} />
          <YAxis tickFormatter={(v) => money(v)} tickLine={false} axisLine={false} width={78} domain={["auto", "auto"]} />
          <Tooltip
            content={({ active, payload, label }) =>
              active && payload?.length ? (
                <TipBox
                  title={dateTime(new Date(Number(label)))}
                  rows={series.map((s, i) => ({ color: colorOf(i), label: s.label, value: money((payload[0].payload as Record<string, number | null>)[s.key]) }))}
                />
              ) : null
            }
          />
          {series.map((s, i) => (
            <Line key={s.key} type="stepAfter" dataKey={s.key} stroke={colorOf(i)} strokeWidth={s.kind === "own" ? 2.5 : 2} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--surface-1)" }} connectNulls animationDuration={800} />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function EventsByDay({ data, height = 180 }: { data: { day: string; n: number }[]; height?: number }) {
  if (!data.length) return <div className="grid place-items-center text-sm text-ink-3" style={{ height }}>Son 30 günde hareket yok.</div>;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="day" tickFormatter={(v) => new Date(v).toLocaleDateString("tr-TR", { day: "2-digit", month: "short" })} tickLine={false} axisLine={false} minTickGap={24} />
        <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={30} />
        <Tooltip cursor={{ fill: "var(--surface-hover)" }} content={({ active, payload }) => (active && payload?.length ? <TipBox title={dateOnly(payload[0].payload.day)} rows={[{ color: "var(--series-1)", label: "Hareket", value: String(payload[0].value) }]} /> : null)} />
        <Bar dataKey="n" fill="var(--series-1)" radius={[4, 4, 0, 0]} maxBarSize={18} animationDuration={700} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Fiyat konumu dağılımı: tek yatay bölünmüş çubuk + etiketli açıklama (renk tek başına anlam taşımaz). */
export function PositionBar({ cheapest, competitive, expensive }: { cheapest: number; competitive: number; expensive: number }) {
  const total = cheapest + competitive + expensive;
  const parts = [
    { label: "En uygun", n: cheapest, color: "var(--success)" },
    { label: "Rekabetçi", n: competitive, color: "var(--info)" },
    { label: "Pahalı", n: expensive, color: "var(--danger)" },
  ];
  if (!total) return <div className="text-sm text-ink-3">Henüz karşılaştırılabilir ürün yok.</div>;
  return (
    <div>
      <div className="flex h-3 w-full gap-[2px] overflow-hidden rounded-full bg-surface-3">
        {parts.map((p) => p.n > 0 && <div key={p.label} title={`${p.label}: ${p.n}`} className="h-full transition-[width] duration-700 first:rounded-l-full last:rounded-r-full" style={{ width: `${(p.n / total) * 100}%`, background: p.color }} />)}
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {parts.map((p) => (
          <div key={p.label}>
            <div className="flex items-center gap-1.5 text-xs text-ink-3">
              <span className="size-2 rounded-full" style={{ background: p.color }} />
              {p.label}
            </div>
            <div className="mt-0.5 text-lg font-semibold tabular-nums text-ink-1">
              {p.n} <span className="text-xs font-normal text-ink-3">%{Math.round((p.n / total) * 100)}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function Sparkline({ values, height = 32, color = "var(--accent)" }: { values: number[]; height?: number; color?: string }) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const w = 100;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${height - 2 - ((v - min) / (max - min || 1)) * (height - 4)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${height}`} className="w-full" style={{ height }} preserveAspectRatio="none" aria-hidden>
      <polyline points={pts} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}
