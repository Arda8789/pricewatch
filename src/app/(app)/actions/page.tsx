"use client";
import { CheckCircle2, CircleDashed, Clock, History, ListChecks, Plus, Sparkles, ThumbsDown, ThumbsUp } from "lucide-react";
import { useState } from "react";
import { PriorityBadge } from "@/components/app/bits";
import { useSession } from "@/components/app/session";
import { Badge, Button, Card, cn, Drawer, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton, Tabs, Textarea, useToast } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { dateTime, relTime } from "@/lib/format";

type Task = { id: string; title: string; description: string | null; category: string; priority: number; expectedImpact: string | null; period: string; status: string; source: string; createdAt: string; completedAt: string | null; updatedAt: string };
const CAT: Record<string, string> = { price: "Fiyat", product: "Ürün", seo: "SEO", campaign: "Kampanya", competitor: "Rakip takibi", content: "İçerik", stock: "Stok", review: "Müşteri deneyimi" };
const SRC: Record<string, string> = { ai: "AI önerisi", insight: "Fırsat/tehdit", user: "Sizin göreviniz", rules: "Sistem önerisi" };
const ST: Record<string, string> = { suggested: "Onay bekliyor", accepted: "Kabul edildi", in_progress: "Sürüyor", done: "Tamamlandı", rejected: "Reddedildi" };

export default function ActionsPage() {
  const { store } = useSession();
  const toast = useToast();
  const [view, setView] = useState("open");
  const [period, setPeriod] = useState("");
  const statusFor: Record<string, string> = { open: "suggested,accepted,in_progress", suggested: "suggested", done: "done", rejected: "rejected" };
  const { data, loading, mutate } = useApi<{ items: Task[]; counts: Record<string, number> }>(store ? `/stores/${store.id}/tasks?status=${statusFor[view]}${period ? `&period=${period}` : ""}` : null);
  const [newOpen, setNewOpen] = useState(false);
  const [form, setForm] = useState({ title: "", description: "", category: "product", priority: 3, period: "weekly", expectedImpact: "" });
  const [historyFor, setHistoryFor] = useState<Task | null>(null);
  const history = useApi<{ id: number; status: string; note: string | null; createdAt: string }[]>(store && historyFor ? `/stores/${store.id}/tasks/${historyFor.id}/history` : null);
  if (!store) return null;
  const c = data?.counts ?? {};
  const set = async (t: Task, status: string) => {
    let note: string | undefined;
    if (status === "rejected") note = prompt("İsterseniz neden reddettiğinizi yazın (AI sonraki önerilerde dikkate alır):") || undefined;
    try {
      await api(`/stores/${store.id}/tasks/${t.id}`, { method: "PUT", body: { status, note } });
      void mutate();
      if (status === "done") toast({ tone: "success", title: "Görev tamamlandı", body: "Geçmişe kaydedildi." });
    } catch (e) {
      toast({ tone: "danger", title: "Güncellenemedi", body: (e as Error).message });
    }
  };
  return (
    <div>
      <PageHeader
        eyebrow="Yönetim"
        title="Aksiyon Merkezi"
        description="AI ve analiz önerileri yapılabilir görevlere dönüşür. Öneriler siz onaylamadan uygulanmaz; her karar mağazanın AI hafızasına kaydedilir."
        actions={
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setNewOpen(true)}>
            Görev ekle
          </Button>
        }
      />
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ["Onay bekleyen", c.suggested ?? 0, <Sparkles key="a" className="size-4" />, "accent"],
          ["Bekleyen / süren", (c.accepted ?? 0) + (c.in_progress ?? 0), <Clock key="b" className="size-4" />, "info"],
          ["Tamamlanan", c.done ?? 0, <CheckCircle2 key="c" className="size-4" />, "success"],
          ["Reddedilen", c.rejected ?? 0, <ThumbsDown key="d" className="size-4" />, "neutral"],
        ].map(([l, n, icon, tone]) => (
          <Card key={l as string} className="flex items-center gap-3 p-4">
            <span className={cn("grid size-9 place-items-center rounded-[var(--radius-control)]", { accent: "bg-accent-soft text-accent-text", info: "bg-info-soft text-info", success: "bg-success-soft text-success", neutral: "bg-surface-3 text-ink-2" }[tone as string])}>{icon}</span>
            <div>
              <div className="text-xl font-semibold tabular-nums text-ink-1">{n as number}</div>
              <div className="text-xs text-ink-3">{l}</div>
            </div>
          </Card>
        ))}
      </div>
      <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center">
        <Tabs value={view} onChange={setView} items={[{ value: "open", label: "Aktif" }, { value: "suggested", label: "Onay bekleyen" }, { value: "done", label: "Tamamlanan" }, { value: "rejected", label: "Reddedilen" }]} />
        <Select value={period} onChange={(e) => setPeriod(e.target.value)} className="w-40 md:ml-auto">
          <option value="">Günlük + haftalık</option>
          <option value="daily">Günlük</option>
          <option value="weekly">Haftalık</option>
        </Select>
      </div>
      {loading ? (
        <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-24 rounded-[var(--radius-card)]" />)}</div>
      ) : !data?.items.length ? (
        <Card>
          <EmptyState icon={<ListChecks className="size-6" />} title="Görev yok" description="Fırsatlar sayfasından bir kaydı göreve dönüştürebilir, AI asistanından öneri isteyebilir ya da kendi görevinizi ekleyebilirsiniz." />
        </Card>
      ) : (
        <div className="space-y-3">
          {data.items.map((t) => (
            <Card key={t.id} className="p-5">
              <div className="flex flex-col gap-4 md:flex-row md:items-start">
                <span className={cn("grid size-10 shrink-0 place-items-center rounded-full", t.status === "done" ? "bg-success-soft text-success" : t.status === "suggested" ? "bg-accent-soft text-accent-text" : "bg-surface-3 text-ink-2")}>{t.status === "done" ? <CheckCircle2 className="size-5" /> : t.status === "suggested" ? <Sparkles className="size-5" /> : <CircleDashed className="size-5" />}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <PriorityBadge value={t.priority} />
                    <Badge>{CAT[t.category] ?? t.category}</Badge>
                    <Badge tone={t.source === "ai" ? "accent" : "neutral"}>{SRC[t.source] ?? t.source}</Badge>
                    <Badge tone="neutral">{t.period === "daily" ? "Günlük" : "Haftalık"}</Badge>
                    <span className="text-xs text-ink-3">{ST[t.status]} · {relTime(t.updatedAt)}</span>
                  </div>
                  <h3 className="mt-2 text-[15px] font-semibold text-ink-1">{t.title}</h3>
                  {t.description && <p className="mt-1 text-sm whitespace-pre-line text-ink-2">{t.description}</p>}
                  {t.expectedImpact && <div className="mt-2 text-[13px] text-ink-2"><span className="text-ink-3">Beklenen etki:</span> {t.expectedImpact}</div>}
                </div>
                <div className="flex shrink-0 flex-wrap gap-1.5 md:flex-col">
                  {t.status === "suggested" && (
                    <>
                      <Button size="sm" variant="primary" icon={<ThumbsUp className="size-4" />} onClick={() => set(t, "accepted")}>
                        Kabul et
                      </Button>
                      <Button size="sm" variant="ghost" icon={<ThumbsDown className="size-4" />} onClick={() => set(t, "rejected")}>
                        Reddet
                      </Button>
                    </>
                  )}
                  {t.status === "accepted" && (
                    <Button size="sm" onClick={() => set(t, "in_progress")}>
                      Başla
                    </Button>
                  )}
                  {(t.status === "accepted" || t.status === "in_progress") && (
                    <Button size="sm" variant="soft" icon={<CheckCircle2 className="size-4" />} onClick={() => set(t, "done")}>
                      Tamamlandı
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" icon={<History className="size-4" />} onClick={() => setHistoryFor(t)}>
                    Geçmiş
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
      <Modal
        open={newOpen}
        onClose={() => setNewOpen(false)}
        title="Yeni görev"
        footer={
          <>
            <Button variant="ghost" onClick={() => setNewOpen(false)}>
              Vazgeç
            </Button>
            <Button
              variant="primary"
              disabled={form.title.length < 3}
              onClick={async () => {
                try {
                  await api(`/stores/${store.id}/tasks`, { method: "POST", body: { ...form, expectedImpact: form.expectedImpact || undefined, description: form.description || undefined } });
                  setNewOpen(false);
                  setForm({ title: "", description: "", category: "product", priority: 3, period: "weekly", expectedImpact: "" });
                  void mutate();
                } catch (e) {
                  toast({ tone: "danger", title: "Eklenemedi", body: (e as Error).message });
                }
              }}
            >
              Ekle
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Başlık">
            <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </Field>
          <Field label="Açıklama">
            <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Alan">
              <Select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                {Object.entries(CAT).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Öncelik">
              <Select value={form.priority} onChange={(e) => setForm({ ...form, priority: Number(e.target.value) })}>
                <option value={1}>Kritik</option>
                <option value={2}>Yüksek</option>
                <option value={3}>Orta</option>
                <option value={4}>Düşük</option>
              </Select>
            </Field>
            <Field label="Periyot">
              <Select value={form.period} onChange={(e) => setForm({ ...form, period: e.target.value })}>
                <option value="daily">Günlük</option>
                <option value="weekly">Haftalık</option>
              </Select>
            </Field>
          </div>
          <Field label="Beklenen etki" hint="İsteğe bağlı">
            <Input value={form.expectedImpact} onChange={(e) => setForm({ ...form, expectedImpact: e.target.value })} />
          </Field>
        </div>
      </Modal>
      <Drawer open={Boolean(historyFor)} onClose={() => setHistoryFor(null)} title="Görev geçmişi">
        <div className="mb-4 text-sm font-medium text-ink-1">{historyFor?.title}</div>
        <ol className="space-y-3">
          {history.data?.map((h) => (
            <li key={h.id} className="border-l-2 border-accent/40 pl-4">
              <div className="text-sm font-medium text-ink-1">{ST[h.status] ?? h.status}</div>
              <div className="text-xs text-ink-3">{dateTime(h.createdAt)}</div>
              {h.note && <div className="mt-0.5 text-sm text-ink-2">{h.note}</div>}
            </li>
          ))}
        </ol>
      </Drawer>
    </div>
  );
}
