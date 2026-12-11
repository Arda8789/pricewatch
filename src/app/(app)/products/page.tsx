"use client";
import { Check, ExternalLink, FileText, GitCompareArrows, MessageSquareText, PackagePlus, PackageSearch, RefreshCw, Search, ThumbsDown, ThumbsUp } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { ConfidenceBadge, PositionBadge } from "@/components/app/bits";
import { useSession } from "@/components/app/session";
import { ManualMatch } from "@/components/app/manual-match";
import { Badge, Button, Card, CardHeader, cn, EmptyState, ErrorState, Input, Modal, Notice, PageHeader, Pagination, Select, Skeleton, Table, Tabs, Td, Th, useToast } from "@/components/ui";
import { api, invalidate, useApi } from "@/lib/api";
import { money, num, relTime } from "@/lib/format";

type Tab = "mine" | "matches" | "content" | "reviews" | "missing";

type ProductRow = { id: string; name: string; sku: string | null; brand: string | null; category: string | null; salePrice: number | null; price: number | null; cost: number | null; stockAmount: number | null; inStock: boolean | null; status: string; image: string | null; variantCount: number; position: string; minPrice: number | null; diffPct: number | null; competitorCount: number };

function Thumb({ src, alt }: { src: string | null; alt: string }) {
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" className="size-10 shrink-0 rounded-[var(--radius-sm)] bg-surface-3 object-cover ring-1 ring-line" />
  ) : (
    <span className="grid size-10 shrink-0 place-items-center rounded-[var(--radius-sm)] bg-surface-3 text-ink-3 ring-1 ring-line">
      <PackageSearch className="size-4" />
    </span>
  );
}

function MyProducts({ storeId }: { storeId: string }) {
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [brand, setBrand] = useState("");
  const [category, setCategory] = useState("");
  const [stock, setStock] = useState("");
  const [status, setStatus] = useState("active,passive");
  const [sort, setSort] = useState("name");
  const [page, setPage] = useState(1);
  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(q);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);
  const filters = useApi<{ categories: { externalId: number; path: string | null; name: string }[]; brands: { externalId: number; name: string }[] }>(`/stores/${storeId}/filters`);
  const qs = new URLSearchParams({ page: String(page), pageSize: "25", status, sort, ...(query ? { q: query } : {}), ...(brand ? { brand } : {}), ...(category ? { category } : {}), ...(stock ? { stock } : {}) });
  const { data, error, loading, mutate } = useApi<{ total: number; page: number; pageSize: number; items: ProductRow[] }>(`/stores/${storeId}/products?${qs}`);
  return (
    <Card>
      <div className="grid gap-2 p-4 md:grid-cols-[1fr_repeat(5,auto)]">
        <Input icon={<Search className="size-4" />} placeholder="Ürün adı, stok kodu ya da barkod" value={q} onChange={(e) => setQ(e.target.value)} />
        <Select value={category} onChange={(e) => (setCategory(e.target.value), setPage(1))} className="md:w-48">
          <option value="">Bütün kategoriler</option>
          {filters.data?.categories.map((c) => (
            <option key={c.externalId} value={c.externalId}>
              {c.path || c.name}
            </option>
          ))}
        </Select>
        <Select value={brand} onChange={(e) => (setBrand(e.target.value), setPage(1))} className="md:w-40">
          <option value="">Bütün markalar</option>
          {filters.data?.brands.map((b) => (
            <option key={b.externalId}>{b.name}</option>
          ))}
        </Select>
        <Select value={stock} onChange={(e) => (setStock(e.target.value), setPage(1))} className="md:w-32">
          <option value="">Stok: tümü</option>
          <option value="in">Stokta</option>
          <option value="out">Tükendi</option>
        </Select>
        <Select value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} className="md:w-32">
          <option value="active,passive">Aktif + pasif</option>
          <option value="active">Aktif</option>
          <option value="passive">Pasif</option>
          <option value="deleted">Silinen</option>
        </Select>
        <Select value={sort} onChange={(e) => setSort(e.target.value)} className="md:w-40">
          <option value="name">Ada göre</option>
          <option value="price_desc">Fiyat (yüksek)</option>
          <option value="price_asc">Fiyat (düşük)</option>
          <option value="stock">Stok (az)</option>
          <option value="updated">Son güncellenen</option>
        </Select>
      </div>
      {error && !data ? (
        <ErrorState error={error} onRetry={mutate} />
      ) : loading || !data ? (
        <div className="space-y-2 p-4">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-12" />)}</div>
      ) : !data.items.length ? (
        <EmptyState icon={<PackageSearch className="size-6" />} title="Ürün bulunamadı" description="Filtreleri değiştirin ya da mağaza senkronizasyonunu çalıştırın." />
      ) : (
        <>
          <Table>
            <thead>
              <tr>
                <Th>Ürün</Th>
                <Th align="right">Satış fiyatı</Th>
                <Th align="right">En düşük rakip</Th>
                <Th>Konum</Th>
                <Th align="right">Stok</Th>
                <Th>Durum</Th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((p) => (
                <tr key={p.id} className="cursor-pointer transition-colors hover:bg-surface-hover">
                  <Td className="max-w-lg">
                    <Link href={`/products/${p.id}`} className="flex items-center gap-3">
                      <Thumb src={p.image} alt={p.name} />
                      <div className="min-w-0">
                        <div className="truncate font-medium text-ink-1">{p.name}</div>
                        <div className="truncate text-xs text-ink-3">
                          {[p.sku, p.brand, p.category?.split(" > ").pop()].filter(Boolean).join(" · ")}
                          {p.variantCount > 0 && ` · ${p.variantCount} varyant`}
                        </div>
                      </div>
                    </Link>
                  </Td>
                  <Td align="right">
                    <div className="font-medium">{money(p.salePrice)}</div>
                    {p.price !== null && p.salePrice !== null && p.price > p.salePrice && <div className="text-xs text-ink-3 line-through">{money(p.price)}</div>}
                  </Td>
                  <Td align="right">{p.minPrice !== null ? <span>{money(p.minPrice)}</span> : <span className="text-ink-3">—</span>}</Td>
                  <Td>
                    <PositionBadge position={p.position} diffPct={p.diffPct} />
                  </Td>
                  <Td align="right">{p.inStock === false ? <span className="text-danger">0</span> : num(p.stockAmount)}</Td>
                  <Td>{p.status === "active" ? <Badge tone="success">Aktif</Badge> : p.status === "deleted" ? <Badge tone="danger">Silindi</Badge> : <Badge>Pasif</Badge>}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onChange={setPage} />
        </>
      )}
    </Card>
  );
}

type MatchItem = { id: string; confidence: number; method: string; reasons: string[]; status: string; band: string; product: { id: string; name: string; sku: string | null; salePrice: number | null; image: string | null; brand: string | null }; competitorProduct: { id: string; title: string | null; price: number | null; url: string; imageUrl: string | null }; competitor: string };

function Matches({ storeId }: { storeId: string }) {
  const toast = useToast();
  const [status, setStatus] = useState("suggested");
  const [band, setBand] = useState("");
  const [manual, setManual] = useState<{ productId: string; name: string } | null>(null);
  const { data, loading, mutate } = useApi<{ items: MatchItem[]; counts: Record<string, number> }>(`/stores/${storeId}/matches?status=${status}${band ? `&band=${band}` : ""}`);
  const decide = async (id: string, decision: "confirmed" | "rejected") => {
    try {
      await api(`/stores/${storeId}/matches/${id}/decision`, { method: "POST", body: { decision } });
      void mutate();
      invalidate(`/stores/${storeId}/prices`);
    } catch (e) {
      toast({ tone: "danger", title: "Kaydedilemedi", body: (e as Error).message });
    }
  };
  const bulk = async (decision: "confirmed") => {
    const ids = (data?.items ?? []).filter((m) => m.confidence >= 95).map((m) => m.id);
    if (!ids.length) return;
    await api(`/stores/${storeId}/matches/bulk`, { method: "POST", body: { ids, decision } });
    toast({ tone: "success", title: `${ids.length} eşleşme onaylandı` });
    void mutate();
  };
  return (
    <div className="space-y-4">
      <Notice tone="info" title="Eşleşmeler otomatik olarak kesin kabul edilmez">
        Güven puanı: %95–100 çok yüksek, %80–94 yüksek, %60–79 kontrol önerilir, %60 altı belirsiz. Fiyat analizlerinde onaylı ya da %80 ve üzeri eşleşmeler kullanılır; onaylamadıklarınız “doğrulanmamış” olarak işaretlenir.
      </Notice>
      <Card>
        <div className="flex flex-col gap-3 p-4 md:flex-row md:items-center md:justify-between">
          <Tabs
            value={status}
            onChange={setStatus}
            items={[
              { value: "suggested", label: "Onay bekleyen", count: data?.counts.suggested ?? 0 },
              { value: "confirmed", label: "Onaylı", count: data?.counts.confirmed ?? 0 },
              { value: "rejected", label: "Reddedilen", count: data?.counts.rejected ?? 0 },
            ]}
          />
          <div className="flex gap-2">
            <Select value={band} onChange={(e) => setBand(e.target.value)} className="w-52">
              <option value="">Bütün güven seviyeleri</option>
              <option value="very_high">Çok yüksek (%95+)</option>
              <option value="high">Yüksek (%80–94)</option>
              <option value="review">Kontrol önerilir (%60–79)</option>
              <option value="uncertain">Belirsiz (&lt;%60)</option>
            </Select>
            {status === "suggested" && (
              <Button onClick={() => bulk("confirmed")} icon={<Check className="size-4" />}>
                %95+ olanları onayla
              </Button>
            )}
            <Button
              variant="ghost"
              icon={<RefreshCw className="size-4" />}
              onClick={async () => {
                await api(`/stores/${storeId}/matching/run`, { method: "POST" });
                toast({ tone: "info", title: "Eşleştirme yeniden çalıştırılıyor" });
                setTimeout(mutate, 4000);
              }}
            >
              Yeniden eşleştir
            </Button>
          </div>
        </div>
        {loading ? (
          <div className="space-y-2 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-24" />)}</div>
        ) : !data?.items.length ? (
          <EmptyState icon={<GitCompareArrows className="size-6" />} title="Bu listede eşleşme yok" description="Rakip ürünleri okundukça eşleştirme motoru ürünlerinizle eşleşme önerileri üretir." />
        ) : (
          <ul className="divide-y divide-line">
            {data.items.map((m) => (
              <li key={m.id} className="grid gap-4 p-4 md:grid-cols-[1fr_auto_1fr_auto] md:items-center">
                <Link href={`/products/${m.product.id}`} className="flex min-w-0 items-center gap-3">
                  <Thumb src={m.product.image} alt={m.product.name} />
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium tracking-wide text-ink-3 uppercase">Sizin ürününüz</div>
                    <div className="truncate text-sm font-medium text-ink-1">{m.product.name}</div>
                    <div className="text-xs text-ink-3">
                      {m.product.sku} · {money(m.product.salePrice)}
                    </div>
                  </div>
                </Link>
                <div className="flex flex-col items-center gap-1">
                  <ConfidenceBadge value={m.confidence} />
                  <span className="text-[11px] text-ink-3">{{ barcode: "Barkod", sku: "Stok kodu", title: "Başlık", ai: "AI doğrulama", manual: "Elle" }[m.method] ?? m.method}</span>
                </div>
                <div className="flex min-w-0 items-center gap-3">
                  <Thumb src={m.competitorProduct.imageUrl} alt={m.competitorProduct.title ?? ""} />
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium tracking-wide text-ink-3 uppercase">{m.competitor}</div>
                    <a href={m.competitorProduct.url} target="_blank" rel="noopener noreferrer" className="block truncate text-sm font-medium text-ink-1 hover:text-accent-text">
                      {m.competitorProduct.title}
                    </a>
                    <div className="text-xs text-ink-3">{money(m.competitorProduct.price)}</div>
                  </div>
                </div>
                <div className="flex gap-1.5 md:justify-end">
                  {m.status !== "confirmed" && (
                    <Button size="sm" variant="soft" icon={<ThumbsUp className="size-3.5" />} onClick={() => decide(m.id, "confirmed")}>
                      Onayla
                    </Button>
                  )}
                  {m.status !== "rejected" && (
                    <Button size="sm" variant="ghost" icon={<ThumbsDown className="size-3.5" />} onClick={() => decide(m.id, "rejected")}>
                      Reddet
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => setManual({ productId: m.product.id, name: m.product.name })}>
                    Elle eşleştir
                  </Button>
                </div>
                <div className="text-xs text-ink-3 md:col-span-4">{m.reasons.slice(0, 4).join(" · ")}</div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {manual && <ManualMatch storeId={storeId} product={manual} onClose={() => (setManual(null), void mutate())} />}
    </div>
  );
}

function ContentTab({ storeId }: { storeId: string }) {
  const { data, loading } = useApi<{ overview: { productCount: number; avgScore: number | null; issueCounts: Record<string, number>; worst: { id: string; name: string; score: number; issues: { key: string; severity: string; message: string }[] }[] }; comparison: { compared: number; behindCount: number; items: { productId: string; name: string; ownWords: number | null; compWords: number | null; ownImages: number; compImages: number | null }[] } }>(`/stores/${storeId}/content`);
  const LABELS: Record<string, string> = { no_meta: "Meta açıklama yok", thin_desc: "Açıklama çok kısa", short_desc: "Açıklama kısa", no_images: "Görsel yok", few_images: "Az görsel", no_page_title: "SEO başlığı yok", short_title: "Başlık kısa", long_title: "Başlık uzun", meta_length: "Meta uzunluğu", no_alt: "Alt metin yok", brand_missing: "Başlıkta marka yok", desc_unknown: "Açıklama okunmadı" };
  if (loading || !data) return <Skeleton className="h-96 rounded-[var(--radius-card)]" />;
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="p-5">
        <div className="text-[13px] text-ink-3">Ortalama içerik puanı</div>
        <div className="mt-1 font-display text-4xl font-semibold text-ink-1">{data.overview.avgScore ?? "—"}</div>
        <div className="mt-1 text-xs text-ink-3">{data.overview.productCount} aktif ürün</div>
        <div className="mt-5 space-y-2">
          {Object.entries(data.overview.issueCounts)
            .sort((a, b) => b[1] - a[1])
            .map(([k, n]) => (
              <div key={k} className="flex items-center justify-between text-sm">
                <span className="text-ink-2">{LABELS[k] ?? k}</span>
                <Badge tone={["no_meta", "thin_desc", "no_images"].includes(k) ? "danger" : "warning"}>{n}</Badge>
              </div>
            ))}
        </div>
        {data.comparison.compared > 0 && (
          <div className="mt-5 rounded-[var(--radius-inner)] bg-surface-2 p-3 text-[13px] text-ink-2">
            Eşleşen {data.comparison.compared} ürünün <b className="text-ink-1">{data.comparison.behindCount}</b> tanesinde rakibin içeriği (açıklama ya da görsel) sizinkinden zengin.
          </div>
        )}
      </Card>
      <Card className="lg:col-span-2">
        <CardHeader icon={<FileText className="size-5" />} title="Geliştirilmesi gereken ürünler" subtitle="En düşük içerik puanından başlayarak. Üründe AI ile özgün başlık ve açıklama taslağı oluşturabilirsiniz." />
        <ul className="divide-y divide-line">
          {data.overview.worst.slice(0, 25).map((w) => (
            <li key={w.id}>
              <Link href={`/products/${w.id}?tab=content`} className="flex items-start gap-4 px-5 py-3 transition-colors hover:bg-surface-hover">
                <span className={cn("grid size-10 shrink-0 place-items-center rounded-[var(--radius-control)] text-sm font-semibold tabular-nums", w.score >= 80 ? "bg-success-soft text-success" : w.score >= 55 ? "bg-warning-soft text-warning" : "bg-danger-soft text-danger")}>{w.score}</span>
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium text-ink-1">{w.name}</div>
                  <div className="line-clamp-1 text-xs text-ink-3">{w.issues.map((i) => i.message).join(" · ")}</div>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function ReviewsTab({ storeId }: { storeId: string }) {
  const { me } = useSession();
  const toast = useToast();
  const [source, setSource] = useState("own");
  const [sentiment, setSentiment] = useState("");
  const { data, loading, mutate } = useApi<{ summary: { own: Agg; competitor: Agg; competitorAggregateRating: number | null; competitorRatingCount: number }; topics: Record<string, string>; items: { id: string; rating: number | null; title: string | null; content: string | null; sentiment: string | null; topics: string[]; product: string | null; reviewedAt: string | null; analysisSource: string | null }[] }>(`/stores/${storeId}/reviews?source=${source}${sentiment ? `&sentiment=${sentiment}` : ""}`);
  type Agg = { count: number; avgRating: number | null; positive: number; negative: number; neutral: number; topComplaints: { key: string; label: string; count: number }[] };
  if (loading || !data) return <Skeleton className="h-96 rounded-[var(--radius-card)]" />;
  const s = data.summary;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-3">
        {[
          { title: "Mağazanızın yorumları", a: s.own, extra: s.own.avgRating !== null ? `${s.own.avgRating}/5 ortalama` : "Puan yok" },
          { title: "Rakip yorumları (okunan)", a: s.competitor, extra: s.competitorAggregateRating ? `Rakip ürün puanı ortalaması ${s.competitorAggregateRating}/5 (${s.competitorRatingCount} değerlendirme)` : "Rakip puanı yok" },
        ].map((x) => (
          <Card key={x.title} className="p-5">
            <div className="text-[13px] text-ink-3">{x.title}</div>
            <div className="mt-1 font-display text-3xl font-semibold text-ink-1">{x.a.count}</div>
            <div className="mt-1 text-xs text-ink-3">{x.extra}</div>
            <div className="mt-4 flex gap-2">
              <Badge tone="success">{x.a.positive} olumlu</Badge>
              <Badge>{x.a.neutral} nötr</Badge>
              <Badge tone="danger">{x.a.negative} olumsuz</Badge>
            </div>
          </Card>
        ))}
        <Card className="p-5">
          <div className="text-[13px] text-ink-3">En sık şikâyetler (sizin)</div>
          <ul className="mt-3 space-y-2">
            {s.own.topComplaints.length ? (
              s.own.topComplaints.map((t) => (
                <li key={t.key} className="flex justify-between text-sm">
                  <span className="text-ink-2">{t.label}</span>
                  <b className="text-ink-1">{t.count}</b>
                </li>
              ))
            ) : (
              <li className="text-sm text-ink-3">Olumsuz yorum konusu yok</li>
            )}
          </ul>
          {me?.features?.ai && (
            <Button
              size="sm"
              variant="soft"
              className="mt-4"
              onClick={async () => {
                await api(`/stores/${storeId}/reviews/analyze`, { method: "POST" });
                toast({ tone: "info", title: "AI yorum analizi başladı" });
                setTimeout(mutate, 8000);
              }}
            >
              AI ile yeniden sınıflandır
            </Button>
          )}
        </Card>
      </div>
      <Card>
        <div className="flex flex-wrap gap-2 p-4">
          <Tabs value={source} onChange={setSource} items={[{ value: "own", label: "Mağazanız" }, { value: "competitor", label: "Rakipler" }]} />
          <Select value={sentiment} onChange={(e) => setSentiment(e.target.value)} className="w-40">
            <option value="">Bütün yorumlar</option>
            <option value="negative">Olumsuz</option>
            <option value="neutral">Nötr</option>
            <option value="positive">Olumlu</option>
          </Select>
        </div>
        {data.items.length ? (
          <ul className="divide-y divide-line">
            {data.items.map((r) => (
              <li key={r.id} className="px-5 py-4">
                <div className="flex flex-wrap items-center gap-2">
                  {r.rating !== null && <span className="text-sm font-semibold text-ink-1">{"★".repeat(Math.round(r.rating))}<span className="text-ink-3">{"★".repeat(5 - Math.round(r.rating))}</span></span>}
                  <Badge tone={r.sentiment === "negative" ? "danger" : r.sentiment === "positive" ? "success" : "neutral"}>{{ negative: "Olumsuz", positive: "Olumlu", neutral: "Nötr" }[r.sentiment ?? "neutral"]}</Badge>
                  {r.topics.map((t) => (
                    <Badge key={t} tone="accent">{data.topics[t] ?? t}</Badge>
                  ))}
                  <span className="ml-auto text-xs text-ink-3">{r.analysisSource === "ai" ? "AI analizi" : "Kural analizi"} · {relTime(r.reviewedAt)}</span>
                </div>
                {r.title && <div className="mt-2 text-sm font-medium text-ink-1">{r.title}</div>}
                <p className="mt-1 text-sm text-ink-2">{r.content}</p>
                {r.product && <div className="mt-1.5 text-xs text-ink-3">{r.product}</div>}
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState icon={<MessageSquareText className="size-6" />} title="Yorum yok" description={source === "own" ? "Mağaza yorumları için IdeaSoft API kaydında ‘Ürün yorumlarını okuma’ izni gerekir." : "Rakip ürün sayfalarında yapılandırılmış yorum bulunursa burada listelenir."} />
        )}
      </Card>
    </div>
  );
}

function MissingTab({ storeId }: { storeId: string }) {
  const { data, loading } = useApi<{ total: number; highFit: number; items: { id: string; title: string; brand: string | null; price: number | null; url: string; competitor: string; fit: string; reason: string; competitorCount: number; review_count: number | null }[] }>(`/stores/${storeId}/missing-products?limit=200`);
  if (loading || !data) return <Skeleton className="h-96 rounded-[var(--radius-card)]" />;
  return (
    <Card>
      <CardHeader icon={<PackagePlus className="size-5" />} title="Rakiplerde olup sizde olmayan ürünler" subtitle={`${data.total} ürün bulundu; ${data.highFit} tanesi mağazanızdaki markalarla yüksek uyumlu.`} />
      {data.items.length ? (
        <Table>
          <thead>
            <tr>
              <Th>Ürün</Th>
              <Th>Rakip</Th>
              <Th align="right">Fiyat</Th>
              <Th>Uyum</Th>
              <Th>Neden</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {data.items.map((i) => (
              <tr key={i.id} className="hover:bg-surface-hover">
                <Td className="max-w-md">
                  <div className="truncate font-medium">{i.title}</div>
                  <div className="text-xs text-ink-3">{i.brand ?? "Marka bilinmiyor"}{i.competitorCount > 1 ? ` · ${i.competitorCount} rakipte` : ""}</div>
                </Td>
                <Td>{i.competitor}</Td>
                <Td align="right">{money(i.price)}</Td>
                <Td>{i.fit === "high" ? <Badge tone="success">Yüksek</Badge> : <Badge>Düşük</Badge>}</Td>
                <Td className="text-xs text-ink-3">{i.reason}</Td>
                <Td>
                  <a href={i.url} target="_blank" rel="noopener noreferrer" aria-label="Rakip sayfasını aç" className="text-ink-3 hover:text-accent-text">
                    <ExternalLink className="size-4" />
                  </a>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <EmptyState icon={<PackagePlus className="size-6" />} title="Eksik ürün bulunmadı" description="Rakip ürünleri okundukça, mağazanızda eşleşmesi olmayan ürünler burada listelenir." />
      )}
    </Card>
  );
}

function ProductsInner() {
  const { store } = useSession();
  const sp = useSearchParams();
  const router = useRouter();
  const tab = (sp.get("tab") as Tab) || "mine";
  const setTab = (t: Tab) => router.replace(`/products?tab=${t}`, { scroll: false });
  if (!store) return null;
  return (
    <div>
      <PageHeader eyebrow="Rekabet" title="Ürün Analizi" description="Ürünleriniz, rakip eşleşmeleri, içerik kalitesi, müşteri yorumları ve portföy fırsatları." />
      <Tabs
        className="mb-5"
        value={tab}
        onChange={setTab}
        items={[
          { value: "mine", label: "Ürünlerim" },
          { value: "matches", label: "Eşleştirmeler" },
          { value: "content", label: "İçerik & SEO" },
          { value: "reviews", label: "Yorumlar" },
          { value: "missing", label: "Eksik ürünler" },
        ]}
      />
      {tab === "mine" && <MyProducts storeId={store.id} />}
      {tab === "matches" && <Matches storeId={store.id} />}
      {tab === "content" && <ContentTab storeId={store.id} />}
      {tab === "reviews" && <ReviewsTab storeId={store.id} />}
      {tab === "missing" && <MissingTab storeId={store.id} />}
    </div>
  );
}

export default function ProductsPage() {
  return (
    <Suspense>
      <ProductsInner />
    </Suspense>
  );
}
