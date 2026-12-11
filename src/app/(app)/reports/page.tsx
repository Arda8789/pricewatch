"use client";
import { Download, FileBarChart2, FileSpreadsheet, FileText, Loader2, Plus, Sparkles, Trash2 } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useSession } from "@/components/app/session";
import { Badge, Button, Card, CardHeader, cn, Drawer, EmptyState, Field, Input, Modal, PageHeader, Skeleton, Table, Td, Th, useToast } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { dateOnly, relTime } from "@/lib/format";

type Report = { id: string; type: string; title: string; status: string; periodStart: string; periodEnd: string; createdAt: string; error: string | null };
type Section = { kind: "text"; title: string; text: string } | { kind: "kv"; title: string; items: { label: string; value: string }[] } | { kind: "table"; title: string; columns: string[]; rows: (string | number | null)[][] };
const DESC: Record<string, string> = {
  daily_moves: "Son 24 saatteki rakip hareketleri, puan ve öncelikli konular",
  weekly_competition: "Haftalık rekabet durumu, fiyat konumu ve hareketler",
  monthly_store: "Aylık mağaza analizi, puan geçmişi ve içerik durumu",
  competitor_comparison: "Rakiplerin hareketleri, kampanyaları ve fiyat karşılaştırması",
  category_comparison: "Kategori bazında fiyat rekabeti",
  product_prices: "Bütün eşleşen ürünlerde fiyat konumu",
  price_history: "Dönem içindeki bütün fiyat kayıtları",
  product_opportunities: "Eksik ürünler ve ürün fırsatları",
  seo: "İçerik puanları, sorunlar ve rakip karşılaştırması",
  campaigns: "Rakip kampanyaları ve süreleri",
  ai_strategy: "AI'ın verilerinize dayalı strateji raporu",
};

function Viewer({ storeId, id, onClose }: { storeId: string; id: string; onClose: () => void }) {
  const { data } = useApi<{ title: string; status: string; payload: { sections: Section[]; dataNote: string; generatedAt: string } | null }>(`/stores/${storeId}/reports/${id}`);
  return (
    <Drawer open onClose={onClose} title={data?.title ?? "Rapor"} width="max-w-4xl">
      {!data?.payload ? (
        <Skeleton className="h-64" />
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap gap-2">
            <a href={`/api/stores/${storeId}/reports/${id}/download?format=pdf`}>
              <Button size="sm" icon={<FileText className="size-4" />}>PDF indir</Button>
            </a>
            <a href={`/api/stores/${storeId}/reports/${id}/download?format=xlsx`}>
              <Button size="sm" icon={<FileSpreadsheet className="size-4" />}>Excel indir</Button>
            </a>
          </div>
          <p className="text-xs text-ink-3">{data.payload.dataNote}</p>
          {data.payload.sections.map((s, i) => (
            <section key={i}>
              <h3 className="mb-2 text-sm font-semibold text-accent-text">{s.title}</h3>
              {s.kind === "text" && <p className="text-sm whitespace-pre-line text-ink-1">{s.text}</p>}
              {s.kind === "kv" && (
                <dl className="divide-y divide-line rounded-[var(--radius-inner)] border border-line">
                  {s.items.map((it) => (
                    <div key={it.label} className="grid grid-cols-[180px_1fr] gap-3 px-3 py-2 text-sm">
                      <dt className="text-ink-3">{it.label}</dt>
                      <dd className="text-ink-1">{it.value}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {s.kind === "table" &&
                (s.rows.length ? (
                  <div className="max-h-96 overflow-auto rounded-[var(--radius-inner)] border border-line">
                    <Table>
                      <thead>
                        <tr>{s.columns.map((c) => <Th key={c}>{c}</Th>)}</tr>
                      </thead>
                      <tbody>
                        {s.rows.slice(0, 200).map((r, ri) => (
                          <tr key={ri}>{r.map((v, ci) => <Td key={ci} className="max-w-72 truncate text-[13px]">{v === null ? "—" : String(v)}</Td>)}</tr>
                        ))}
                      </tbody>
                    </Table>
                  </div>
                ) : (
                  <p className="text-sm text-ink-3">Bu dönemde kayıt yok.</p>
                ))}
            </section>
          ))}
        </div>
      )}
    </Drawer>
  );
}

function Inner() {
  const { store, me } = useSession();
  const toast = useToast();
  const sp = useSearchParams();
  const router = useRouter();
  const { data, loading, mutate } = useApi<{ items: Report[]; types: Record<string, { title: string }> }>(store ? `/stores/${store.id}/reports` : null, { refreshMs: 8000 });
  const [open, setOpen] = useState<string | null>(null);
  const [custom, setCustom] = useState({ from: "", to: "" });
  const [busy, setBusy] = useState<string | null>(null);
  const viewing = sp.get("id");
  if (!store) return null;
  const create = async (type: string, range?: { from: string; to: string }) => {
    setBusy(type);
    try {
      await api(`/stores/${store.id}/reports`, { method: "POST", body: { type, ...(range?.from ? { from: range.from, to: `${range.to}T23:59:59` } : {}) } });
      toast({ tone: "info", title: "Rapor hazırlanıyor", body: "Hazır olduğunda bildirim alacaksınız." });
      setOpen(null);
      void mutate();
    } catch (e) {
      toast({ tone: "danger", title: "Oluşturulamadı", body: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };
  return (
    <div>
      <PageHeader eyebrow="Yönetim" title="Raporlar" description="Gerçek verilerden üretilen raporlar; PDF ve Excel olarak indirilebilir." />
      <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {Object.entries(data?.types ?? {}).map(([k, v]) => (
          <Card key={k} interactive className="flex flex-col p-4">
            <div className="flex items-start justify-between gap-2">
              <span className={cn("grid size-9 place-items-center rounded-[var(--radius-control)]", k === "ai_strategy" ? "bg-accent-soft text-accent-text" : "bg-surface-3 text-ink-2")}>{k === "ai_strategy" ? <Sparkles className="size-4" /> : <FileBarChart2 className="size-4" />}</span>
              {k === "ai_strategy" && !me?.features?.ai && <Badge tone="warning">AI yok: kural tabanlı</Badge>}
            </div>
            <div className="mt-3 text-sm font-semibold text-ink-1">{v.title}</div>
            <p className="mt-1 flex-1 text-xs text-ink-3">{DESC[k]}</p>
            <div className="mt-3 flex gap-2">
              <Button size="sm" variant="soft" loading={busy === k} icon={<Plus className="size-3.5" />} onClick={() => create(k)}>
                Oluştur
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setOpen(k)}>
                Tarih seç
              </Button>
            </div>
          </Card>
        ))}
      </div>
      <Card>
        <CardHeader title="Oluşturulan raporlar" />
        {loading ? (
          <div className="space-y-2 p-4">{[0, 1].map((i) => <Skeleton key={i} className="h-12" />)}</div>
        ) : !data?.items.length ? (
          <EmptyState icon={<FileBarChart2 className="size-6" />} title="Henüz rapor yok" description="Yukarıdan bir rapor türü seçin." />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Rapor</Th>
                <Th>Dönem</Th>
                <Th>Durum</Th>
                <Th>Oluşturulma</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {data.items.map((r) => (
                <tr key={r.id} className="hover:bg-surface-hover">
                  <Td>
                    <button className="text-left font-medium hover:text-accent-text" disabled={r.status !== "ready"} onClick={() => router.replace(`/reports?id=${r.id}`)}>
                      {r.title}
                    </button>
                  </Td>
                  <Td className="text-[13px] text-ink-2">
                    {dateOnly(r.periodStart)} – {dateOnly(r.periodEnd)}
                  </Td>
                  <Td>{r.status === "ready" ? <Badge tone="success">Hazır</Badge> : r.status === "failed" ? <Badge tone="danger">{r.error ? "Hata" : "Başarısız"}</Badge> : <Badge tone="accent" icon={<Loader2 className="size-3 animate-spin" />}>Hazırlanıyor</Badge>}</Td>
                  <Td className="text-xs text-ink-3">{relTime(r.createdAt)}</Td>
                  <Td>
                    <div className="flex justify-end gap-1">
                      {r.status === "ready" && (
                        <>
                          <a href={`/api/stores/${store.id}/reports/${r.id}/download?format=pdf`} aria-label="PDF indir">
                            <Button size="sm" variant="ghost" icon={<Download className="size-3.5" />}>PDF</Button>
                          </a>
                          <a href={`/api/stores/${store.id}/reports/${r.id}/download?format=xlsx`} aria-label="Excel indir">
                            <Button size="sm" variant="ghost" icon={<FileSpreadsheet className="size-3.5" />}>Excel</Button>
                          </a>
                        </>
                      )}
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label="Sil"
                        onClick={async () => {
                          await api(`/stores/${store.id}/reports/${r.id}`, { method: "DELETE" });
                          void mutate();
                        }}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      <Modal
        open={Boolean(open)}
        onClose={() => setOpen(null)}
        title={open ? data?.types[open]?.title ?? "" : ""}
        description="Özel tarih aralığı"
        footer={
          <Button variant="primary" disabled={!custom.from || !custom.to} loading={busy === open} onClick={() => create(open!, custom)}>
            Oluştur
          </Button>
        }
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label="Başlangıç">
            <Input type="date" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
          </Field>
          <Field label="Bitiş">
            <Input type="date" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
          </Field>
        </div>
      </Modal>
      {viewing && <Viewer storeId={store.id} id={viewing} onClose={() => router.replace("/reports")} />}
    </div>
  );
}

export default function ReportsPage() {
  return (
    <Suspense>
      <Inner />
    </Suspense>
  );
}
