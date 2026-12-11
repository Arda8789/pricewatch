"use client";
import { Globe, Loader2, Pause, Play, Plus, RefreshCw, Search, ShieldAlert, Sparkles, Swords, Trash2 } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useSession } from "@/components/app/session";
import { Badge, Button, Card, cn, EmptyState, ErrorState, Field, Input, Modal, Notice, PageHeader, Select, Skeleton, Tabs, Tooltip, useToast } from "@/components/ui";
import { api, invalidate, useApi } from "@/lib/api";
import { CompetitorAvatar, KIND, STATUS, type CompetitorRow } from "@/components/app/competitor-bits";
import { relTime } from "@/lib/format";

type Discovery = { result: { payload: { suggestions: { name: string; website: string; reason: string; matchType: string; verification: string; verificationNote: string }[]; basis: string }; createdAt: string } | null; job: { status: string } | null };

function AddCompetitor({ open, onClose, storeId }: { open: boolean; onClose: () => void; storeId: string }) {
  const toast = useToast();
  const { me } = useSession();
  const presets = useApi<{ key: string; name: string; kind: string; accessNote: string }[]>(open ? `/stores/${storeId}/competitors/presets` : null);
  const discovery = useApi<Discovery>(open ? `/stores/${storeId}/competitors-discovery` : null);
  const [tab, setTab] = useState<"url" | "preset" | "ai">("url");
  const [form, setForm] = useState({ website: "", name: "", groupLabel: "" });
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const add = async (body: Record<string, string | undefined>, key: string) => {
    setBusy(key);
    setErr(null);
    try {
      await api(`/stores/${storeId}/competitors`, { method: "POST", body });
      toast({ tone: "success", title: "Rakip eklendi", body: "Site analizi ve ürün keşfi arka planda başladı." });
      invalidate(`/stores/${storeId}/competitors`);
      if (key === "url") {
        setForm({ website: "", name: "", groupLabel: "" });
        onClose();
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="Rakip ekle" description="Rakip mağazanın adresini girin ya da hazır platformlardan seçin." size="lg">
      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { value: "url", label: "Web sitesi" },
          { value: "preset", label: "Hazır platformlar" },
          { value: "ai", label: <span className="inline-flex items-center gap-1.5"><Sparkles className="size-3.5" /> AI ile keşfet</span> },
        ]}
        className="mb-5"
      />
      {err && (
        <div className="mb-4">
          <Notice tone="danger">{err}</Notice>
        </div>
      )}
      {tab === "url" && (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void add({ website: form.website, name: form.name || undefined, groupLabel: form.groupLabel || undefined }, "url");
          }}
        >
          <Field label="Web sitesi" hint="PriceWatch siteyi analiz eder: robots.txt, altyapı, site haritası ve ürün sayfalarında yapılandırılmış veri." htmlFor="cw">
            <Input id="cw" required icon={<Globe className="size-4" />} value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} placeholder="https://ornek-magaza.com" />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Görünen ad" hint="Boş bırakılırsa siteden alınır" htmlFor="cn">
              <Input id="cn" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </Field>
            <Field label="Rakip grubu" hint="Ör. Doğrudan rakip, Pazaryeri satıcısı" htmlFor="cg">
              <Input id="cg" value={form.groupLabel} onChange={(e) => setForm({ ...form, groupLabel: e.target.value })} list="groups" />
              <datalist id="groups">
                <option value="Doğrudan rakip" />
                <option value="Dolaylı rakip" />
                <option value="Pazaryeri" />
                <option value="Marka mağazası" />
              </datalist>
            </Field>
          </div>
          <div className="flex justify-end">
            <Button type="submit" variant="primary" loading={busy === "url"} icon={<Plus className="size-4" />}>
              Rakibi ekle
            </Button>
          </div>
        </form>
      )}
      {tab === "preset" && (
        <div>
          <Notice tone="info" title="Pazaryerlerinde veri erişimi">
            Pazaryerlerinin resmi API'leri yalnızca satıcının kendi ürünleri içindir. PriceWatch bu platformlarda yalnızca sizin eklediğiniz ürün sayfalarını, robots.txt izin verdiği ve sayfa yapılandırılmış veri sunduğu sürece okur.
          </Notice>
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            {presets.data?.map((p) => (
              <button key={p.key} disabled={busy === p.key} onClick={() => add({ presetKey: p.key }, p.key)} className="flex items-center justify-between rounded-[var(--radius-control)] border border-line px-3.5 py-3 text-left transition hover:border-line-strong hover:bg-surface-hover">
                <span>
                  <span className="block text-sm font-medium text-ink-1">{p.name}</span>
                  <span className="text-xs text-ink-3">{KIND[p.kind]}</span>
                </span>
                {busy === p.key ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4 text-accent-text" />}
              </button>
            ))}
          </div>
        </div>
      )}
      {tab === "ai" && (
        <div className="space-y-4">
          {!me?.features?.ai ? (
            <Notice tone="warning" title="AI servisi yapılandırılmamış">
              AI rakip keşfi için sunucu ortamına ANTHROPIC_API_KEY eklenmelidir.
            </Notice>
          ) : (
            <>
              <p className="text-sm text-ink-2">AI, ürün kataloğunuzu (kategoriler, markalar, örnek ürünler) inceleyerek aynı ürünleri ya da markaları satan mağazaları önerir. Önerilen adresler eklenmeden önce erişilebilirlik için denetlenir.</p>
              <Button
                variant="primary"
                icon={<Sparkles className="size-4" />}
                loading={discovery.data?.job?.status === "running" || discovery.data?.job?.status === "queued" || busy === "ai"}
                onClick={async () => {
                  setBusy("ai");
                  try {
                    await api(`/stores/${storeId}/competitors/discover-ai`, { method: "POST" });
                    const poll = setInterval(async () => {
                      await discovery.mutate();
                    }, 4000);
                    setTimeout(() => clearInterval(poll), 120_000);
                  } catch (e) {
                    setErr((e as Error).message);
                  } finally {
                    setBusy(null);
                  }
                }}
              >
                Rakip öner
              </Button>
            </>
          )}
          {discovery.data?.result && (
            <div className="space-y-2">
              <div className="text-xs text-ink-3">
                {discovery.data.result.payload.basis === "web_search" ? "Web araması ile bulundu" : "Model bilgisine dayanır (web araması yapılamadı) — doğrulayarak ekleyin"} · {relTime(discovery.data.result.createdAt)}
              </div>
              {discovery.data.result.payload.suggestions.map((s) => (
                <div key={s.website} className="flex items-start justify-between gap-3 rounded-[var(--radius-inner)] border border-line p-3.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-ink-1">{s.name}</span>
                      <Badge tone={s.verification === "reachable" ? "success" : "warning"}>{s.verification === "reachable" ? "Erişilebilir" : "Doğrulanamadı"}</Badge>
                    </div>
                    <div className="truncate text-xs text-ink-3">{s.website}</div>
                    <p className="mt-1.5 text-[13px] text-ink-2">{s.reason}</p>
                  </div>
                  <Button size="sm" loading={busy === s.website} onClick={() => add({ website: s.website, name: s.name }, s.website)}>
                    Ekle
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

export default function CompetitorsPage() {
  const { store } = useSession();
  const toast = useToast();
  const { data, error, loading, mutate } = useApi<CompetitorRow[]>(store ? `/stores/${store.id}/competitors` : null, { refreshMs: 20_000 });
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [group, setGroup] = useState("");
  const [view, setView] = useState<"all" | "store" | "marketplace">("all");
  const groups = useMemo(() => [...new Set((data ?? []).map((c) => c.groupLabel).filter(Boolean))] as string[], [data]);
  const list = (data ?? []).filter((c) => (!q || c.name.toLocaleLowerCase("tr").includes(q.toLocaleLowerCase("tr")) || c.domain.includes(q.toLowerCase())) && (!group || c.groupLabel === group) && (view === "all" || (view === "store" ? c.kind === "store" : c.kind !== "store")));

  const act = async (c: CompetitorRow, action: "scan" | "toggle" | "delete") => {
    if (!store) return;
    try {
      if (action === "scan") {
        await api(`/stores/${store.id}/competitors/${c.id}/scan`, { method: "POST" });
        toast({ tone: "info", title: "Tarama kuyruğa alındı", body: c.name });
      } else if (action === "toggle") {
        await api(`/stores/${store.id}/competitors/${c.id}`, { method: "PUT", body: { trackingEnabled: !c.trackingEnabled } });
      } else {
        if (!confirm(`${c.name} ve bütün takip verileri silinsin mi?`)) return;
        await api(`/stores/${store.id}/competitors/${c.id}`, { method: "DELETE" });
        toast({ tone: "success", title: "Rakip silindi" });
      }
      void mutate();
    } catch (e) {
      toast({ tone: "danger", title: "İşlem başarısız", body: (e as Error).message });
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow="Rekabet"
        title="Rakipler"
        description="Rakiplerinizi tek merkezden yönetin. Her rakip için erişim yöntemi, takip edilen ürünler ve son hareketler."
        actions={
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>
            Rakip ekle
          </Button>
        }
      />
      <div className="mb-5 flex flex-col gap-3 md:flex-row md:items-center">
        <Tabs value={view} onChange={setView} items={[{ value: "all", label: "Tümü", count: data?.length }, { value: "store", label: "Mağazalar" }, { value: "marketplace", label: "Pazaryerleri" }]} />
        <div className="flex flex-1 gap-2 md:justify-end">
          <Input icon={<Search className="size-4" />} placeholder="Rakip ara" value={q} onChange={(e) => setQ(e.target.value)} className="md:w-64" />
          {groups.length > 0 && (
            <Select value={group} onChange={(e) => setGroup(e.target.value)} className="w-48">
              <option value="">Bütün gruplar</option>
              {groups.map((g) => (
                <option key={g}>{g}</option>
              ))}
            </Select>
          )}
        </div>
      </div>
      {error && !data ? (
        <ErrorState error={error} onRetry={mutate} />
      ) : loading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-56 rounded-[var(--radius-card)]" />)}</div>
      ) : !list.length ? (
        <Card>
          <EmptyState icon={<Swords className="size-6" />} title={data?.length ? "Aramaya uyan rakip yok" : "Henüz rakip eklemediniz"} description="Rakip mağazanın adresini ekleyin; PriceWatch siteyi analiz eder, ürünlerinize benzeyenleri bulur ve fiyatlarını takip etmeye başlar." action={<Button variant="primary" onClick={() => setOpen(true)} icon={<Plus className="size-4" />}>Rakip ekle</Button>} />
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {list.map((c, i) => (
            <Card key={c.id} interactive className="flex animate-fade-up flex-col" style={{ animationDelay: `${Math.min(i, 8) * 40}ms` }}>
              <Link href={`/competitors/${c.id}`} className="flex-1 p-5">
                <div className="flex items-start gap-3">
                  <CompetitorAvatar name={c.name} logo={c.logoUrl} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold text-ink-1">{c.name}</div>
                    <div className="truncate text-xs text-ink-3">{c.domain}</div>
                  </div>
                  <Badge tone={STATUS[c.status]?.tone ?? "neutral"} dot>
                    {c.status === "pending" && <Loader2 className="size-3 animate-spin" />}
                    {STATUS[c.status]?.label ?? c.status}
                  </Badge>
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <Badge>{KIND[c.kind] ?? c.kind}</Badge>
                  {c.groupLabel && <Badge tone="accent">{c.groupLabel}</Badge>}
                </div>
                <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                  {[
                    ["Takipte", c.trackedProducts],
                    ["Eşleşen", c.matchedProducts],
                    ["7 gün hareket", c.events7d],
                  ].map(([l, v]) => (
                    <div key={l as string} className="rounded-[var(--radius-control)] bg-surface-2 py-2.5">
                      <div className="text-lg font-semibold tabular-nums text-ink-1">{v}</div>
                      <div className="text-[11px] text-ink-3">{l}</div>
                    </div>
                  ))}
                </div>
                {(c.status === "blocked" || c.status === "limited" || c.lastError) && (
                  <div className="mt-3 flex items-start gap-2 text-xs text-ink-3">
                    <ShieldAlert className={cn("mt-0.5 size-3.5 shrink-0", c.status === "blocked" ? "text-danger" : "text-warning")} />
                    <span className="line-clamp-2">{c.lastError || c.accessNote}</span>
                  </div>
                )}
              </Link>
              <div className="flex items-center justify-between border-t border-line px-3 py-2">
                <span className="px-2 text-xs text-ink-3">{c.lastScanAt ? `Son tarama ${relTime(c.lastScanAt)}` : "Henüz taranmadı"}</span>
                <div className="flex">
                  <Tooltip content="Şimdi tara">
                    <Button size="icon" variant="ghost" onClick={() => act(c, "scan")} aria-label="Şimdi tara">
                      <RefreshCw className="size-4" />
                    </Button>
                  </Tooltip>
                  <Tooltip content={c.trackingEnabled ? "Takibi duraklat" : "Takibi sürdür"}>
                    <Button size="icon" variant="ghost" onClick={() => act(c, "toggle")} aria-label={c.trackingEnabled ? "Takibi duraklat" : "Takibi sürdür"}>
                      {c.trackingEnabled ? <Pause className="size-4" /> : <Play className="size-4" />}
                    </Button>
                  </Tooltip>
                  <Tooltip content="Sil">
                    <Button size="icon" variant="ghost" onClick={() => act(c, "delete")} aria-label="Sil">
                      <Trash2 className="size-4" />
                    </Button>
                  </Tooltip>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
      {store && <AddCompetitor open={open} onClose={() => setOpen(false)} storeId={store.id} />}
    </div>
  );
}
