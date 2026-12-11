"use client";
import { ArrowLeft, ExternalLink, Globe, Link2, Loader2, Megaphone, Plus, RefreshCw, Save, Search, Settings2, ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { EventIcon } from "@/components/app/bits";
import { CompetitorAvatar, KIND, STATUS } from "@/components/app/competitor-bits";
import { useSession } from "@/components/app/session";
import { EventsByDay } from "@/components/charts";
import { Badge, Button, Card, CardHeader, cn, EmptyState, ErrorState, Field, Input, Modal, Notice, Skeleton, Switch, Table, Tabs, Td, Th, useToast } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { dateTime, money, pct, relTime } from "@/lib/format";

type CP = { id: string; url: string; title: string | null; brand: string | null; price: number | null; listPrice: number | null; inStock: boolean | null; rating: number | null; reviewCount: number | null; status: string; lastCheckedAt: string | null; lastError: string | null; matched: boolean; dataSource: string | null; imageUrl: string | null; gtin: string | null };
type Detail = {
  competitor: { id: string; name: string; website: string; domain: string; logoUrl: string | null; kind: string; groupLabel: string | null; trackingEnabled: boolean; status: string; accessNote: string | null; lastScanAt: string | null; lastError: string | null; notes: string | null; siteProfile: Record<string, unknown>; competitionScore: number | null };
  products: CP[];
  events: { id: number; type: string; label: string; product: string | null; oldValue: string | null; newValue: string | null; deltaPct: number | null; occurredAt: string }[];
  campaigns: { id: string; type: string; title: string; detail: string | null; discountPct: number | null; active: boolean; startedAt: string; endedAt: string | null; competitorProductId: string | null }[];
  eventsByDay: { day: string; type: string; n: number }[];
  lastJob: { type: string; status: string; progress: { message?: string; pct?: number }; last_error: string | null } | null;
  stats: { tracked: number; withPrice: number; sharedProducts: number; theyCheaper: number; newProducts30d: number; activeCampaigns: number };
};

const CAMPAIGN_TYPES: Record<string, string> = { discount: "İndirim", coupon: "Kupon", free_shipping: "Ücretsiz kargo", basket_discount: "Sepette indirim", bundle: "Çoklu ürün", homepage: "Ana sayfa", seasonal: "Sezonluk" };

export default function CompetitorDetail() {
  const { id } = useParams<{ id: string }>();
  const { store } = useSession();
  const toast = useToast();
  const router = useRouter();
  const base = store ? `/stores/${store.id}/competitors/${id}` : null;
  const { data, error, loading, mutate } = useApi<Detail>(base, { refreshMs: 15_000 });
  const [tab, setTab] = useState<"products" | "events" | "campaigns" | "profile">("products");
  const [q, setQ] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ name: string; groupLabel: string; notes: string } | null>(null);
  const byDay = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of data?.eventsByDay ?? []) m.set(r.day, (m.get(r.day) ?? 0) + r.n);
    return [...m.entries()].map(([day, n]) => ({ day, n }));
  }, [data]);

  const run = async (action: "scan" | "discover" | "analyze") => {
    if (!base) return;
    setBusy(action);
    try {
      await api(`${base}/${action}`, { method: "POST" });
      toast({ tone: "info", title: action === "scan" ? "Tarama başlatıldı" : action === "discover" ? "Ürün keşfi başlatıldı" : "Site analizi başlatıldı" });
      setTimeout(mutate, 2000);
    } catch (e) {
      toast({ tone: "danger", title: "Başlatılamadı", body: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };

  if (error && !data) return <ErrorState error={error} onRetry={mutate} />;
  if (loading || !data)
    return (
      <div className="space-y-4">
        <Skeleton className="h-36 rounded-[var(--radius-card)]" />
        <Skeleton className="h-96 rounded-[var(--radius-card)]" />
      </div>
    );
  const c = data.competitor;
  const st = STATUS[c.status] ?? { label: c.status, tone: "neutral" as const };
  const products = data.products.filter((p) => !q || (p.title ?? p.url).toLocaleLowerCase("tr").includes(q.toLocaleLowerCase("tr")));
  const jobRunning = data.lastJob && (data.lastJob.status === "running" || data.lastJob.status === "queued");

  return (
    <div className="space-y-5">
      <Link href="/competitors" className="inline-flex items-center gap-1.5 text-sm text-ink-3 hover:text-ink-1">
        <ArrowLeft className="size-4" /> Rakipler
      </Link>
      <Card className="p-5 md:p-6">
        <div className="flex flex-col gap-5 md:flex-row md:items-start md:justify-between">
          <div className="flex items-start gap-4">
            <CompetitorAvatar name={c.name} logo={c.logoUrl} size={56} />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-display text-2xl font-semibold tracking-tight text-ink-1">{c.name}</h1>
                <Badge tone={st.tone} dot>
                  {st.label}
                </Badge>
                <Badge>{KIND[c.kind]}</Badge>
                {c.groupLabel && <Badge tone="accent">{c.groupLabel}</Badge>}
              </div>
              <a href={c.website} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-sm text-ink-3 hover:text-accent-text">
                <Globe className="size-3.5" /> {c.domain} <ExternalLink className="size-3" />
              </a>
              <div className="mt-1 text-xs text-ink-3">{c.lastScanAt ? `Son analiz ${dateTime(c.lastScanAt)}` : "Henüz taranmadı"}</div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" icon={<RefreshCw className={cn("size-4", busy === "scan" && "animate-spin")} />} onClick={() => run("scan")}>
              Şimdi tara
            </Button>
            {c.kind === "store" && (
              <Button size="sm" icon={<Search className="size-4" />} onClick={() => run("discover")} loading={busy === "discover"}>
                Ürün keşfet
              </Button>
            )}
            <Button size="sm" variant="primary" icon={<Plus className="size-4" />} onClick={() => setAddOpen(true)}>
              Ürün sayfası ekle
            </Button>
          </div>
        </div>
        {jobRunning && (
          <div className="mt-4 flex items-center gap-2 rounded-[var(--radius-inner)] bg-accent-soft px-3.5 py-2.5 text-sm text-accent-text">
            <Loader2 className="size-4 animate-spin" /> {data.lastJob!.progress?.message || "İşlem sırada"}
          </div>
        )}
        {(c.accessNote || c.lastError) && (
          <div className="mt-4">
            <Notice tone={c.status === "blocked" || c.status === "error" ? "danger" : c.status === "limited" ? "warning" : "info"} title="Veri erişimi">
              {c.lastError ? `${c.lastError} ` : ""}
              {c.accessNote}
            </Notice>
          </div>
        )}
        <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          {[
            ["Takip edilen ürün", data.stats.tracked],
            ["Fiyatı okunan", data.stats.withPrice],
            ["Sizinle ortak", data.stats.sharedProducts],
            ["Sizden ucuz", data.stats.theyCheaper],
            ["Yeni ürün (30 gün)", data.stats.newProducts30d],
            ["Aktif kampanya", data.stats.activeCampaigns],
          ].map(([l, v]) => (
            <div key={l as string} className="rounded-[var(--radius-inner)] bg-surface-2 px-4 py-3">
              <div className="text-xl font-semibold tabular-nums text-ink-1">{v}</div>
              <div className="text-xs text-ink-3">{l}</div>
            </div>
          ))}
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Hareket yoğunluğu" subtitle="Son 30 gündeki fiyat, stok, kampanya ve ürün hareketleri" />
          <div className="px-4 pb-4">
            <EventsByDay data={byDay} />
          </div>
        </Card>
        <Card>
          <CardHeader icon={<ShieldCheck className="size-5" />} title="Site profili" />
          <dl className="space-y-2 px-5 pb-5 text-sm">
            {[
              ["Altyapı", (c.siteProfile.platform as string) || "Tespit edilemedi"],
              ["Yapılandırılmış veri", (c.siteProfile.structuredData as string) || (c.kind === "store" ? "Bulunamadı" : "—")],
              ["Ürün adresi kaynağı", ({ sitemap: "Site haritası", links: "Sayfa bağlantıları", none: "Bulunamadı" } as Record<string, string>)[c.siteProfile.urlSource as string] ?? (c.kind === "store" ? "—" : "Elle eklenen sayfalar")],
              ["Bulunan ürün adresi", String(c.siteProfile.productUrlCount ?? "—")],
              ["robots.txt", c.siteProfile.robotsStatus === 200 ? "Var, uyuluyor" : c.siteProfile.robotsStatus ? `HTTP ${c.siteProfile.robotsStatus}` : "—"],
              ["Tarama gecikmesi", c.siteProfile.crawlDelay ? `${c.siteProfile.crawlDelay} sn` : "En az 3 sn"],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4">
                <dt className="text-ink-3">{k}</dt>
                <dd className="text-right font-medium text-ink-1">{v}</dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>

      <Card>
        <div className="flex flex-col gap-3 px-5 pt-5 pb-4 md:flex-row md:items-center md:justify-between">
          <Tabs
            value={tab}
            onChange={setTab}
            items={[
              { value: "products", label: "Ürünler", count: data.products.length },
              { value: "events", label: "Hareketler", count: data.events.length },
              { value: "campaigns", label: "Kampanyalar", count: data.campaigns.filter((x) => x.active).length },
              { value: "profile", label: <span className="inline-flex items-center gap-1.5"><Settings2 className="size-3.5" /> Ayarlar</span> },
            ]}
          />
          {tab === "products" && <Input icon={<Search className="size-4" />} placeholder="Ürün ara" value={q} onChange={(e) => setQ(e.target.value)} className="md:w-64" />}
        </div>

        {tab === "products" &&
          (products.length ? (
            <Table>
              <thead>
                <tr>
                  <Th>Ürün</Th>
                  <Th align="right">Fiyat</Th>
                  <Th>Stok</Th>
                  <Th>Puan</Th>
                  <Th>Eşleşme</Th>
                  <Th>Son kontrol</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {products.map((p) => (
                  <tr key={p.id} className="hover:bg-surface-hover">
                    <Td className="max-w-md">
                      <div className="truncate font-medium">{p.title ?? <span className="text-ink-3">Henüz okunmadı</span>}</div>
                      <a href={p.url} target="_blank" rel="noopener noreferrer" className="block truncate text-xs text-ink-3 hover:text-accent-text">
                        {p.url.replace(/^https?:\/\//, "")}
                      </a>
                      {p.lastError && p.status !== "active" && <div className="mt-0.5 text-xs text-danger">{p.lastError}</div>}
                    </Td>
                    <Td align="right">
                      <div className="font-medium">{money(p.price)}</div>
                      {p.listPrice && p.price && <div className="text-xs text-ink-3 line-through">{money(p.listPrice)}</div>}
                    </Td>
                    <Td>{p.inStock === null ? <span className="text-ink-3">—</span> : p.inStock ? <Badge tone="success">Stokta</Badge> : <Badge tone="danger">Tükendi</Badge>}</Td>
                    <Td>{p.rating ? `${p.rating.toLocaleString("tr-TR")} (${p.reviewCount ?? 0})` : <span className="text-ink-3">—</span>}</Td>
                    <Td>{p.matched ? <Badge tone="accent">Eşleşti</Badge> : <span className="text-xs text-ink-3">Yok</span>}</Td>
                    <Td className="text-xs whitespace-nowrap text-ink-3">{relTime(p.lastCheckedAt)}</Td>
                    <Td>
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label="Takipten çıkar"
                        onClick={async () => {
                          await api(`/stores/${store!.id}/competitor-products/${p.id}`, { method: "DELETE" });
                          void mutate();
                        }}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <EmptyState icon={<Link2 className="size-6" />} title="Takip edilen ürün yok" description={c.kind === "store" ? "Ürün keşfi sitenin haritasından kataloğunuza benzeyen ürünleri bulur. Ürün adresi de ekleyebilirsiniz." : "Bu platformda takip etmek istediğiniz ürün sayfalarının adresini ekleyin."} action={<Button variant="primary" onClick={() => setAddOpen(true)}>Ürün sayfası ekle</Button>} />
          ))}

        {tab === "events" && (
          <div className="px-3 pb-3">
            {data.events.length ? (
              <ul>
                {data.events.map((e) => (
                  <li key={e.id} className="flex items-center gap-3 rounded-[var(--radius-control)] px-2 py-2.5">
                    <EventIcon type={e.type} />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm text-ink-1">{e.label}</div>
                      <div className="truncate text-xs text-ink-3">{e.product ?? "Site geneli"}</div>
                    </div>
                    <div className="text-right text-sm">
                      {e.oldValue && e.newValue && /^\d/.test(e.newValue) ? (
                        <span className="tabular-nums text-ink-2">
                          {money(Number(e.oldValue))} → <b className="text-ink-1">{money(Number(e.newValue))}</b>
                        </span>
                      ) : (
                        <span className="text-ink-2">{e.newValue ?? e.oldValue}</span>
                      )}
                      {e.deltaPct !== null && <div className={cn("text-xs", e.deltaPct < 0 ? "text-danger" : "text-success")}>{pct(e.deltaPct)}</div>}
                    </div>
                    <span className="w-24 text-right text-xs text-ink-3">{relTime(e.occurredAt)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title="Henüz hareket yok" description="İlk taramadan sonra yapılan taramalarda değişiklikler burada listelenir." />
            )}
          </div>
        )}

        {tab === "campaigns" && (
          <div className="grid gap-3 px-5 pb-5 md:grid-cols-2">
            {data.campaigns.length ? (
              data.campaigns.map((k) => (
                <div key={k.id} className="rounded-[var(--radius-inner)] border border-line p-4">
                  <div className="flex items-center justify-between gap-2">
                    <Badge tone={k.active ? "warning" : "neutral"} icon={<Megaphone className="size-3" />}>
                      {CAMPAIGN_TYPES[k.type] ?? k.type}
                    </Badge>
                    <span className="text-xs text-ink-3">{k.active ? `${relTime(k.startedAt)} başladı` : `Bitti · ${relTime(k.endedAt)}`}</span>
                  </div>
                  <div className="mt-2 text-sm font-medium text-ink-1">{k.title}</div>
                  {k.detail && <div className="mt-0.5 text-xs text-ink-3">{k.detail}</div>}
                  <div className="mt-1 text-xs text-ink-3">{k.competitorProductId ? "Ürün sayfası" : "Site geneli"}</div>
                </div>
              ))
            ) : (
              <div className="col-span-2">
                <EmptyState icon={<Megaphone className="size-6" />} title="Kampanya tespit edilmedi" description="Ana sayfada ve ürün sayfalarında indirim, kupon, ücretsiz kargo, sepette indirim gibi işaretler aranır." />
              </div>
            )}
          </div>
        )}

        {tab === "profile" && (
          <div className="max-w-xl space-y-4 px-5 pb-6">
            <Switch
              checked={c.trackingEnabled}
              onChange={async (v) => {
                await api(base!, { method: "PUT", body: { trackingEnabled: v } });
                void mutate();
              }}
              label="Takip açık (periyodik tarama)"
            />
            <Field label="Görünen ad">
              <Input value={edit?.name ?? c.name} onChange={(e) => setEdit({ name: e.target.value, groupLabel: edit?.groupLabel ?? c.groupLabel ?? "", notes: edit?.notes ?? c.notes ?? "" })} />
            </Field>
            <Field label="Rakip grubu">
              <Input value={edit?.groupLabel ?? c.groupLabel ?? ""} onChange={(e) => setEdit({ name: edit?.name ?? c.name, groupLabel: e.target.value, notes: edit?.notes ?? c.notes ?? "" })} />
            </Field>
            <Field label="Notlar">
              <Input value={edit?.notes ?? c.notes ?? ""} onChange={(e) => setEdit({ name: edit?.name ?? c.name, groupLabel: edit?.groupLabel ?? c.groupLabel ?? "", notes: e.target.value })} />
            </Field>
            <div className="flex flex-wrap justify-between gap-2 pt-2">
              <Button
                variant="ghost"
                className="text-danger"
                icon={<Trash2 className="size-4" />}
                onClick={async () => {
                  if (!confirm(`${c.name} silinsin mi? Bütün takip verileri silinir.`)) return;
                  await api(base!, { method: "DELETE" });
                  router.push("/competitors");
                }}
              >
                Rakibi sil
              </Button>
              <div className="flex gap-2">
                <Button icon={<Sparkles className="size-4" />} onClick={() => run("analyze")} loading={busy === "analyze"}>
                  Siteyi yeniden analiz et
                </Button>
                <Button
                  variant="primary"
                  icon={<Save className="size-4" />}
                  disabled={!edit}
                  onClick={async () => {
                    await api(base!, { method: "PUT", body: { name: edit!.name, groupLabel: edit!.groupLabel || null, notes: edit!.notes || null } });
                    setEdit(null);
                    toast({ tone: "success", title: "Kaydedildi" });
                    void mutate();
                  }}
                >
                  Kaydet
                </Button>
              </div>
            </div>
          </div>
        )}
      </Card>

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Ürün sayfası ekle"
        description={`${c.domain} üzerindeki bir ürün sayfasının adresini girin.`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setAddOpen(false)}>
              Vazgeç
            </Button>
            <Button
              variant="primary"
              loading={busy === "add"}
              onClick={async () => {
                setBusy("add");
                try {
                  await api(`${base}/products`, { method: "POST", body: { url } });
                  toast({ tone: "success", title: "Ürün takibe alındı", body: "Sayfa birkaç saniye içinde okunacak." });
                  setUrl("");
                  setAddOpen(false);
                  void mutate();
                } catch (e) {
                  toast({ tone: "danger", title: "Eklenemedi", body: (e as Error).message });
                } finally {
                  setBusy(null);
                }
              }}
            >
              Takibe al
            </Button>
          </>
        }
      >
        <Input autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder={`${c.website}/urun/...`} icon={<Link2 className="size-4" />} />
        <p className="mt-2 text-xs text-ink-3">Sayfa robots.txt'ye uygun ve yapılandırılmış ürün bilgisi (schema.org) içeriyorsa fiyat, stok, puan ve kampanya bilgileri okunur.</p>
      </Modal>
    </div>
  );
}
