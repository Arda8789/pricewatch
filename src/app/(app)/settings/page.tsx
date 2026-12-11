"use client";
import { defaultPanelHost } from "@/lib/ideasoft-host";
import { Brain, CheckCircle2, Monitor, Moon, Palette, Plug, RefreshCw, Save, ScrollText, ShieldCheck, SlidersHorizontal, Store, Sun, Trash2, XCircle } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { useSession, type Theme } from "@/components/app/session";
import { Badge, Button, Card, CardHeader, cn, EmptyState, Field, Input, Notice, PageHeader, Select, Skeleton, Switch, Table, Tabs, Td, Th, Textarea, useToast } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { dateTime, num, relTime } from "@/lib/format";

type StoreInfo = {
  store: { id: string; name: string; domain: string; platform: string; logoUrl: string | null; status: string; settings: { targetMarginPct?: number | null; minMarginPct?: number | null; pricingStrategy?: string; scanIntervalHours?: number; syncIntervalHours?: number; fxRates?: Record<string, number> } };
  connection: { platform: string; apiHost: string; clientId: string | null; hasClientSecret: boolean; usesAppCredentials: boolean; status: string; scopes: string | null; lastError: string | null; connectedAt: string | null; lastSyncAt: string | null; lastFullSyncAt: string | null; tokenExpiresAt: string | null; refreshExpiresAt: string | null; redirectUri: string } | null;
  counts: { total: number; active: number; inStock: number; categories: number; brands: number };
  lastSyncJob: { id: number; status: string; lastError: string | null; finishedAt: string | null; progress: { message?: string } } | null;
  role: string;
};

function General({ info, reload }: { info: StoreInfo; reload: () => void }) {
  const toast = useToast();
  const { refresh } = useSession();
  const [name, setName] = useState(info.store.name);
  const [logo, setLogo] = useState(info.store.logoUrl ?? "");
  const [confirm, setConfirm] = useState("");
  const router = useRouter();
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader icon={<Store className="size-5" />} title="Mağaza bilgileri" />
        <div className="space-y-4 px-5 pb-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Mağaza adı">
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Mağaza adresi" hint="Alan adı değiştirilemez">
              <Input value={info.store.domain} disabled />
            </Field>
          </div>
          <Field label="Logo adresi" hint="İsteğe bağlı, https:// ile">
            <Input value={logo} onChange={(e) => setLogo(e.target.value)} placeholder="https://…/logo.png" />
          </Field>
          <div className="flex justify-end">
            <Button
              variant="primary"
              icon={<Save className="size-4" />}
              onClick={async () => {
                try {
                  await api(`/stores/${info.store.id}`, { method: "PUT", body: { name, logoUrl: logo || null } });
                  toast({ tone: "success", title: "Kaydedildi" });
                  reload();
                  void refresh();
                } catch (e) {
                  toast({ tone: "danger", title: "Kaydedilemedi", body: (e as Error).message });
                }
              }}
            >
              Kaydet
            </Button>
          </div>
        </div>
      </Card>
      <Card className="p-5">
        <div className="text-[13px] font-medium text-ink-2">Katalog</div>
        <dl className="mt-3 space-y-2 text-sm">
          {[
            ["Toplam ürün", info.counts.total],
            ["Aktif ürün", info.counts.active],
            ["Stokta (aktif)", info.counts.inStock],
            ["Kategori", info.counts.categories],
            ["Marka", info.counts.brands],
          ].map(([l, v]) => (
            <div key={l as string} className="flex justify-between">
              <dt className="text-ink-3">{l}</dt>
              <dd className="font-medium tabular-nums text-ink-1">{num(v as number)}</dd>
            </div>
          ))}
          <div className="flex justify-between">
            <dt className="text-ink-3">Platform</dt>
            <dd className="font-medium text-ink-1">IdeaSoft</dd>
          </div>
        </dl>
      </Card>
      {info.role === "owner" && (
        <Card className="border-danger/30 lg:col-span-3">
          <CardHeader icon={<Trash2 className="size-5" />} title="Mağazayı sil" subtitle="Mağazanın bütün verileri (ürünler, rakipler, geçmiş, AI hafızası, raporlar) kalıcı olarak silinir." />
          <div className="flex flex-col gap-2 px-5 pb-5 sm:flex-row">
            <Input placeholder={`Onay için "${info.store.domain}" yazın`} value={confirm} onChange={(e) => setConfirm(e.target.value)} className="sm:max-w-sm" />
            <Button
              variant="danger"
              disabled={confirm !== info.store.domain}
              onClick={async () => {
                await api(`/stores/${info.store.id}`, { method: "DELETE", body: { confirmDomain: confirm } });
                localStorage.removeItem("pw-store");
                await refresh();
                router.push("/overview");
              }}
            >
              Kalıcı olarak sil
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}

function Connection({ info, reload }: { info: StoreInfo; reload: () => void }) {
  const toast = useToast();
  const perms = useApi<{ permissions: { key: string; label: string; required: boolean; granted: boolean | null; note?: string }[] | null; error?: string }>(info.connection?.status === "connected" ? `/stores/${info.store.id}/permissions` : null);
  const [host, setHost] = useState(defaultPanelHost(info.connection?.apiHost ?? info.store.domain));
  const [cid, setCid] = useState(info.connection?.clientId ?? "");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const c = info.connection;
  const connected = c?.status === "connected";
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader
          icon={<Plug className="size-5" />}
          title="IdeaSoft bağlantısı"
          subtitle={connected ? `Bağlandı ${relTime(c!.connectedAt)}` : "Bağlantı yok"}
          action={connected ? <Badge tone="success" dot>Bağlı</Badge> : c?.status === "revoked" ? <Badge tone="danger" dot>Koptu</Badge> : <Badge tone="warning" dot>Bağlı değil</Badge>}
        />
        <div className="space-y-4 px-5 pb-5">
          {c?.lastError && !connected && <Notice tone="danger">{c.lastError}</Notice>}
          {connected && (
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                ["API alan adı", c!.apiHost],
                ["Son senkron", c!.lastSyncAt ? dateTime(c!.lastSyncAt) : "—"],
                ["Son tam senkron", c!.lastFullSyncAt ? dateTime(c!.lastFullSyncAt) : "—"],
                ["Erişim anahtarı yenilenme", c!.tokenExpiresAt ? dateTime(c!.tokenExpiresAt) : "—"],
                ["Yetki süresi (yenileme anahtarı)", c!.refreshExpiresAt ? `${dateTime(c!.refreshExpiresAt)} — kullanıldıkça uzar` : "—"],
                ["Anahtarlar", c!.usesAppCredentials ? "Ortak uygulama" : "Mağazanın API kaydı"],
              ].map(([l, v]) => (
                <div key={l} className="rounded-[var(--radius-control)] bg-surface-2 px-3 py-2.5">
                  <div className="text-[11px] text-ink-3">{l}</div>
                  <div className="truncate text-sm font-medium text-ink-1">{v}</div>
                </div>
              ))}
            </div>
          )}
          <div className="rounded-[var(--radius-inner)] border border-line p-4">
            <div className="mb-3 text-sm font-medium text-ink-1">{connected ? "Yeniden bağlan / anahtarları değiştir" : "Bağlan"}</div>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="IdeaSoft alan adı">
                <Input value={host} onChange={(e) => setHost(e.target.value)} />
              </Field>
              <Field label="Client ID">
                <Input value={cid} onChange={(e) => setCid(e.target.value)} autoComplete="off" />
              </Field>
              <Field label="Client Secret" hint={c?.hasClientSecret ? "Kayıtlı; değiştirmek için girin" : undefined}>
                <Input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" />
              </Field>
            </div>
            <div className="mt-2 text-xs text-ink-3">
              Yönlendirme adresi: <code className="rounded bg-surface-3 px-1">{c?.redirectUri ?? `${typeof window !== "undefined" ? window.location.origin : ""}/api/integrations/ideasoft/callback`}</code>
            </div>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              {connected && (
                <Button
                  variant="ghost"
                  onClick={async () => {
                    if (!confirm("IdeaSoft bağlantısı kaldırılsın mı? Mevcut veriler korunur, senkron durur.")) return;
                    await api(`/stores/${info.store.id}/disconnect`, { method: "POST" });
                    reload();
                  }}
                >
                  Bağlantıyı kaldır
                </Button>
              )}
              <Button
                variant="primary"
                loading={busy === "connect"}
                onClick={async () => {
                  setBusy("connect");
                  try {
                    const r = await api<{ authorizeUrl: string }>(`/stores/${info.store.id}/connect`, { method: "POST", body: { apiHost: host, clientId: cid || undefined, clientSecret: secret || undefined } });
                    window.location.href = r.authorizeUrl;
                  } catch (e) {
                    toast({ tone: "danger", title: "Başlatılamadı", body: (e as Error).message });
                    setBusy(null);
                  }
                }}
              >
                IdeaSoft'ta izin ver
              </Button>
            </div>
          </div>
        </div>
      </Card>
      <div className="space-y-4">
        <Card>
          <CardHeader icon={<ShieldCheck className="size-5" />} title="API izinleri" />
          <ul className="space-y-2 px-5 pb-5">
            {!connected ? (
              <li className="text-sm text-ink-3">Bağlantı kurulunca izinler denetlenir.</li>
            ) : perms.loading ? (
              <Skeleton className="h-24" />
            ) : perms.data?.permissions ? (
              perms.data.permissions.map((p) => (
                <li key={p.key} className="flex items-center justify-between gap-2 text-sm">
                  <span className="text-ink-2">
                    {p.label} {!p.required && <span className="text-xs text-ink-3">(isteğe bağlı)</span>}
                  </span>
                  {p.granted === true ? <CheckCircle2 className="size-4 text-success" /> : p.granted === false ? <XCircle className={cn("size-4", p.required ? "text-danger" : "text-ink-3")} /> : <span className="text-xs text-ink-3">?</span>}
                </li>
              ))
            ) : (
              <li className="text-sm text-danger">{perms.data?.error}</li>
            )}
          </ul>
        </Card>
        <Card>
          <CardHeader icon={<RefreshCw className="size-5" />} title="Ürün senkronizasyonu" subtitle={info.lastSyncJob ? `Son iş: ${({ done: "tamamlandı", failed: "başarısız", running: "sürüyor", queued: "sırada" } as Record<string, string>)[info.lastSyncJob.status] ?? info.lastSyncJob.status}` : undefined} />
          <div className="space-y-2 px-5 pb-5">
            {info.lastSyncJob?.lastError && <p className="text-xs text-danger">{info.lastSyncJob.lastError}</p>}
            <div className="flex gap-2">
              {(["incremental", "full"] as const).map((m) => (
                <Button
                  key={m}
                  size="sm"
                  variant={m === "full" ? "ghost" : "soft"}
                  disabled={!connected}
                  loading={busy === m}
                  onClick={async () => {
                    setBusy(m);
                    try {
                      await api(`/stores/${info.store.id}/sync`, { method: "POST", body: { mode: m } });
                      toast({ tone: "info", title: m === "full" ? "Tam senkron başladı" : "Güncellemeler alınıyor" });
                    } catch (e) {
                      toast({ tone: "danger", title: "Başlatılamadı", body: (e as Error).message });
                    } finally {
                      setBusy(null);
                      setTimeout(reload, 2000);
                    }
                  }}
                >
                  {m === "full" ? "Tam senkron" : "Şimdi senkronla"}
                </Button>
              ))}
            </div>
            <p className="text-xs text-ink-3">Otomatik: değişiklikler {info.store.settings.syncIntervalHours ?? 6} saatte bir, tam senkron günde bir. IdeaSoft webhook'ları tanımlıysa değişiklikler anında alınır.</p>
          </div>
        </Card>
      </div>
    </div>
  );
}

function Preferences({ info, reload }: { info: StoreInfo; reload: () => void }) {
  const toast = useToast();
  const [s, setS] = useState(info.store.settings);
  return (
    <Card>
      <CardHeader icon={<SlidersHorizontal className="size-5" />} title="Fiyatlandırma ve takip tercihleri" subtitle="AI önerileri ve fiyat önerileri bu tercihlere göre hazırlanır." />
      <div className="grid gap-5 px-5 pb-5 md:grid-cols-2">
        <Field label="Fiyat stratejisi">
          <Select value={s.pricingStrategy ?? "balanced"} onChange={(e) => setS({ ...s, pricingStrategy: e.target.value })}>
            <option value="profit">Kârlılık öncelikli</option>
            <option value="balanced">Dengeli</option>
            <option value="competitive">Rekabet (fiyat) öncelikli</option>
          </Select>
        </Field>
        <Field label="Minimum kâr marjı (%)" hint="Önerilen fiyat bu marjın altına inmez (maliyet IdeaSoft'ta girildiyse)">
          <Input type="number" min={0} max={95} value={s.minMarginPct ?? ""} onChange={(e) => setS({ ...s, minMarginPct: e.target.value === "" ? null : Number(e.target.value) })} />
        </Field>
        <Field label="Hedef kâr marjı (%)" hint="İsteğe bağlı">
          <Input type="number" min={0} max={95} value={s.targetMarginPct ?? ""} onChange={(e) => setS({ ...s, targetMarginPct: e.target.value === "" ? null : Number(e.target.value) })} />
        </Field>
        <Field label="Rakip tarama sıklığı" hint="Siteler kibar hızla okunur (alan adı başına en az 3 sn)">
          <Select value={s.scanIntervalHours ?? 12} onChange={(e) => setS({ ...s, scanIntervalHours: Number(e.target.value) })}>
            {[4, 6, 12, 24, 48].map((h) => (
              <option key={h} value={h}>
                {h} saatte bir
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Euro kuru (1 € = ? ₺)" hint="IdeaSoft'ta Euro girilen fiyatlar bu sabit kurla TL'ye çevrilir; vitrin fiyatı ve rakip karşılaştırması bu değerle yapılır">
          <Input type="number" min={0} step="0.01" value={s.fxRates?.EUR ?? ""} onChange={(e) => setS({ ...s, fxRates: { ...(s.fxRates ?? {}), EUR: e.target.value === "" ? 0 : Number(e.target.value) } })} />
        </Field>
        <Field label="Dolar kuru (1 $ = ? ₺)" hint="Dolar fiyat kullanmıyorsanız boş bırakın">
          <Input type="number" min={0} step="0.01" value={s.fxRates?.USD ?? ""} onChange={(e) => setS({ ...s, fxRates: { ...(s.fxRates ?? {}), USD: e.target.value === "" ? 0 : Number(e.target.value) } })} />
        </Field>
        <Field label="Mağaza senkron sıklığı">
          <Select value={s.syncIntervalHours ?? 6} onChange={(e) => setS({ ...s, syncIntervalHours: Number(e.target.value) })}>
            {[1, 3, 6, 12, 24].map((h) => (
              <option key={h} value={h}>
                {h} saatte bir
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <div className="flex justify-end border-t border-line px-5 py-4">
        <Button
          variant="primary"
          icon={<Save className="size-4" />}
          onClick={async () => {
            try {
              const fxRates = Object.fromEntries(Object.entries(s.fxRates ?? {}).filter(([, v]) => Number(v) > 0));
              const r = await api<{ repriced?: number }>(`/stores/${info.store.id}`, { method: "PUT", body: { settings: { pricingStrategy: s.pricingStrategy, minMarginPct: s.minMarginPct ?? null, targetMarginPct: s.targetMarginPct ?? null, scanIntervalHours: s.scanIntervalHours, syncIntervalHours: s.syncIntervalHours, fxRates } } });
              toast({ tone: "success", title: "Tercihler kaydedildi", body: r.repriced ? `${r.repriced} ürünün fiyatı yeni kurla güncellendi.` : undefined });
              reload();
            } catch (e) {
              toast({ tone: "danger", title: "Kaydedilemedi", body: (e as Error).message });
            }
          }}
        >
          Kaydet
        </Button>
      </div>
    </Card>
  );
}

function Memory({ storeId }: { storeId: string }) {
  const toast = useToast();
  const { data, mutate } = useApi<{ items: { id: string; kind: string; content: string; source: string; active: boolean; createdAt: string }[]; kinds: Record<string, string> }>(`/stores/${storeId}/ai/memory`);
  const [kind, setKind] = useState("preference");
  const [content, setContent] = useState("");
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader icon={<Brain className="size-5" />} title="Mağazanın AI hafızası" subtitle="AI bu bilgileri her analizde dikkate alır. Hafıza yalnızca bu mağazaya aittir." />
        {data?.items.length ? (
          <ul className="divide-y divide-line">
            {data.items.map((m) => (
              <li key={m.id} className={cn("flex items-start gap-3 px-5 py-3", !m.active && "opacity-55")}>
                <Badge tone={m.kind === "decision" ? "neutral" : "accent"}>{data.kinds[m.kind] ?? m.kind}</Badge>
                <div className="min-w-0 flex-1">
                  <div className="text-sm text-ink-1">{m.content}</div>
                  <div className="text-xs text-ink-3">
                    {{ user: "Siz", ai: "AI", system: "Sistem" }[m.source] ?? m.source} · {relTime(m.createdAt)}
                  </div>
                </div>
                <Switch
                  checked={m.active}
                  onChange={async (v) => {
                    await api(`/stores/${storeId}/ai/memory/${m.id}`, { method: "PUT", body: { active: v } });
                    void mutate();
                  }}
                />
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState icon={<Brain className="size-6" />} title="Hafıza boş" description="AI asistanına kalıcı tercihlerinizi söylediğinizde ya da önerileri kabul/ret ettiğinizde burada birikir." />
        )}
      </Card>
      <Card className="h-fit">
        <CardHeader title="Hafızaya ekle" />
        <div className="space-y-3 px-5 pb-5">
          <Select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="preference">Tercih</option>
            <option value="goal">Hedef</option>
            <option value="fact">Mağaza bilgisi</option>
            <option value="competitor_note">Rakip notu</option>
          </Select>
          <Textarea value={content} onChange={(e) => setContent(e.target.value)} placeholder="Ör. Kârlılık benim için her zaman en düşük fiyattan daha önemli." />
          <Button
            variant="primary"
            className="w-full"
            disabled={content.trim().length < 3}
            onClick={async () => {
              await api(`/stores/${storeId}/ai/memory`, { method: "POST", body: { kind, content } });
              setContent("");
              toast({ tone: "success", title: "Hafızaya eklendi" });
              void mutate();
            }}
          >
            Ekle
          </Button>
        </div>
      </Card>
    </div>
  );
}

function NotificationPrefs({ storeId }: { storeId: string }) {
  const { me, refresh } = useSession();
  const types = useApi<{ types: Record<string, string> }>(`/stores/${storeId}/notifications?limit=1`);
  const [prefs, setPrefs] = useState<Record<string, boolean>>(me?.preferences?.notificationPrefs ?? {});
  return (
    <Card>
      <CardHeader title="Bildirim tercihleri" subtitle="Kritik ve sistem bildirimleri her zaman gönderilir. E-posta ve diğer kanallar sonraki sürümde eklenecek." />
      <ul className="divide-y divide-line">
        {Object.entries(types.data?.types ?? {}).map(([k, label]) => (
          <li key={k} className="flex items-center justify-between px-5 py-3">
            <span className="text-sm text-ink-1">{label}</span>
            <Switch
              checked={prefs[k] !== false}
              disabled={k === "system"}
              onChange={async (v) => {
                const next = { ...prefs, [k]: v };
                setPrefs(next);
                await api("/me/preferences", { method: "PUT", body: { notificationPrefs: next } });
                void refresh();
              }}
            />
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Appearance() {
  const { theme, setTheme, collapsed, setCollapsed } = useSession();
  const opts: { v: Theme; l: string; icon: React.ReactNode }[] = [
    { v: "light", l: "Açık", icon: <Sun className="size-5" /> },
    { v: "dark", l: "Koyu", icon: <Moon className="size-5" /> },
    { v: "system", l: "Sistem", icon: <Monitor className="size-5" /> },
  ];
  return (
    <Card>
      <CardHeader icon={<Palette className="size-5" />} title="Görünüm" subtitle="Tercihiniz hesabınıza kaydedilir." />
      <div className="grid gap-3 px-5 pb-5 sm:grid-cols-3">
        {opts.map((o) => (
          <button key={o.v} onClick={() => setTheme(o.v)} className={cn("overflow-hidden rounded-[var(--radius-inner)] border text-left transition", theme === o.v ? "border-accent ring-2 ring-[var(--ring)]" : "border-line hover:border-line-strong")}>
            <div className={cn("flex h-24 gap-1.5 p-2.5", o.v === "dark" ? "bg-[#090a17]" : o.v === "light" ? "bg-[#f4f5fb]" : "bg-[linear-gradient(90deg,#f4f5fb_50%,#090a17_50%)]")}>
              <div className={cn("w-8 rounded-md", o.v === "dark" ? "bg-[#11132a]" : "bg-white")} />
              <div className="flex flex-1 flex-col gap-1.5">
                <div className="h-6 rounded-md bg-[linear-gradient(110deg,#1b1d44,#2c2370)]" />
                <div className={cn("flex-1 rounded-md", o.v === "dark" ? "bg-[#11132a]" : "bg-white")} />
              </div>
            </div>
            <div className="flex items-center gap-2 px-3 py-2.5 text-sm font-medium text-ink-1">
              {o.icon} {o.l}
            </div>
          </button>
        ))}
      </div>
      <div className="border-t border-line px-5 py-4">
        <Switch checked={collapsed} onChange={setCollapsed} label="Kenar çubuğunu daraltılmış başlat" />
      </div>
    </Card>
  );
}

function Logs({ storeId }: { storeId: string }) {
  const { data } = useApi<{ id: number; level: string; source: string; message: string; meta: Record<string, unknown>; createdAt: string }[]>(`/stores/${storeId}/logs?limit=150`);
  return (
    <Card>
      <CardHeader icon={<ScrollText className="size-5" />} title="Sistem kayıtları" subtitle="Bu mağazaya ait arka plan işleri ve entegrasyon olayları (gizli bilgiler maskelenir)." />
      {data?.length ? (
        <Table>
          <thead>
            <tr>
              <Th>Zaman</Th>
              <Th>Düzey</Th>
              <Th>Kaynak</Th>
              <Th>Mesaj</Th>
            </tr>
          </thead>
          <tbody>
            {data.map((l) => (
              <tr key={l.id}>
                <Td className="text-xs whitespace-nowrap text-ink-3">{dateTime(l.createdAt)}</Td>
                <Td>
                  <Badge tone={l.level === "error" ? "danger" : l.level === "warn" ? "warning" : "neutral"}>{l.level}</Badge>
                </Td>
                <Td className="text-xs">{l.source}</Td>
                <Td className="max-w-xl">
                  <div className="text-sm">{l.message}</div>
                  {Object.keys(l.meta).length > 0 && <div className="truncate font-mono text-[11px] text-ink-3">{JSON.stringify(l.meta)}</div>}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <EmptyState title="Kayıt yok" />
      )}
    </Card>
  );
}

function Inner() {
  const { store } = useSession();
  const sp = useSearchParams();
  const router = useRouter();
  const tab = sp.get("tab") || "general";
  const info = useApi<StoreInfo>(store ? `/stores/${store.id}` : null);
  const reconnected = sp.get("connected") === "1";
  const reloadInfo = info.mutate;
  useEffect(() => {
    if (reconnected) void reloadInfo();
  }, [reconnected, reloadInfo]);
  if (!store) return null;
  return (
    <div>
      <PageHeader eyebrow="Yönetim" title="Mağazam ve Ayarlar" description="Mağaza bağlantısı, tercihler, AI hafızası ve uygulama ayarları." />
      <Tabs
        className="mb-5"
        value={tab}
        onChange={(t) => router.replace(`/settings?tab=${t}`, { scroll: false })}
        items={[
          { value: "general", label: "Mağaza" },
          { value: "connection", label: "Bağlantı" },
          { value: "preferences", label: "Tercihler" },
          { value: "memory", label: "AI hafızası" },
          { value: "notifications", label: "Bildirimler" },
          { value: "appearance", label: "Görünüm" },
          { value: "logs", label: "Kayıtlar" },
        ]}
      />
      {!info.data ? (
        <Skeleton className="h-80 rounded-[var(--radius-card)]" />
      ) : (
        <>
          {tab === "general" && <General info={info.data} reload={info.mutate} />}
          {tab === "connection" && <Connection info={info.data} reload={info.mutate} />}
          {tab === "preferences" && <Preferences info={info.data} reload={info.mutate} />}
          {tab === "memory" && <Memory storeId={store.id} />}
          {tab === "notifications" && <NotificationPrefs storeId={store.id} />}
          {tab === "appearance" && <Appearance />}
          {tab === "logs" && <Logs storeId={store.id} />}
        </>
      )}
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Suspense>
      <Inner />
    </Suspense>
  );
}
