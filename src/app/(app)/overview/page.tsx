"use client";
import { AlertTriangle, Bot, CalendarClock, Check, ChevronRight, FileBarChart2, Lightbulb, LineChart, PackageCheck, Radar, RefreshCw, Sparkles, Target, Zap } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Markdown } from "@/components/app/bits";
import { HeroSky } from "@/components/app/galaxy";
import { useSession } from "@/components/app/session";
import { ScoreTrend } from "@/components/charts";
import { Badge, Button, Card, CardHeader, cn, EmptyState, ErrorState, Modal, Notice, Skeleton, Tooltip, useToast } from "@/components/ui";
import { api, invalidate, useApi } from "@/lib/api";
import { greeting, money, pct, relTime } from "@/lib/format";

type Comp = { key: string; label: string; score: number | null; status: string; explanation: string; drivers: string[] };
type Overview = {
  automations: { key: string; title: string; schedule: string; status: "active" | "paused" | "error" | "rules"; note: string | null; lastRun: string | null }[];
  score: { overall: number | null; coverage: number; components: Comp[] };
  scoreHistory: { t: string; overall: number | null }[];
  priceSummary: { compared: number; cheapest: number; competitive: number; expensive: number; avgGapPct: number | null; competitivenessPct: number | null };
  facts: { eventsLast24h: number; openOpportunities: number; openThreats: number; criticalThreats: number; trackedCompetitorProducts: number; comparedProducts: number };
  summary: { text: string; source: string; model: string | null; createdAt: string; dataAsOf: string | null };
  recentEvents: { id: number; type: string; label: string; competitor: { id: string; name: string } | null; product: string | null; oldValue: string | null; newValue: string | null; deltaPct: number | null; occurredAt: string }[];
  competitors: { n: number; active: number };
  trackedProducts: number;
  todayPriceChanges: number;
  openTasks: { id: string; title: string; priority: number; status: string; category: string; source: string }[];
  topInsights: { id: string; kind: string; title: string; description: string; priority: number; confidence: number }[];
  aiConfigured: boolean;
};

/** Koyu iç karo: referanstaki liste öğeleri */
const tile = "rounded-[14px] border border-line bg-surface-2 transition-colors hover:border-line-strong";

function Pill({ children, tone = "accent" }: { children: React.ReactNode; tone?: "accent" | "success" | "warning" | "danger" }) {
  const cls = { accent: "bg-accent-soft text-accent-text", success: "bg-success-soft text-success", warning: "bg-warning-soft text-warning", danger: "bg-danger-soft text-danger" }[tone];
  return <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-medium", cls)}>{children}</span>;
}

function timeOf(d: string) {
  const t = new Date(d);
  const today = new Date().toDateString() === t.toDateString();
  return today ? t.toLocaleTimeString("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit" }) : t.toLocaleDateString("tr-TR", { timeZone: "Europe/Istanbul", day: "2-digit", month: "short" });
}

const EVENT_BLOCK: Record<string, string> = {
  price_drop: "from-[color-mix(in_oklab,var(--accent)_55%,transparent)] to-[color-mix(in_oklab,var(--accent)_28%,transparent)]",
  price_increase: "from-[color-mix(in_oklab,var(--accent-2)_50%,transparent)] to-[color-mix(in_oklab,var(--accent-2)_24%,transparent)]",
  campaign_start: "from-[color-mix(in_oklab,var(--accent)_55%,transparent)] to-[color-mix(in_oklab,var(--accent)_28%,transparent)]",
  new_product: "from-[color-mix(in_oklab,var(--accent-2)_50%,transparent)] to-[color-mix(in_oklab,var(--accent-2)_24%,transparent)]",
};

export default function OverviewPage() {
  const { store, me } = useSession();
  const toast = useToast();
  const { data, error, loading, mutate } = useApi<Overview>(store ? `/stores/${store.id}/overview` : null, { refreshMs: 60_000 });
  const [refreshing, setRefreshing] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const first = me?.user?.name.split(" ")[0];

  const refreshSummary = async () => {
    if (!store) return;
    setRefreshing(true);
    try {
      await api(`/stores/${store.id}/summary/refresh`, { method: "POST" });
      toast({ tone: "info", title: "Analiz başlatıldı", body: "Fırsatlar, puan ve günlük özet birkaç saniye içinde güncellenecek." });
      setTimeout(() => {
        void mutate();
        invalidate(`/stores/${store.id}`);
        setRefreshing(false);
      }, 6000);
    } catch (e) {
      toast({ tone: "danger", title: "Başlatılamadı", body: (e as Error).message });
      setRefreshing(false);
    }
  };

  const completeTask = async (id: string) => {
    if (!store) return;
    await api(`/stores/${store.id}/tasks/${id}`, { method: "PUT", body: { status: "done" } }).catch((e) => toast({ tone: "danger", title: "Güncellenemedi", body: (e as Error).message }));
    void mutate();
  };

  const summaryFirst = data?.summary.text.split(/(?<=[.!?])\s/)[0] ?? "";
  const ps = data?.priceSummary;
  const score = data?.score.overall ?? null;

  return (
    <div className="space-y-6">
      {/* Karşılama — kutusuz, zeminle bütünleşik */}
      <section className="relative -mx-4 -mt-2 min-h-[200px] px-4 pt-6 pb-2 md:-mx-10 md:px-10 md:pt-8">
        <HeroSky className="absolute inset-y-0 right-0 w-full md:w-[78%]" />
        <div className="relative max-w-xl">
          <h1 className="flex items-center gap-3 font-display text-[30px] leading-tight font-semibold tracking-tight text-ink-1 md:text-[36px]">
            {greeting()}
            {first ? `, ${first}` : ""}
            <Sparkles className="size-7 fill-[color-mix(in_oklab,var(--accent)_70%,white)] text-[color-mix(in_oklab,var(--accent)_70%,white)]" />
          </h1>
          <p className="mt-3 text-[15px] leading-relaxed text-ink-2">
            {data && !data.facts.trackedCompetitorProducts ? "Rakiplerinizi ekleyin; PriceWatch AI fiyat, ürün ve kampanya hareketlerini analiz etmeye başlasın." : "PriceWatch AI mağazanızın rekabet durumunu analiz etti. Odaklanmanız gerekenler aşağıda."}
          </p>
          {data && (
            <div className="mt-5 flex flex-wrap gap-2 text-[12.5px]">
              {[
                [`${data.competitors.active} rakip`, "/competitors"],
                [`${data.facts.openOpportunities} fırsat`, "/opportunities"],
                [`${data.facts.openThreats} tehdit`, "/opportunities"],
                [`Bugün ${data.todayPriceChanges} fiyat değişikliği`, "/market?tab=events"],
              ].map(([l, h]) => (
                <Link key={l} href={h} className="rounded-full border border-line bg-[color-mix(in_oklab,var(--surface-1)_70%,transparent)] px-3 py-1.5 text-ink-2 backdrop-blur transition hover:border-line-strong hover:text-ink-1">
                  {l}
                </Link>
              ))}
            </div>
          )}
        </div>
      </section>

      {error && !data && <ErrorState error={error} onRetry={mutate} />}
      {store?.status === "disconnected" && (
        <Notice tone="danger" title="IdeaSoft bağlantısı koptu" action={<Link href="/settings?tab=connection"><Button size="sm">Yeniden bağlan</Button></Link>}>
          Ürün verileriniz güncellenmiyor. Bağlantıyı yenilemeniz gerekiyor.
        </Notice>
      )}

      {/* Üst sıra: üç kart */}
      <div className="grid gap-5 lg:grid-cols-3">
        {/* AI özeti */}
        <Card className="flex flex-col">
          <CardHeader
            icon={<Bot />}
            title="AI Özeti"
            subtitle={data ? (data.summary.source === "ai" ? "Bugün" : "Kurala dayalı") : undefined}
            action={data ? <Pill>{data.facts.openOpportunities + data.facts.openThreats} konu</Pill> : undefined}
          />
          <div className="flex flex-1 flex-col gap-2.5 px-5 pb-5">
            {!data ? (
              [0, 1, 2].map((i) => <Skeleton key={i} className="h-[62px] rounded-[14px]" />)
            ) : data.topInsights.length ? (
              data.topInsights.slice(0, 3).map((i) => (
                <Link key={i.id} href="/opportunities" className={cn(tile, "flex items-center gap-3 px-3.5 py-3")}>
                  <span className={cn("grid size-8 shrink-0 place-items-center rounded-full", i.kind === "threat" ? "bg-[color-mix(in_oklab,var(--danger)_22%,transparent)] text-danger" : "bg-[color-mix(in_oklab,var(--accent)_30%,transparent)] text-[color-mix(in_oklab,var(--accent)_60%,white)]")}>
                    {i.kind === "threat" ? <AlertTriangle className="size-4" /> : <Lightbulb className="size-4" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium text-ink-1">{i.title}</div>
                    <div className="truncate text-xs text-ink-3">{i.description}</div>
                  </div>
                  {i.priority <= 2 && <span className="size-2 shrink-0 rounded-full bg-accent" aria-label="Öncelikli" />}
                </Link>
              ))
            ) : (
              <div className={cn(tile, "px-4 py-6 text-center text-[13px] text-ink-3")}>Henüz açık fırsat ya da tehdit yok.</div>
            )}
            <div className="flex-1" />
            {data && (
              <button onClick={() => setSummaryOpen(true)} className="group flex items-center gap-3 rounded-[14px] border border-[color-mix(in_oklab,var(--accent)_35%,transparent)] bg-[linear-gradient(100deg,color-mix(in_oklab,var(--accent)_38%,transparent),color-mix(in_oklab,var(--accent-2)_22%,transparent))] px-4 py-3 text-left transition hover:brightness-110">
                <Sparkles className="size-5 shrink-0 fill-current text-[color-mix(in_oklab,var(--accent)_45%,white)]" />
                <span className="line-clamp-2 flex-1 text-[13px] font-medium text-ink-1">AI Özeti: {summaryFirst}</span>
                <ChevronRight className="size-4 text-ink-2 transition group-hover:translate-x-0.5" />
              </button>
            )}
          </div>
        </Card>

        {/* Rakip hareketleri: zaman çizelgesi */}
        <Card className="flex flex-col">
          <CardHeader icon={<CalendarClock />} title="Rakip Hareketleri" subtitle="Son hareketler" action={<Link href="/market?tab=events" className="text-xs font-medium text-accent-text hover:underline">Tümü</Link>} />
          <div className="flex-1 px-5 pb-5">
            {!data ? (
              <Skeleton className="h-64 rounded-[14px]" />
            ) : data.recentEvents.length ? (
              <ol className="relative">
                {data.recentEvents.slice(0, 6).map((e) => (
                  <li key={e.id} className="grid grid-cols-[52px_minmax(0,1fr)] items-stretch gap-3">
                    <span className="pt-2.5 text-right text-[11.5px] tabular-nums text-ink-3">{timeOf(e.occurredAt)}</span>
                    <Link href={e.competitor ? `/competitors/${e.competitor.id}` : "/market?tab=events"} className="block min-w-0 border-l border-line pb-2 pl-3">
                      <div className={cn("w-full min-w-0 rounded-[10px] bg-gradient-to-r px-3 py-2 transition hover:brightness-110", EVENT_BLOCK[e.type] ?? "from-surface-3 to-surface-2")}>
                        <div className="flex items-center gap-2">
                          <span className={cn("size-1.5 shrink-0 rounded-full", e.type in EVENT_BLOCK ? "bg-white/90" : "bg-ink-3")} />
                          <span className="truncate text-[12.5px] font-medium text-ink-1">
                            {e.competitor?.name} · {e.label.toLocaleLowerCase("tr")}
                            {e.deltaPct !== null && <span className="ml-1 tabular-nums">{pct(e.deltaPct)}</span>}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate pl-3.5 text-[11.5px] text-ink-2">
                          {e.product ?? "Site geneli"}
                          {(e.type === "price_drop" || e.type === "price_increase") && e.newValue ? ` · ${money(Number(e.newValue))}` : ""}
                        </div>
                      </div>
                    </Link>
                  </li>
                ))}
              </ol>
            ) : (
              <EmptyState icon={<Radar className="size-6" />} title="Henüz hareket yok" description="Rakip ekledikten sonra fiyat, stok ve kampanya değişiklikleri burada akar." action={<Link href="/competitors"><Button size="sm" variant="primary">Rakip ekle</Button></Link>} />
            )}
          </div>
        </Card>

        {/* Fiyat rekabeti brifingi */}
        <Card className="flex flex-col">
          <CardHeader icon={<FileBarChart2 />} title="Fiyat Rekabeti" subtitle={ps ? `${ps.compared} eşleşen ürün` : undefined} />
          <div className="flex flex-1 flex-col px-5 pb-5">
            <div className="relative h-[132px] overflow-hidden rounded-[14px] bg-[linear-gradient(160deg,var(--brief-from),var(--brief-mid)_55%,var(--brief-to))]">
              <svg viewBox="0 0 300 132" preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden>
                <path d="M0 108 L60 84 L104 98 L160 64 L214 92 L262 70 L300 86 L300 132 L0 132Z" fill="var(--brief-hill)" opacity="0.55" />
                <path d="M0 120 L70 102 L130 114 L190 92 L250 110 L300 100 L300 132 L0 132Z" fill="var(--brief-hill2)" opacity="0.9" />
                <circle cx="62" cy="34" r="1.6" fill="#fff" opacity="0.7" />
                <circle cx="250" cy="26" r="1.2" fill="#fff" opacity="0.6" />
              </svg>
              <div className="absolute inset-0 grid place-items-center">
                <div className="grid size-[72px] place-items-center rounded-full bg-white/10 text-center ring-1 ring-white/20 backdrop-blur">
                  <div>
                    <div className="text-xl leading-none font-semibold text-white tabular-nums">{ps?.competitivenessPct ?? "—"}{ps?.competitivenessPct !== null && ps ? <span className="text-sm">%</span> : null}</div>
                    <div className="mt-0.5 text-[9.5px] text-white/70">rekabet</div>
                  </div>
                </div>
              </div>
            </div>
            {!ps ? (
              <Skeleton className="mt-4 h-20" />
            ) : (
              <ul className="mt-4 space-y-2.5 text-[13px]">
                {[
                  ["var(--success)", `${ps.cheapest} üründe en uygun fiyat sizde`],
                  ["var(--info)", `${ps.competitive} üründe rekabetçisiniz`],
                  ["var(--danger)", `${ps.expensive} üründe pahalısınız${ps.avgGapPct !== null ? ` · ort. fark ${pct(ps.avgGapPct)}` : ""}`],
                ].map(([c, t]) => (
                  <li key={t} className="flex items-center gap-2.5 text-ink-2">
                    <span className="size-2 rounded-full" style={{ background: c }} />
                    {t}
                  </li>
                ))}
              </ul>
            )}
            <div className="flex-1" />
            <Link href="/market" className={cn(tile, "mt-4 flex items-center justify-between px-4 py-2.5 text-[13px] text-ink-1")}>
              Fiyat analizini aç <ChevronRight className="size-4 text-ink-3" />
            </Link>
          </div>
        </Card>
      </div>

      {/* Alt sıra: otomasyonlar + bugünün odağı */}
      <div className="grid gap-5 lg:grid-cols-[1.65fr_1fr]">
        <Card>
          <CardHeader
            icon={<Zap />}
            title={
              <span>
                Otomasyonlar <span className="font-normal text-ink-3">·</span> <span className="font-medium text-[color-mix(in_oklab,var(--accent-2)_80%,white)]">{data ? `${data.automations.filter((a) => a.status === "active").length} aktif` : ""}</span>
              </span>
            }
          />
          <div className="px-5 pb-5">
            <div className="overflow-hidden rounded-[14px] border border-line bg-surface-2">
              {!data
                ? [0, 1, 2, 3].map((i) => <Skeleton key={i} className="m-3 h-10" />)
                : data.automations.map((a, i) => {
                    const Icon = [PackageCheck, Radar, Target, Sparkles][i] ?? Zap;
                    const st = { active: { t: "Aktif", tone: "success" as const }, paused: { t: "Beklemede", tone: "warning" as const }, error: { t: "Hata", tone: "danger" as const }, rules: { t: "Kural modu", tone: "accent" as const } }[a.status];
                    return (
                      <div key={a.key} className={cn("flex items-center gap-3.5 px-4 py-3", i > 0 && "border-t border-line")}>
                        <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-[linear-gradient(145deg,color-mix(in_oklab,var(--accent)_55%,transparent),color-mix(in_oklab,var(--accent-2)_40%,transparent))] text-white">
                          <Icon className="size-[18px]" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13.5px] font-medium text-ink-1">{a.title}</div>
                          <div className="truncate text-xs text-ink-3">
                            {a.schedule}
                            {a.lastRun ? ` · son çalışma ${relTime(a.lastRun)}` : ""}
                            {a.note ? ` · ${a.note}` : ""}
                          </div>
                        </div>
                        <Pill tone={st.tone}>
                          <span className="size-1.5 rounded-full bg-current" />
                          {st.t}
                        </Pill>
                      </div>
                    );
                  })}
            </div>
          </div>
        </Card>

        <Card className="flex flex-col">
          <CardHeader icon={<Target />} title="Bugünün Odağı" action={<Link href="/actions" className="text-xs font-medium text-accent-text hover:underline">Tümü</Link>} />
          <div className="flex flex-1 flex-col px-5 pb-5">
            <ul className="space-y-1">
              {!data ? (
                [0, 1, 2].map((i) => <Skeleton key={i} className="my-2 h-6" />)
              ) : data.openTasks.length ? (
                data.openTasks.slice(0, 3).map((t) => (
                  <li key={t.id} className="flex items-center gap-3 py-1.5">
                    <Tooltip content="Tamamlandı olarak işaretle" side="right">
                      <button onClick={() => completeTask(t.id)} aria-label="Tamamlandı" className="group grid size-[22px] shrink-0 place-items-center rounded-full border border-line-strong text-transparent transition hover:border-success hover:bg-success-soft hover:text-success">
                        <Check className="size-3" />
                      </button>
                    </Tooltip>
                    <Link href="/actions" className="min-w-0 flex-1 truncate text-[13.5px] text-ink-1 hover:text-accent-text">
                      {t.title}
                    </Link>
                    {t.status === "suggested" && <Badge tone="accent">Öneri</Badge>}
                  </li>
                ))
              ) : (
                <li className="py-2 text-[13px] text-ink-3">Bekleyen görev yok. Fırsatlardan görev oluşturabilirsiniz.</li>
              )}
            </ul>
            <div className="flex-1" />
            <Link href="#puan" className="mt-4 flex items-center justify-between gap-4 rounded-[14px] border border-[color-mix(in_oklab,var(--accent)_30%,transparent)] bg-[linear-gradient(120deg,color-mix(in_oklab,var(--accent)_30%,transparent),color-mix(in_oklab,var(--accent-2)_12%,transparent))] px-5 py-4 transition hover:brightness-110">
              <div>
                <div className="text-[15px] font-semibold text-ink-1">Rekabet Skoru</div>
                <div className="mt-1 text-xs text-ink-2">
                  {score === null ? "Puan için rakip verisi gerekiyor" : score >= 70 ? "Rakiplerinize göre güçlü konumdasınız" : score >= 45 ? "Geliştirilecek alanlar var" : "Rakiplerin gerisinde kalıyorsunuz"}
                </div>
              </div>
              <ScoreDial value={score} />
            </Link>
          </div>
        </Card>
      </div>

      {/* Puan ayrıntısı */}
      <Card id="puan" className="scroll-mt-24">
        <CardHeader
          icon={<LineChart />}
          title="Rekabet puanı nasıl oluştu?"
          subtitle="Her bileşen gerçek verilere dayanır; verisi olmayan bileşen puana katılmaz."
          action={
            <Tooltip content="Analizi şimdi yenile">
              <Button size="icon" variant="ghost" onClick={refreshSummary} disabled={refreshing} aria-label="Analizi yenile">
                <RefreshCw className={cn("size-4", refreshing && "animate-spin")} />
              </Button>
            </Tooltip>
          }
        />
        <div className="grid gap-5 px-5 pb-5 lg:grid-cols-[1fr_320px]">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {(data?.score.components ?? []).map((c) => (
              <div key={c.key} className={cn(tile, "p-4")}>
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-medium text-ink-2">{c.label}</span>
                  {c.score === null ? <Badge>Veri yetersiz</Badge> : <span className="font-display text-lg font-semibold tabular-nums text-ink-1">{c.score}</span>}
                </div>
                {c.score !== null && (
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-3">
                    <div className="h-full rounded-full bg-gradient-to-r from-accent to-accent-2 transition-[width] duration-700" style={{ width: `${c.score}%` }} />
                  </div>
                )}
                <p className="mt-2.5 text-xs leading-relaxed text-ink-3">{c.explanation}</p>
                {c.drivers.length > 0 && (
                  <ul className="mt-2 space-y-0.5">
                    {c.drivers.slice(0, 2).map((d) => (
                      <li key={d} className="text-xs text-ink-2">• {d}</li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
            {!data && [0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-32 rounded-[14px]" />)}
          </div>
          <div className={cn(tile, "p-4")}>
            <div className="mb-2 text-[13px] font-medium text-ink-2">Puan geçmişi · 90 gün</div>
            {data && <ScoreTrend data={data.scoreHistory} height={190} />}
          </div>
        </div>
      </Card>

      <Modal open={summaryOpen} onClose={() => setSummaryOpen(false)} title="AI günlük özeti" description={data ? `${data.summary.source === "ai" ? `AI analizi · ${data.summary.model}` : "Kurala dayalı özet"} · ${relTime(data.summary.createdAt)}` : undefined} size="lg"
        footer={<Button variant="primary" icon={<RefreshCw className={cn("size-4", refreshing && "animate-spin")} />} onClick={refreshSummary} disabled={refreshing}>Analizi yenile</Button>}>
        {data && <Markdown text={data.summary.text} />}
        {data && !data.aiConfigured && <p className="mt-4 text-xs text-ink-3">AI servisi yapılandırılmadığı için özet, analiz sonuçlarından kurallarla üretildi. Sunucuya ANTHROPIC_API_KEY eklendiğinde AI yorumu da gelir.</p>}
      </Modal>
    </div>
  );
}

function ScoreDial({ value, size = 76 }: { value: number | null; size?: number }) {
  const stroke = 6;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <defs>
          <linearGradient id="dial" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="var(--accent)" />
            <stop offset="1" stopColor="var(--accent-2)" />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="color-mix(in oklab, var(--text-1) 10%, transparent)" strokeWidth={stroke} />
        {value !== null && <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="url(#dial)" strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - value / 100)} style={{ transition: "stroke-dashoffset 900ms cubic-bezier(.22,1,.36,1)" }} />}
      </svg>
      <div className="absolute inset-0 grid place-items-center text-[17px] font-semibold tabular-nums text-ink-1">{value === null ? "—" : `${Math.round(value)}`}</div>
    </div>
  );
}
