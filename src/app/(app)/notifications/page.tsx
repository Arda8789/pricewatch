"use client";
import { AlertTriangle, Bell, CheckCheck, CheckCircle2, Info, Settings2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useSession } from "@/components/app/session";
import { Badge, Button, Card, cn, EmptyState, PageHeader, Select, Skeleton, Tabs } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { relTime } from "@/lib/format";

type N = { id: string; type: string; severity: string; title: string; body: string | null; link: string | null; readAt: string | null; createdAt: string };

export default function NotificationsPage() {
  const { store, refresh } = useSession();
  const [unread, setUnread] = useState("0");
  const [type, setType] = useState("");
  const { data, loading, mutate } = useApi<{ items: N[]; unread: number; types: Record<string, string> }>(store ? `/stores/${store.id}/notifications?limit=200${unread === "1" ? "&unread=1" : ""}${type ? `&type=${type}` : ""}` : null, { refreshMs: 30_000 });
  if (!store) return null;
  const read = async (ids: string[] | "all") => {
    await api(`/stores/${store.id}/notifications/read`, { method: "POST", body: { ids } });
    void mutate();
    void refresh();
  };
  return (
    <div>
      <PageHeader
        eyebrow="Genel"
        title="Bildirimler"
        description="Fiyat değişiklikleri, rakip hareketleri, fırsatlar, kritik tehditler ve sistem bildirimleri."
        actions={
          <>
            <Link href="/settings?tab=notifications">
              <Button variant="ghost" icon={<Settings2 className="size-4" />}>Tercihler</Button>
            </Link>
            <Button icon={<CheckCheck className="size-4" />} disabled={!data?.unread} onClick={() => read("all")}>
              Tümünü okundu yap
            </Button>
          </>
        }
      />
      <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center">
        <Tabs value={unread} onChange={setUnread} items={[{ value: "0", label: "Tümü" }, { value: "1", label: "Okunmamış", count: data?.unread ?? 0 }]} />
        <Select value={type} onChange={(e) => setType(e.target.value)} className="w-56 md:ml-auto">
          <option value="">Bütün türler</option>
          {Object.entries(data?.types ?? {}).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
      </div>
      <Card>
        {loading ? (
          <div className="space-y-2 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16" />)}</div>
        ) : !data?.items.length ? (
          <EmptyState icon={<Bell className="size-6" />} title="Bildirim yok" description="Önemli gelişmeler olduğunda burada göreceksiniz." />
        ) : (
          <ul className="divide-y divide-line">
            {data.items.map((n) => {
              const Icon = n.severity === "critical" || n.severity === "warning" ? AlertTriangle : n.severity === "success" ? CheckCircle2 : Info;
              const inner = (
                <div className={cn("flex items-start gap-3 px-5 py-4 transition-colors hover:bg-surface-hover", !n.readAt && "bg-accent-soft/40")}>
                  <span className={cn("mt-0.5 grid size-9 shrink-0 place-items-center rounded-[var(--radius-control)]", { critical: "bg-danger-soft text-danger", warning: "bg-warning-soft text-warning", success: "bg-success-soft text-success", info: "bg-info-soft text-info" }[n.severity])}>
                    <Icon className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-ink-1">{n.title}</span>
                      {n.severity === "critical" && <Badge tone="danger">Kritik</Badge>}
                      {!n.readAt && <span className="size-2 rounded-full bg-accent" aria-label="Okunmamış" />}
                    </div>
                    {n.body && <p className="mt-0.5 line-clamp-2 text-[13px] text-ink-2">{n.body}</p>}
                    <div className="mt-1 text-xs text-ink-3">
                      {data.types[n.type] ?? n.type} · {relTime(n.createdAt)}
                    </div>
                  </div>
                </div>
              );
              return (
                <li key={n.id} onClick={() => !n.readAt && read([n.id])}>
                  {n.link ? <Link href={n.link}>{inner}</Link> : inner}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
