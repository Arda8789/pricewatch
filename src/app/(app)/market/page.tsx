"use client";
import { CalendarClock, LineChart, Megaphone, Search } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { EVENT_META, EventIcon, PositionBadge } from "@/components/app/bits";
import { useSession } from "@/components/app/session";
import { PositionBar } from "@/components/charts";
import { Badge, Button, Card, cn, EmptyState, Input, PageHeader, Pagination, Select, Skeleton, Table, Tabs, Td, Th } from "@/components/ui";
import { useApi } from "@/lib/api";
import { money, num, pct, relTime } from "@/lib/format";

type Position = { offers?: unknown[]; productId: string; name: string; sku: string | null; imageUrl: string | null; ownPrice: number | null; minPrice: number | null; medianPrice: number | null; maxPrice: number | null; diffPct: number | null; position: string; competitorCount: number; cheapestCompetitor: string | null; marginPct: number | null; allConfirmed: boolean; lastUpdate: string | null };
type Summary = { compared: number; cheapest: number; competitive: number; expensive: number; avgGapPct: number | null; medianGapPct: number | null; competitivenessPct: number | null };

function Prices({ storeId }: { storeId: string }) {
  const [position, setPosition] = useState("");
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  useEffect(() => {
    const t = setTimeout(() => (setQuery(q), setPage(1)), 300);
    return () => clearTimeout(t);
  }, [q]);
  const qs = new URLSearchParams({ page: String(page), pageSize: "25", ...(position ? { position } : {}), ...(query ? { q: query } : {}) });
  const { data, loading } = useApi<{ items: Position[]; total: number; summary: Summary }>(`/stores/${storeId}/prices?${qs}`);
  const s = data?.summary;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-4">
        <Card className="p-5 lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <div className="text-[13px] font-medium text-ink-2">Fiyat konumu dağılımı</div>
              <div className="text-xs text-ink-3">{s?.compared ?? 0} karşılaştırılabilir ürün</div>
            </div>
            {s?.competitivenessPct !== null && s?.competitivenessPct !== undefined && <Badge tone="accent">Rekabet endeksi %{s.competitivenessPct}</Badge>}
          </div>
          {s ? <PositionBar cheapest={s.cheapest} competitive={s.competitive} expensive={s.expensive} /> : <Skeleton className="h-16" />}
        </Card>
        <Card className="p-5">
          <div className="text-[13px] text-ink-3">Ortalama fark (en düşük rakibe göre)</div>
          <div className={cn("mt-1 font-display text-3xl font-semibold tabular-nums", (s?.avgGapPct ?? 0) > 0 ? "text-danger" : "text-success")}>{pct(s?.avgGapPct)}</div>
          <div className="mt-1 text-xs text-ink-3">Medyan {pct(s?.medianGapPct)}</div>
        </Card>
        <Card className="p-5">
          <div className="text-[13px] text-ink-3">Pahalı olduğunuz ürün</div>
          <div className="mt-1 font-display text-3xl font-semibold tabular-nums text-ink-1">{s?.expensive ?? "—"}</div>
          <button className="mt-1 text-xs font-medium text-accent-text hover:underline" onClick={() => setPosition("expensive")}>
            Listele
          </button>
        </Card>
      </div>
      <Card>
        <div className="flex flex-col gap-2 p-4 md:flex-row">
          <Input icon={<Search className="size-4" />} placeholder="Ürün ara" value={q} onChange={(e) => setQ(e.target.value)} className="md:max-w-sm" />
          <Tabs
            value={position}
            onChange={(v) => (setPosition(v), setPage(1))}
            items={[
              { value: "", label: "Tümü" },
              { value: "expensive", label: "Pahalı" },
              { value: "competitive", label: "Rekabetçi" },
              { value: "cheapest", label: "En uygun" },
            ]}
          />
        </div>
        {loading ? (
          <div className="space-y-2 p-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-12" />)}</div>
        ) : !data?.items.length ? (
          <EmptyState icon={<LineChart className="size-6" />} title="Karşılaştırılacak ürün yok" description="Fiyat karşılaştırması için rakip ürünlerinin mağaza ürünlerinizle eşleşmesi gerekir. Ürün Analizi → Eşleştirmeler bölümünden eşleşmeleri onaylayın." action={<Link href="/products?tab=matches"><Button size="sm">Eşleştirmelere git</Button></Link>} />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Ürün</Th>
                  <Th align="right">Fiyatınız</Th>
                  <Th align="right">En düşük</Th>
                  <Th align="right">Medyan</Th>
                  <Th align="right">En yüksek</Th>
                  <Th>Konum</Th>
                  <Th align="right">Marj</Th>
                  <Th>Güncelleme</Th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((i) => (
                  <tr key={i.productId} className="hover:bg-surface-hover">
                    <Td className="max-w-md">
                      <Link href={`/products/${i.productId}`} className="block truncate font-medium hover:text-accent-text">
                        {i.name}
                      </Link>
                      <div className="text-xs text-ink-3">
                        {i.competitorCount ? `${i.competitorCount} rakip · en ucuz ${i.cheapestCompetitor ?? "—"}` : i.offers?.length ? "Eşleşen rakip tekliflerinin hiçbiri stokta değil" : "Rakip yok"}
                        {!i.allConfirmed && " · doğrulanmamış eşleşme"}
                      </div>
                    </Td>
                    <Td align="right" className="font-medium">
                      {money(i.ownPrice)}
                    </Td>
                    <Td align="right">{money(i.minPrice)}</Td>
                    <Td align="right">{money(i.medianPrice)}</Td>
                    <Td align="right">{money(i.maxPrice)}</Td>
                    <Td>
                      <PositionBadge position={i.position} diffPct={i.diffPct} />
                    </Td>
                    <Td align="right">{i.marginPct !== null ? `%${num(i.marginPct, 1)}` : <span className="text-ink-3">—</span>}</Td>
                    <Td className="text-xs whitespace-nowrap text-ink-3">{relTime(i.lastUpdate)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={25} total={data.total} onChange={setPage} />
          </>
        )}
      </Card>
    </div>
  );
}

type Ev = { id: number; type: string; label: string; competitor: { id: string; name: string } | null; product: string | null; url: string | null; oldValue: string | null; newValue: string | null; deltaPct: number | null; occurredAt: string };

function Events({ storeId }: { storeId: string }) {
  const [type, setType] = useState("");
  const [days, setDays] = useState("30");
  const [comp, setComp] = useState("");
  const [page, setPage] = useState(1);
  const comps = useApi<{ id: string; name: string }[]>(`/stores/${storeId}/competitors`);
  const { data, loading } = useApi<Ev[]>(`/stores/${storeId}/events?days=${days}&page=${page}${type ? `&type=${type}` : ""}${comp ? `&competitorId=${comp}` : ""}`);
  return (
    <Card>
      <div className="flex flex-wrap gap-2 p-4">
        <Select value={type} onChange={(e) => (setType(e.target.value), setPage(1))} className="w-52">
          <option value="">Bütün hareketler</option>
          <option value="price_drop,price_increase">Fiyat değişiklikleri</option>
          {Object.entries(EVENT_META).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
        </Select>
        <Select value={comp} onChange={(e) => (setComp(e.target.value), setPage(1))} className="w-52">
          <option value="">Bütün rakipler</option>
          {comps.data?.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <Select value={days} onChange={(e) => (setDays(e.target.value), setPage(1))} className="w-40">
          <option value="1">Son 24 saat</option>
          <option value="7">Son 7 gün</option>
          <option value="30">Son 30 gün</option>
          <option value="90">Son 90 gün</option>
          <option value="365">Son 1 yıl</option>
        </Select>
      </div>
      {loading ? (
        <div className="space-y-2 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div>
      ) : !data?.length ? (
        <EmptyState icon={<CalendarClock className="size-6" />} title="Bu aralıkta hareket yok" />
      ) : (
        <>
          <ul className="px-3 pb-2">
            {data.map((e) => (
              <li key={e.id} className="flex items-center gap-3 rounded-[var(--radius-control)] px-2 py-2.5 hover:bg-surface-hover">
                <EventIcon type={e.type} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm text-ink-1">
                    {e.competitor ? (
                      <Link href={`/competitors/${e.competitor.id}`} className="font-medium hover:text-accent-text">
                        {e.competitor.name}
                      </Link>
                    ) : null}{" "}
                    <span className="text-ink-2">{e.label.toLocaleLowerCase("tr")}</span>
                  </div>
                  <div className="truncate text-xs text-ink-3">{e.url ? <a href={e.url} target="_blank" rel="noopener noreferrer" className="hover:text-accent-text">{e.product}</a> : (e.product ?? "Site geneli")}</div>
                </div>
                <div className="text-right text-sm">
                  {(e.type === "price_drop" || e.type === "price_increase") && e.oldValue && e.newValue ? (
                    <span className="tabular-nums text-ink-2">
                      {money(Number(e.oldValue))} → <b className="text-ink-1">{money(Number(e.newValue))}</b>
                    </span>
                  ) : (
                    <span className="line-clamp-1 max-w-64 text-ink-2">{e.newValue ?? e.oldValue}</span>
                  )}
                  {e.deltaPct !== null && <div className={cn("text-xs tabular-nums", e.deltaPct < 0 ? "text-danger" : "text-success")}>{pct(e.deltaPct)}</div>}
                </div>
                <span className="hidden w-24 text-right text-xs text-ink-3 sm:block">{relTime(e.occurredAt)}</span>
              </li>
            ))}
          </ul>
          <div className="flex justify-end gap-2 px-4 pb-4">
            <Button size="sm" variant="ghost" disabled={page === 1} onClick={() => setPage(page - 1)}>
              Önceki
            </Button>
            <Button size="sm" variant="ghost" disabled={data.length < 50} onClick={() => setPage(page + 1)}>
              Sonraki
            </Button>
          </div>
        </>
      )}
    </Card>
  );
}

type Camp = { id: string; type: string; title: string; detail: string | null; discountPct: number | null; active: boolean; startedAt: string; endedAt: string | null; competitor: { id: string; name: string }; product: string | null };
const CT: Record<string, string> = { discount: "İndirim", coupon: "Kupon", free_shipping: "Ücretsiz kargo", basket_discount: "Sepette indirim", bundle: "Çoklu ürün", homepage: "Ana sayfa", seasonal: "Sezonluk" };

function Campaigns({ storeId }: { storeId: string }) {
  const [active, setActive] = useState("1");
  const { data, loading } = useApi<Camp[]>(`/stores/${storeId}/campaigns?active=${active}`);
  return (
    <div className="space-y-4">
      <Tabs value={active} onChange={setActive} items={[{ value: "1", label: "Aktif" }, { value: "0", label: "Biten" }, { value: "", label: "Tümü" }]} />
      {loading ? (
        <Skeleton className="h-64 rounded-[var(--radius-card)]" />
      ) : !data?.length ? (
        <Card>
          <EmptyState icon={<Megaphone className="size-6" />} title="Kampanya bulunmadı" description="Rakiplerin ana sayfa ve ürün sayfalarındaki indirim, kupon, ücretsiz kargo, sepette indirim ve çoklu ürün kampanyaları burada izlenir." />
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {data.map((c) => (
            <Card key={c.id} className="p-4">
              <div className="flex items-center justify-between gap-2">
                <Badge tone={c.active ? "warning" : "neutral"} icon={<Megaphone className="size-3" />}>
                  {CT[c.type] ?? c.type}
                  {c.discountPct ? ` %${c.discountPct}` : ""}
                </Badge>
                <Link href={`/competitors/${c.competitor.id}`} className="text-xs font-medium text-accent-text hover:underline">
                  {c.competitor.name}
                </Link>
              </div>
              <div className="mt-2.5 text-sm font-medium text-ink-1">{c.title}</div>
              {c.detail && <div className="text-xs text-ink-3">{c.detail}</div>}
              <div className="mt-2 text-xs text-ink-3">{c.product ?? "Site geneli"}</div>
              <div className="mt-2 text-xs text-ink-3">
                Başlangıç {relTime(c.startedAt)}
                {c.endedAt && ` · bitiş ${relTime(c.endedAt)}`}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

function Inner() {
  const { store } = useSession();
  const sp = useSearchParams();
  const router = useRouter();
  const tab = sp.get("tab") || "prices";
  if (!store) return null;
  return (
    <div>
      <PageHeader eyebrow="Rekabet" title="Fiyat ve Piyasa" description="Eşleşen ürünlerde fiyat konumunuz, rakip hareketleri ve kampanyalar. Ürün bazında fiyat geçmişi için ürüne tıklayın." />
      <Tabs
        className="mb-5"
        value={tab}
        onChange={(t) => router.replace(`/market?tab=${t}`, { scroll: false })}
        items={[
          { value: "prices", label: "Fiyat konumu" },
          { value: "events", label: "Rakip hareketleri" },
          { value: "campaigns", label: "Kampanyalar" },
        ]}
      />
      {tab === "prices" && <Prices storeId={store.id} />}
      {tab === "events" && <Events storeId={store.id} />}
      {tab === "campaigns" && <Campaigns storeId={store.id} />}
    </div>
  );
}

export default function MarketPage() {
  return (
    <Suspense>
      <Inner />
    </Suspense>
  );
}
