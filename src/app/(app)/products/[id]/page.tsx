"use client";
import { ArrowLeft, Bot, Copy, ExternalLink, FileText, GitCompareArrows, History, LineChart, ListPlus, Loader2, Sparkles, Tag } from "lucide-react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { ConfidenceBadge, PositionBadge } from "@/components/app/bits";
import { ManualMatch } from "@/components/app/manual-match";
import { useSession } from "@/components/app/session";
import { PriceHistoryChart, type Series } from "@/components/charts";
import { Badge, Button, Card, CardHeader, cn, EmptyState, ErrorState, Input, Notice, Skeleton, Table, Tabs, Td, Th, useToast } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { dateTime, money, num, pct, relTime } from "@/lib/format";

type Offer = { competitorProductId: string; competitorName: string; url: string; title: string | null; price: number; listPrice: number | null; inStock: boolean | null; confidence: number; confirmed: boolean; lastCheckedAt: string | null; sellerName: string | null };
type Detail = {
  product: { id: string; name: string; sku: string | null; barcode: string | null; brandName: string | null; primaryCategoryName: string | null; price: number | null; salePrice: number | null; buyingPrice: number | null; currency: string | null; stockAmount: number | null; inStock: boolean | null; status: string; url: string | null; images: { url: string; thumbUrl?: string | null }[]; pageTitle: string | null; metaDescription: string | null; descriptionHtml: string | null; externalUpdatedAt: string | null; lastSeenAt: string };
  variants: { id: string; name: string | null; sku: string | null; salePrice: number | null; stockAmount: number | null; status: string }[];
  events: { id: number; type: string; changes: Record<string, { from: unknown; to: unknown }>; occurredAt: string }[];
  position: { position: string; diffPct: number | null; minPrice: number | null; maxPrice: number | null; avgPrice: number | null; medianPrice: number | null; competitorCount: number; marginPct: number | null; cheapestCompetitor: string | null; allConfirmed: boolean; offers: Offer[] };
  recommendation: { action: string; suggestedPrice: number | null; currentPrice: number | null; floorPrice: number | null; expectedMarginPct: number | null; confidence: number; rationale: string[]; assumptions: string[]; dataAsOf: string | null } | null;
  contentAudit: { score: number; issues: { key: string; severity: string; message: string }[]; metrics: { titleLength: number; metaLength: number; descriptionWords: number | null; imageCount: number } };
  matches: { id: string; confidence: number; method: string; status: string; title: string; price: number | null; url: string; competitor: string }[];
};
type AiContent = { payload: { seoTitle: string; metaDescription: string; descriptionHtml: string; keywords: string[]; improvements: string[]; missingInfo: string[] }; createdAt: string; model: string } | null;

const EVENT_LABEL: Record<string, string> = { created: "Mağazaya eklendi", updated: "Güncellendi", deleted: "Mağazadan kaldırıldı", reactivated: "Yeniden görüldü", price_change: "Fiyat değişti", stock_change: "Stok durumu değişti" };
const RANGES = [
  { v: "24h", l: "24 saat" },
  { v: "7d", l: "7 gün" },
  { v: "30d", l: "30 gün" },
  { v: "90d", l: "90 gün" },
  { v: "365d", l: "1 yıl" },
  { v: "custom", l: "Özel" },
];

function stripTags(h: string) {
  return h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function Inner() {
  const { id } = useParams<{ id: string }>();
  const sp = useSearchParams();
  const { store, me } = useSession();
  const toast = useToast();
  const base = store ? `/stores/${store.id}/products/${id}` : null;
  const { data, error, loading, mutate } = useApi<Detail>(base);
  const [range, setRange] = useState("30d");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const histQs = range === "custom" ? (from && to ? `range=custom&from=${from}&to=${to}T23:59:59` : null) : `range=${range}`;
  const hist = useApi<{ series: Series[] }>(base && histQs ? `${base}/price-history?${histQs}` : null);
  const [tab, setTab] = useState<string>(sp.get("tab") || "prices");
  const ai = useApi<AiContent>(base && tab === "content" ? `${base}/ai-content` : null);
  const [aiBusy, setAiBusy] = useState(false);
  const [manual, setManual] = useState(false);

  if (error && !data) return <ErrorState error={error} onRetry={mutate} />;
  if (loading || !data)
    return (
      <div className="space-y-4">
        <Skeleton className="h-40 rounded-[var(--radius-card)]" />
        <Skeleton className="h-80 rounded-[var(--radius-card)]" />
      </div>
    );
  const p = data.product;
  const pos = data.position;
  const rec = data.recommendation;

  const createTask = async () => {
    if (!rec?.suggestedPrice || !store) return;
    try {
      await api(`/stores/${store.id}/tasks`, {
        method: "POST",
        body: { title: `${p.name}: fiyatı ${money(rec.suggestedPrice)} olarak değerlendir`, description: [...rec.rationale, ...rec.assumptions].join("\n"), category: "price", priority: rec.action === "lower" ? 2 : 3, expectedImpact: rec.expectedMarginPct !== null ? `Beklenen marj %${rec.expectedMarginPct}` : undefined, period: "daily", payload: { productId: p.id, suggestedPrice: rec.suggestedPrice, currentPrice: rec.currentPrice } },
      });
      toast({ tone: "success", title: "Görev Aksiyon Merkezi'ne eklendi" });
    } catch (e) {
      toast({ tone: "danger", title: "Eklenemedi", body: (e as Error).message });
    }
  };

  const genContent = async () => {
    if (!base) return;
    setAiBusy(true);
    try {
      await api(`${base}/ai-content`, { method: "POST" });
      const started = Date.now();
      const poll = async () => {
        await ai.mutate();
        if (Date.now() - started < 120_000 && (!ai.data || new Date(ai.data.createdAt).getTime() < started)) setTimeout(poll, 4000);
        else setAiBusy(false);
      };
      setTimeout(poll, 5000);
    } catch (e) {
      toast({ tone: "danger", title: "Başlatılamadı", body: (e as Error).message });
      setAiBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <Link href="/products" className="inline-flex items-center gap-1.5 text-sm text-ink-3 hover:text-ink-1">
        <ArrowLeft className="size-4" /> Ürün Analizi
      </Link>
      <Card className="p-5 md:p-6">
        <div className="flex flex-col gap-5 md:flex-row">
          {p.images[0] ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={p.images[0].thumbUrl || p.images[0].url} alt={p.name} referrerPolicy="no-referrer" className="size-28 shrink-0 rounded-[var(--radius-inner)] bg-surface-3 object-cover ring-1 ring-line" />
          ) : (
            <div className="grid size-28 shrink-0 place-items-center rounded-[var(--radius-inner)] bg-surface-3 text-ink-3 ring-1 ring-line">
              <Tag className="size-6" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <PositionBadge position={pos.position} diffPct={pos.diffPct} />
              {p.status !== "active" && <Badge tone={p.status === "deleted" ? "danger" : "neutral"}>{p.status === "deleted" ? "Mağazada yok" : "Pasif"}</Badge>}
              {!pos.allConfirmed && pos.competitorCount > 0 && <Badge tone="warning">Doğrulanmamış eşleşme var</Badge>}
            </div>
            <h1 className="mt-2 font-display text-xl font-semibold tracking-tight text-ink-1 md:text-2xl">{p.name}</h1>
            <div className="mt-1 text-sm text-ink-3">{[p.brandName, p.primaryCategoryName, p.sku && `SKU ${p.sku}`, p.barcode && `Barkod ${p.barcode}`].filter(Boolean).join(" · ")}</div>
            {p.url && (
              <a href={p.url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs text-accent-text hover:underline">
                Mağazada görüntüle <ExternalLink className="size-3" />
              </a>
            )}
          </div>
          <div className="grid shrink-0 grid-cols-3 gap-2 md:w-[380px]">
            {[
              ["Satış fiyatı", money(p.salePrice)],
              ["En düşük rakip", money(pos.minPrice)],
              ["Marj", pos.marginPct !== null ? `%${num(pos.marginPct, 1)}` : "Maliyet yok"],
              ["Medyan rakip", money(pos.medianPrice)],
              ["Rakip sayısı", String(pos.competitorCount)],
              ["Stok", p.inStock === false ? "Tükendi" : num(p.stockAmount)],
            ].map(([l, v]) => (
              <div key={l} className="rounded-[var(--radius-control)] bg-surface-2 px-3 py-2.5">
                <div className="truncate text-[15px] font-semibold tabular-nums text-ink-1">{v}</div>
                <div className="text-[11px] text-ink-3">{l}</div>
              </div>
            ))}
          </div>
        </div>
      </Card>

      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { value: "prices", label: "Fiyat ve rakipler" },
          { value: "content", label: "İçerik & SEO" },
          { value: "history", label: "Geçmiş" },
        ]}
      />

      {tab === "prices" && (
        <div className="grid gap-4 xl:grid-cols-3">
          <Card className="xl:col-span-2">
            <CardHeader
              icon={<LineChart className="size-5" />}
              title="Fiyat geçmişi"
              subtitle="Mağazanız ve eşleşen rakip ürünler"
              action={
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Tabs value={range} onChange={setRange} items={RANGES.map((r) => ({ value: r.v, label: r.l }))} />
                </div>
              }
            />
            {range === "custom" && (
              <div className="flex flex-wrap items-center gap-2 px-5 pb-2">
                <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-44" aria-label="Başlangıç" />
                <span className="text-ink-3">–</span>
                <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-44" aria-label="Bitiş" />
              </div>
            )}
            <div className="px-5 pb-5">{hist.loading ? <Skeleton className="h-72" /> : <PriceHistoryChart series={hist.data?.series ?? []} />}</div>
          </Card>
          <Card>
            <CardHeader icon={<Sparkles className="size-5" />} title="Fiyat önerisi" subtitle={rec?.dataAsOf ? `Veri: ${relTime(rec.dataAsOf)}` : "Kârlılık ve rekabet dengesi"} />
            <div className="px-5 pb-5">
              {!rec ? (
                <p className="text-sm text-ink-3">Öneri yok.</p>
              ) : (
                <>
                  <div className="rounded-[var(--radius-inner)] bg-[linear-gradient(135deg,var(--accent-soft),var(--accent-2-soft))] p-4">
                    <div className="text-xs font-medium text-accent-text">{{ raise: "Fiyatı artırma alanı", lower: "Fiyatı düşürmeyi değerlendir", hold: "Fiyatı koru", review: "Farklılaştırma önerilir" }[rec.action]}</div>
                    <div className="mt-1 flex items-end gap-2">
                      <span className="font-display text-3xl font-semibold tabular-nums text-ink-1">{money(rec.suggestedPrice)}</span>
                      {rec.currentPrice !== null && rec.suggestedPrice !== null && rec.suggestedPrice !== rec.currentPrice && <span className="pb-1 text-sm text-ink-3">şu an {money(rec.currentPrice)}</span>}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2 text-xs text-ink-2">
                      {rec.expectedMarginPct !== null && <span>Beklenen marj %{rec.expectedMarginPct}</span>}
                      {rec.floorPrice !== null && <span>· Taban {money(rec.floorPrice)}</span>}
                      <span>· Güven %{rec.confidence}</span>
                    </div>
                  </div>
                  <ul className="mt-4 space-y-2 text-sm text-ink-2">
                    {rec.rationale.map((r) => (
                      <li key={r} className="flex gap-2">
                        <span className="mt-2 size-1.5 shrink-0 rounded-full bg-accent" />
                        {r}
                      </li>
                    ))}
                  </ul>
                  {rec.assumptions.length > 0 && <div className="mt-3 rounded-[var(--radius-control)] bg-surface-2 p-3 text-xs text-ink-3">Varsayımlar: {rec.assumptions.join(" ")}</div>}
                  <p className="mt-3 text-xs text-ink-3">Fiyat değişiklikleri ilk sürümde yalnızca öneri olarak sunulur; mağazanızda değişikliği siz yaparsınız.</p>
                  {rec.action !== "hold" && rec.suggestedPrice !== null && (
                    <Button variant="primary" className="mt-4 w-full" icon={<ListPlus className="size-4" />} onClick={createTask}>
                      Görev olarak ekle
                    </Button>
                  )}
                </>
              )}
            </div>
          </Card>
          <Card className="xl:col-span-3">
            <CardHeader icon={<GitCompareArrows className="size-5" />} title="Rakip teklifleri" subtitle={pos.competitorCount ? `${pos.competitorCount} rakip · stokta olmayanlar fiyat karşılaştırmasına katılmaz` : undefined} action={<Button size="sm" variant="ghost" onClick={() => setManual(true)}>Elle eşleştir</Button>} />
            {pos.offers.length ? (
              <Table>
                <thead>
                  <tr>
                    <Th>Rakip</Th>
                    <Th>Ürün</Th>
                    <Th align="right">Fiyat</Th>
                    <Th align="right">Fark</Th>
                    <Th>Stok</Th>
                    <Th>Eşleşme</Th>
                    <Th>Kontrol</Th>
                  </tr>
                </thead>
                <tbody>
                  {pos.offers.map((o) => (
                    <tr key={o.competitorProductId} className="hover:bg-surface-hover">
                      <Td className="font-medium">{o.competitorName}</Td>
                      <Td className="max-w-sm">
                        <a href={o.url} target="_blank" rel="noopener noreferrer" className="block truncate hover:text-accent-text">
                          {o.title}
                        </a>
                        {o.sellerName && <div className="text-xs text-ink-3">Satıcı: {o.sellerName}</div>}
                      </Td>
                      <Td align="right">
                        <div className="font-medium">{money(o.price)}</div>
                        {o.listPrice && <div className="text-xs text-ink-3 line-through">{money(o.listPrice)}</div>}
                      </Td>
                      <Td align="right">{p.salePrice ? <span className={cn("tabular-nums", p.salePrice > o.price ? "text-danger" : "text-success")}>{pct(((p.salePrice - o.price) / o.price) * 100)}</span> : "—"}</Td>
                      <Td>{o.inStock === false ? <Badge tone="danger">Yok</Badge> : o.inStock ? <Badge tone="success">Var</Badge> : <span className="text-ink-3">—</span>}</Td>
                      <Td>
                        <div className="flex items-center gap-1.5">
                          <ConfidenceBadge value={o.confidence} />
                          {o.confirmed && <Badge tone="accent">Onaylı</Badge>}
                        </div>
                      </Td>
                      <Td className="text-xs whitespace-nowrap text-ink-3">{relTime(o.lastCheckedAt)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            ) : (
              <EmptyState icon={<GitCompareArrows className="size-6" />} title="Eşleşen rakip ürün yok" description="Rakiplerde bu ürünü takip etmek için rakibin ürün sayfasını ekleyin ya da elle eşleştirin." action={<Button size="sm" onClick={() => setManual(true)}>Elle eşleştir</Button>} />
            )}
          </Card>
        </div>
      )}

      {tab === "content" && (
        <div className="grid gap-4 xl:grid-cols-3">
          <Card>
            <CardHeader icon={<FileText className="size-5" />} title="İçerik denetimi" />
            <div className="px-5 pb-5">
              <div className="flex items-center gap-4">
                <span className={cn("grid size-16 place-items-center rounded-2xl font-display text-2xl font-semibold", data.contentAudit.score >= 80 ? "bg-success-soft text-success" : data.contentAudit.score >= 55 ? "bg-warning-soft text-warning" : "bg-danger-soft text-danger")}>{data.contentAudit.score}</span>
                <div className="text-sm text-ink-2">
                  Başlık {data.contentAudit.metrics.titleLength} karakter · Meta {data.contentAudit.metrics.metaLength} karakter · Açıklama {data.contentAudit.metrics.descriptionWords ?? "?"} kelime · {data.contentAudit.metrics.imageCount} görsel
                </div>
              </div>
              <ul className="mt-4 space-y-2">
                {data.contentAudit.issues.map((i) => (
                  <li key={i.key} className="flex items-start gap-2 text-sm text-ink-2">
                    <Badge tone={i.severity === "high" ? "danger" : i.severity === "medium" ? "warning" : "neutral"}>{{ high: "Kritik", medium: "Orta", low: "Düşük" }[i.severity]}</Badge>
                    {i.message}
                  </li>
                ))}
                {!data.contentAudit.issues.length && <li className="text-sm text-success">İçerik iyi görünüyor.</li>}
              </ul>
              {p.descriptionHtml === null && (
                <Button
                  size="sm"
                  className="mt-4"
                  onClick={async () => {
                    await api(`${base}/description`, { method: "POST" }).catch((e) => toast({ tone: "danger", title: "Okunamadı", body: (e as Error).message }));
                    void mutate();
                  }}
                >
                  Açıklamayı IdeaSoft'tan oku
                </Button>
              )}
            </div>
          </Card>
          <Card className="xl:col-span-2">
            <CardHeader
              icon={<Bot className="size-5" />}
              title="AI içerik taslağı"
              subtitle="Rakiplerin hangi bilgileri sunduğundan öğrenir, metinlerini kopyalamaz. Ürün verisinde olmayan bilgi uydurulmaz."
              action={
                <Button size="sm" variant="primary" icon={aiBusy ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />} disabled={aiBusy || !me?.features?.ai} onClick={genContent}>
                  {ai.data ? "Yeniden oluştur" : "Taslak oluştur"}
                </Button>
              }
            />
            <div className="space-y-4 px-5 pb-5">
              {!me?.features?.ai && <Notice tone="warning">AI servisi yapılandırılmamış (ANTHROPIC_API_KEY).</Notice>}
              {aiBusy && (
                <div className="flex items-center gap-3 rounded-[var(--radius-inner)] bg-accent-soft px-4 py-3 text-sm text-accent-text">
                  <Loader2 className="size-4 animate-spin" /> AI ürün verilerini ve rakip içeriklerini inceliyor…
                </div>
              )}
              {ai.data && (
                <>
                  {[
                    ["SEO başlığı", ai.data.payload.seoTitle],
                    ["Meta açıklama", ai.data.payload.metaDescription],
                    ["Açıklama", stripTags(ai.data.payload.descriptionHtml)],
                  ].map(([l, v]) => (
                    <div key={l} className="rounded-[var(--radius-inner)] border border-line p-4">
                      <div className="mb-1.5 flex items-center justify-between">
                        <span className="text-xs font-medium text-ink-3">{l}</span>
                        <Button
                          size="sm"
                          variant="ghost"
                          icon={<Copy className="size-3.5" />}
                          onClick={() => {
                            void navigator.clipboard?.writeText(l === "Açıklama" ? ai.data!.payload.descriptionHtml : v);
                            toast({ tone: "success", title: "Kopyalandı" });
                          }}
                        >
                          Kopyala
                        </Button>
                      </div>
                      <p className="text-sm leading-relaxed text-ink-1">{v}</p>
                    </div>
                  ))}
                  {ai.data.payload.missingInfo.length > 0 && (
                    <Notice tone="warning" title="Eklemeniz gereken bilgiler">
                      {ai.data.payload.missingInfo.join(" · ")}
                    </Notice>
                  )}
                  <div className="text-xs text-ink-3">
                    {ai.data.model} · {dateTime(ai.data.createdAt)} · İçeriği mağaza panelinize siz aktarırsınız.
                  </div>
                </>
              )}
            </div>
          </Card>
        </div>
      )}

      {tab === "history" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader icon={<History className="size-5" />} title="Ürün geçmişi" subtitle={`Son görülme ${relTime(p.lastSeenAt)}`} />
            <ul className="px-5 pb-5">
              {data.events.length ? (
                data.events.map((e) => (
                  <li key={e.id} className="border-l-2 border-line py-2 pl-4">
                    <div className="text-sm font-medium text-ink-1">{EVENT_LABEL[e.type] ?? e.type}</div>
                    <div className="text-xs text-ink-3">{dateTime(e.occurredAt)}</div>
                    {Object.entries(e.changes).map(([k, v]) => (
                      <div key={k} className="mt-0.5 text-xs text-ink-2">
                        {k}: {String(v.from ?? "—")} → {String(v.to ?? "—")}
                      </div>
                    ))}
                  </li>
                ))
              ) : (
                <li className="text-sm text-ink-3">İlk aktarımdan bu yana değişiklik yok.</li>
              )}
            </ul>
          </Card>
          <Card>
            <CardHeader title="Varyantlar" subtitle={`${data.variants.length} varyant`} />
            {data.variants.length ? (
              <Table>
                <thead>
                  <tr>
                    <Th>Varyant</Th>
                    <Th>SKU</Th>
                    <Th align="right">Fiyat</Th>
                    <Th align="right">Stok</Th>
                  </tr>
                </thead>
                <tbody>
                  {data.variants.map((v) => (
                    <tr key={v.id}>
                      <Td>{v.name}</Td>
                      <Td>{v.sku}</Td>
                      <Td align="right">{money(v.salePrice)}</Td>
                      <Td align="right">{num(v.stockAmount)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            ) : (
              <p className="px-5 pb-5 text-sm text-ink-3">Bu ürünün varyantı yok.</p>
            )}
          </Card>
        </div>
      )}
      {manual && store && <ManualMatch storeId={store.id} product={{ productId: p.id, name: p.name }} onClose={() => (setManual(false), void mutate())} />}
    </div>
  );
}

export default function ProductDetail() {
  return (
    <Suspense>
      <Inner />
    </Suspense>
  );
}
