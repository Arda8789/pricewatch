"use client";
import { AlertTriangle, Check, EyeOff, Lightbulb, ListPlus, RefreshCw, Sparkles } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PriorityBadge } from "@/components/app/bits";
import { useSession } from "@/components/app/session";
import { Badge, Button, Card, cn, EmptyState, PageHeader, Select, Skeleton, Tabs, useToast } from "@/components/ui";
import { api, invalidate, useApi } from "@/lib/api";
import { relTime } from "@/lib/format";

type Insight = { id: string; kind: string; category: string; title: string; description: string; impact: string | null; recommendation: string | null; priority: number; confidence: number; refs: { storeProductId?: string; competitorId?: string }; status: string; source: string; updatedAt: string; createdAt: string };
const CATS: Record<string, string> = { price: "Fiyat", product: "Ürün", stock: "Stok", campaign: "Kampanya", seo: "SEO", content: "İçerik", review: "Müşteri deneyimi", score: "Rekabet puanı" };

export default function OpportunitiesPage() {
  const { store } = useSession();
  const toast = useToast();
  const [kind, setKind] = useState("");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState("open");
  const { data, loading, mutate } = useApi<Insight[]>(store ? `/stores/${store.id}/insights?status=${status}${kind ? `&kind=${kind}` : ""}${category ? `&category=${category}` : ""}` : null, { refreshMs: 60_000 });
  const [busy, setBusy] = useState<string | null>(null);
  if (!store) return null;
  const act = async (i: Insight, action: "task" | "dismiss" | "resolve") => {
    setBusy(i.id + action);
    try {
      if (action === "task") {
        await api(`/stores/${store.id}/insights/${i.id}/task`, { method: "POST" });
        toast({ tone: "success", title: "Göreve dönüştürüldü", body: "Aksiyon Merkezi'nde takip edebilirsiniz." });
        invalidate(`/stores/${store.id}/tasks`);
      } else await api(`/stores/${store.id}/insights/${i.id}`, { method: "PUT", body: { status: action === "dismiss" ? "dismissed" : "resolved" } });
      void mutate();
    } catch (e) {
      toast({ tone: "danger", title: "İşlem başarısız", body: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };
  const opp = (data ?? []).filter((x) => x.kind === "opportunity").length;
  const thr = (data ?? []).filter((x) => x.kind === "threat").length;
  return (
    <div>
      <PageHeader
        eyebrow="Rekabet"
        title="Fırsatlar ve Tehditler"
        description="Bütün analizlerden çıkan fırsat ve tehditler, önem derecesine göre. Önce kritik ve yüksek öncelikli olanlara bakın."
        actions={
          <Button
            icon={<RefreshCw className="size-4" />}
            onClick={async () => {
              await api(`/stores/${store.id}/insights/refresh`, { method: "POST" });
              toast({ tone: "info", title: "Analiz yenileniyor" });
              setTimeout(mutate, 5000);
            }}
          >
            Yeniden analiz et
          </Button>
        }
      />
      <div className="mb-5 flex flex-col gap-3 md:flex-row md:items-center">
        <Tabs value={kind} onChange={setKind} items={[{ value: "", label: "Tümü", count: data?.length }, { value: "opportunity", label: "Fırsatlar", count: kind ? undefined : opp }, { value: "threat", label: "Tehditler", count: kind ? undefined : thr }]} />
        <div className="flex gap-2 md:ml-auto">
          <Select value={category} onChange={(e) => setCategory(e.target.value)} className="w-48">
            <option value="">Bütün alanlar</option>
            {Object.entries(CATS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
          <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-40">
            <option value="open">Açık</option>
            <option value="converted">Göreve dönüşen</option>
            <option value="dismissed">Yok sayılan</option>
            <option value="resolved">Çözülen</option>
          </Select>
        </div>
      </div>
      {loading ? (
        <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-36 rounded-[var(--radius-card)]" />)}</div>
      ) : !data?.length ? (
        <Card>
          <EmptyState icon={<Lightbulb className="size-6" />} title="Bu listede kayıt yok" description="Rakip verileri geldikçe PriceWatch fiyat, stok, kampanya, içerik ve müşteri deneyimi alanlarında fırsat ve tehditleri tespit eder." />
        </Card>
      ) : (
        <div className="space-y-3">
          {data.map((i, idx) => (
            <Card key={i.id} className="animate-fade-up p-5" style={{ animationDelay: `${Math.min(idx, 8) * 35}ms` }}>
              <div className="flex flex-col gap-4 md:flex-row md:items-start">
                <span className={cn("grid size-11 shrink-0 place-items-center rounded-[var(--radius-control)]", i.kind === "threat" ? "bg-danger-soft text-danger" : "bg-success-soft text-success")}>{i.kind === "threat" ? <AlertTriangle className="size-5" /> : <Lightbulb className="size-5" />}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <PriorityBadge value={i.priority} />
                    <Badge>{CATS[i.category] ?? i.category}</Badge>
                    <Badge tone={i.kind === "threat" ? "danger" : "success"}>{i.kind === "threat" ? "Tehdit" : "Fırsat"}</Badge>
                    <span className="text-xs text-ink-3">Güven %{i.confidence} · {relTime(i.updatedAt)}</span>
                  </div>
                  <h3 className="mt-2 text-[15px] font-semibold text-ink-1">{i.title}</h3>
                  <p className="mt-1 text-sm text-ink-2">{i.description}</p>
                  <div className="mt-3 grid gap-2 md:grid-cols-2">
                    {i.impact && (
                      <div className="rounded-[var(--radius-control)] bg-surface-2 px-3 py-2 text-[13px]">
                        <span className="text-xs font-medium text-ink-3">Mağazaya etkisi</span>
                        <div className="text-ink-1">{i.impact}</div>
                      </div>
                    )}
                    {i.recommendation && (
                      <div className="rounded-[var(--radius-control)] bg-accent-soft px-3 py-2 text-[13px]">
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-accent-text">
                          <Sparkles className="size-3" /> Öneri
                        </span>
                        <div className="text-ink-1">{i.recommendation}</div>
                      </div>
                    )}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-3 text-xs">
                    {i.refs.storeProductId && (
                      <Link href={`/products/${i.refs.storeProductId}`} className="font-medium text-accent-text hover:underline">
                        Ürünü incele
                      </Link>
                    )}
                    {i.refs.competitorId && (
                      <Link href={`/competitors/${i.refs.competitorId}`} className="font-medium text-accent-text hover:underline">
                        Rakibi incele
                      </Link>
                    )}
                  </div>
                </div>
                {i.status === "open" && (
                  <div className="flex shrink-0 gap-1.5 md:flex-col">
                    <Button size="sm" variant="primary" icon={<ListPlus className="size-4" />} loading={busy === i.id + "task"} onClick={() => act(i, "task")}>
                      Göreve dönüştür
                    </Button>
                    <Button size="sm" variant="ghost" icon={<Check className="size-4" />} onClick={() => act(i, "resolve")}>
                      Çözüldü
                    </Button>
                    <Button size="sm" variant="ghost" icon={<EyeOff className="size-4" />} onClick={() => act(i, "dismiss")}>
                      Yok say
                    </Button>
                  </div>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
