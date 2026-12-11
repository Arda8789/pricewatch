"use client";
import { cleanHost, defaultPanelHost } from "@/lib/ideasoft-host";
import { ArrowRight, Check, CheckCircle2, CircleDashed, Copy, ExternalLink, KeyRound, Loader2, Plug, Store, Swords, XCircle } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { useSession } from "@/components/app/session";
import { Badge, Button, Card, cn, Field, Input, Notice, Progress, useToast } from "@/components/ui";
import { api } from "@/lib/api";

type Job = { id: number; status: string; lastError: string | null; progress: { pct?: number; message?: string; steps?: { key: string; label: string; state: string; detail?: string }[] }; result: Record<string, unknown> | null };
type Preset = { key: string; name: string; kind: string; accessNote: string };

function Steps({ current }: { current: number }) {
  const items = ["Mağaza", "IdeaSoft bağlantısı", "İlk senkronizasyon", "Rakipler"];
  return (
    <ol className="mb-8 flex items-center gap-2">
      {items.map((l, i) => (
        <li key={l} className="flex flex-1 items-center gap-2">
          <span className={cn("grid size-7 shrink-0 place-items-center rounded-full text-xs font-semibold transition-colors", i < current ? "bg-success text-white" : i === current ? "bg-accent-solid text-on-accent" : "bg-surface-3 text-ink-3")}>{i < current ? <Check className="size-3.5" /> : i + 1}</span>
          <span className={cn("hidden text-[13px] sm:block", i === current ? "font-medium text-ink-1" : "text-ink-3")}>{l}</span>
          {i < items.length - 1 && <span className={cn("h-px flex-1", i < current ? "bg-success" : "bg-line")} />}
        </li>
      ))}
    </ol>
  );
}

function CreateStore({ onCreated }: { onCreated: (id: string) => void }) {
  const [name, setName] = useState("");
  const [domain, setDomain] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Card className="p-6 md:p-8">
      <div className="mb-6 flex items-start gap-4">
        <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent-soft text-accent-text">
          <Store className="size-6" />
        </div>
        <div>
          <h2 className="text-lg font-semibold text-ink-1">Mağazanızı ekleyin</h2>
          <p className="mt-1 text-sm text-ink-3">PriceWatch her mağaza için ayrı ve izole bir çalışma alanı oluşturur.</p>
        </div>
      </div>
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setErr(null);
          try {
            const s = await api<{ id: string }>("/stores", { method: "POST", body: { name, domain, platform: "ideasoft" } });
            onCreated(s.id);
          } catch (x) {
            setErr((x as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {err && <Notice tone="danger">{err}</Notice>}
        <Field label="Mağaza adı" htmlFor="sn">
          <Input id="sn" required minLength={2} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ör. UstaPazar" />
        </Field>
        <Field label="Mağaza adresi" hint="Müşterilerinizin ziyaret ettiği alan adı" htmlFor="sd">
          <Input id="sd" required value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="ustapazar.com" />
        </Field>
        <Field label="Altyapı" hint="İlk sürüm IdeaSoft mağazalarını destekler. WooCommerce, Shopify, Ticimax, T-Soft ve İkas için altyapı hazır; bağlayıcılar sonraki sürümlerde eklenecek.">
          <div className="flex h-10 items-center gap-2 rounded-[var(--radius-control)] border border-accent bg-accent-soft px-3 text-sm font-medium text-accent-text">
            <Check className="size-4" /> IdeaSoft
          </div>
        </Field>
        <div className="flex justify-end pt-2">
          <Button type="submit" variant="primary" loading={busy}>
            Devam et <ArrowRight className="size-4" />
          </Button>
        </div>
      </form>
    </Card>
  );
}

function Connect({ storeId, domain, appCredentials, onSkip }: { storeId: string; domain: string; appCredentials: boolean; onSkip: () => void }) {
  const toast = useToast();
  // Varsayılan: IdeaSoft panel adresi (magaza.myideasoft.com). Kendi alan adına (www.magaza.com) gönderilince
  // oturum o alan adında olmadığı için IdeaSoft giriş ekranı açılır ve girişten sonra yetki parametrelerini kaybeder.
  const [host, setHost] = useState(defaultPanelHost(domain));
  const [clientId, setClientId] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const redirect = typeof window !== "undefined" ? `${window.location.origin}/api/integrations/ideasoft/callback` : "";
  return (
    <Card className="p-6 md:p-8">
      <div className="mb-6 flex items-start gap-4">
        <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent-soft text-accent-text">
          <Plug className="size-6" />
        </div>
        <div>
          <h2 className="text-lg font-semibold text-ink-1">IdeaSoft bağlantısını başlatın</h2>
          <p className="mt-1 text-sm text-ink-3">Bağlantı OAuth ile kurulur; parolanız PriceWatch'a hiç gelmez. Anahtarlar şifreli saklanır.</p>
        </div>
      </div>
      {!appCredentials && (
        <div className="mb-6 rounded-[var(--radius-inner)] border border-line bg-surface-2 p-4 text-sm">
          <div className="mb-2 font-medium text-ink-1">IdeaSoft panelinde API kaydı oluşturun</div>
          <ol className="list-decimal space-y-1.5 pl-5 text-ink-2">
            <li>Mağaza yönetim paneli → <b>Entegrasyonlar → API → Ekle</b></li>
            <li>
              <span>Yönlendirme adresi (Redirect URL) olarak şunu girin:</span>
              <div className="mt-1.5 flex items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded-[var(--radius-sm)] bg-surface-3 px-2 py-1 text-xs text-ink-1">{redirect}</code>
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<Copy className="size-3.5" />}
                  onClick={() => {
                    void navigator.clipboard?.writeText(redirect);
                    toast({ tone: "success", title: "Adres kopyalandı" });
                  }}
                >
                  Kopyala
                </Button>
              </div>
            </li>
            <li>
              İzinler: <Badge>Ürün okuma</Badge> <Badge>Kategori okuma</Badge> <Badge>Marka okuma</Badge> ve isteğe bağlı <Badge>Ürün yorumu okuma</Badge>
            </li>
            <li>Kaydedince oluşan Client ID ve Client Secret değerlerini aşağıya girin.</li>
          </ol>
        </div>
      )}
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setErr(null);
          try {
            const r = await api<{ authorizeUrl: string }>(`/stores/${storeId}/connect`, { method: "POST", body: { apiHost: host, clientId: clientId || undefined, clientSecret: secret || undefined } });
            window.location.href = r.authorizeUrl;
          } catch (x) {
            setErr((x as Error).message);
            setBusy(false);
          }
        }}
      >
        {err && <Notice tone="danger">{err}</Notice>}
        <Field label="IdeaSoft panel adresi" hint="Yönetim panelini açtığınızda tarayıcıda görünen adres (genellikle magaza.myideasoft.com)" htmlFor="host">
          <Input id="host" required value={host} onChange={(e) => setHost(e.target.value)} />
        </Field>
        <div className="rounded-[var(--radius-inner)] border border-line bg-surface-2 p-4 text-sm text-ink-2">
          <div className="mb-1 font-medium text-ink-1">Önce panele giriş yapın</div>
          <p>
            IdeaSoft, giriş ekranından sonra bağlantı bilgilerini kaybedip &quot;Doğrulama Hatası&quot; gösterebiliyor. Bunu önlemek için aynı tarayıcıda panele giriş yapın, sonra
            bu sayfaya dönüp aşağıdaki düğmeye basın.
          </p>
          <a
            className="mt-2 inline-flex items-center gap-1.5 font-medium text-accent-text hover:underline"
            href={`https://${cleanHost(host)}/panel`}
            target="_blank"
            rel="noopener noreferrer"
          >
            {cleanHost(host)}/panel adresini yeni sekmede aç <ExternalLink className="size-3.5" />
          </a>
        </div>
        {!appCredentials && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Client ID" htmlFor="cid">
              <Input id="cid" required value={clientId} onChange={(e) => setClientId(e.target.value)} icon={<KeyRound className="size-4" />} autoComplete="off" />
            </Field>
            <Field label="Client Secret" htmlFor="cs">
              <Input id="cs" type="password" required value={secret} onChange={(e) => setSecret(e.target.value)} icon={<KeyRound className="size-4" />} autoComplete="off" />
            </Field>
          </div>
        )}
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-between">
          <Button type="button" variant="ghost" onClick={onSkip}>
            Şimdilik geç
          </Button>
          <Button type="submit" variant="primary" loading={busy}>
            IdeaSoft'ta izin ver <ExternalLink className="size-4" />
          </Button>
        </div>
      </form>
    </Card>
  );
}

function SyncProgress({ storeId, jobId, onDone }: { storeId: string; jobId: string; onDone: () => void }) {
  const [job, setJob] = useState<Job | null>(null);
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const j = await api<Job>(`/stores/${storeId}/jobs/${jobId}`);
        if (!stop) setJob(j);
        if (j.status === "done" || j.status === "failed") return;
      } catch {
        /* geçici hata */
      }
      if (!stop) setTimeout(tick, 1500);
    };
    void tick();
    return () => {
      stop = true;
    };
  }, [storeId, jobId]);
  const steps = job?.progress?.steps ?? [];
  const pct = job?.status === "done" ? 100 : (job?.progress?.pct ?? (steps.length ? (steps.filter((s) => s.state === "done").length / steps.length) * 100 : 3));
  const queued = !job || job.status === "queued";
  return (
    <Card className="p-6 md:p-8">
      <div className="mb-6 flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-ink-1">İlk senkronizasyon</h2>
          <p className="mt-1 text-sm text-ink-3">Ürünleriniz IdeaSoft'tan aktarılıyor. Bu sayfayı kapatabilirsiniz; işlem arka planda sürer.</p>
        </div>
        {job?.status === "done" ? <Badge tone="success">Tamamlandı</Badge> : job?.status === "failed" ? <Badge tone="danger">Başarısız</Badge> : <Badge tone="accent">Sürüyor</Badge>}
      </div>
      <Progress value={pct} className="mb-6 h-2" tone={job?.status === "failed" ? "danger" : "accent"} />
      {queued && (
        <Notice tone="info" title="İş sırada bekliyor">
          Arka plan işçisi işi birkaç saniye içinde alacak. Uzun sürerse işçinin çalıştığını kontrol edin (<code>npm run worker</code>).
        </Notice>
      )}
      <ul className="space-y-1">
        {steps.map((s) => (
          <li key={s.key} className="flex items-center gap-3 rounded-[var(--radius-control)] px-2 py-2">
            {s.state === "done" ? <CheckCircle2 className="size-5 text-success" /> : s.state === "running" ? <Loader2 className="size-5 animate-spin text-accent" /> : s.state === "failed" ? <XCircle className="size-5 text-danger" /> : s.state === "skipped" ? <CircleDashed className="size-5 text-ink-3" /> : <CircleDashed className="size-5 text-line-strong" />}
            <span className={cn("flex-1 text-sm", s.state === "pending" ? "text-ink-3" : "text-ink-1")}>{s.label}</span>
            {s.detail && <span className="text-right text-xs text-ink-3">{s.detail}</span>}
          </li>
        ))}
      </ul>
      {job?.status === "failed" && (
        <Notice tone="danger" title="Senkronizasyon tamamlanamadı">
          {job.lastError}
        </Notice>
      )}
      {job?.status === "queued" && job.lastError && (
        <Notice tone="warning" title="Yeniden denenecek">
          {job.lastError}
        </Notice>
      )}
      <div className="mt-6 flex justify-end">
        <Button variant="primary" disabled={job?.status !== "done" && job?.status !== "failed"} onClick={onDone}>
          Devam et <ArrowRight className="size-4" />
        </Button>
      </div>
    </Card>
  );
}

function FirstCompetitors({ storeId, onFinish }: { storeId: string; onFinish: () => void }) {
  const toast = useToast();
  const [presets, setPresets] = useState<Preset[]>([]);
  const [added, setAdded] = useState<string[]>([]);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    void api<Preset[]>(`/stores/${storeId}/competitors/presets`).then(setPresets);
  }, [storeId]);
  const add = async (body: Record<string, string>, key: string) => {
    setBusy(key);
    try {
      await api(`/stores/${storeId}/competitors`, { method: "POST", body });
      setAdded((a) => [...a, key]);
      toast({ tone: "success", title: "Rakip eklendi", body: "Site analizi arka planda başladı." });
    } catch (e) {
      toast({ tone: "danger", title: "Eklenemedi", body: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card className="p-6 md:p-8">
      <div className="mb-6 flex items-start gap-4">
        <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent-soft text-accent-text">
          <Swords className="size-6" />
        </div>
        <div>
          <h2 className="text-lg font-semibold text-ink-1">İlk rakiplerinizi ekleyin</h2>
          <p className="mt-1 text-sm text-ink-3">Rakip mağazanın adresini girin. Hazır pazaryerlerinde yalnızca sizin ekleyeceğiniz ürün sayfaları takip edilir.</p>
        </div>
      </div>
      <form
        className="mb-6 flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (url) void add({ website: url }, url).then(() => setUrl(""));
        }}
      >
        <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://rakip-magaza.com" className="flex-1" />
        <Button type="submit" variant="primary" loading={busy === url && !!url}>
          Rakip ekle
        </Button>
      </form>
      <div className="mb-2 text-xs font-medium tracking-wide text-ink-3 uppercase">Hazır platformlar</div>
      <div className="grid gap-2 sm:grid-cols-2">
        {presets.map((p) => (
          <button
            key={p.key}
            disabled={added.includes(p.key) || busy === p.key}
            onClick={() => add({ presetKey: p.key }, p.key)}
            className="flex items-center justify-between rounded-[var(--radius-control)] border border-line bg-surface-1 px-3 py-2.5 text-left text-sm transition hover:border-line-strong disabled:opacity-70"
          >
            <span>
              <span className="font-medium text-ink-1">{p.name}</span>
              <span className="ml-2 text-xs text-ink-3">{p.kind === "marketplace" ? "Pazaryeri" : "Fiyat karşılaştırma"}</span>
            </span>
            {added.includes(p.key) ? <Check className="size-4 text-success" /> : busy === p.key ? <Loader2 className="size-4 animate-spin" /> : <span className="text-xs text-accent-text">Ekle</span>}
          </button>
        ))}
      </div>
      <div className="mt-8 flex justify-end">
        <Button variant="primary" onClick={onFinish}>
          Kurulumu tamamla <ArrowRight className="size-4" />
        </Button>
      </div>
    </Card>
  );
}

function Setup() {
  const sp = useSearchParams();
  const router = useRouter();
  const { me, store, setStore, refresh } = useSession();
  const isNew = sp.get("new") === "1" || !me?.stores?.length;
  const sid = sp.get("store") || (!isNew ? store?.id : null) || null;
  const current = me?.stores?.find((s) => s.id === sid) ?? null;
  const [phase, setPhase] = useState<"create" | "connect" | "sync" | "competitors">(isNew ? "create" : sp.get("job") ? "sync" : current?.status === "connected" ? "competitors" : "connect");
  useEffect(() => {
    if (sp.get("store")) setStore(sp.get("store")!);
  }, [sp, setStore]);
  const finish = async () => {
    if (sid) await api(`/stores/${sid}`, { method: "PUT", body: { onboardingCompleted: true } }).catch(() => {});
    await refresh();
    router.push("/overview");
  };
  const idx = { create: 0, connect: 1, sync: 2, competitors: 3 }[phase];
  return (
    <div className="mx-auto max-w-2xl animate-fade-up py-4">
      <div className="mb-6 text-center">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-ink-1">Mağaza kurulumu</h1>
        <p className="mt-1.5 text-sm text-ink-3">Birkaç adımda mağazanızı bağlayıp rekabet analizine başlayın.</p>
      </div>
      <Steps current={idx} />
      {sp.get("error") && (
        <div className="mb-4">
          <Notice tone="danger" title="Bağlantı kurulamadı">
            {sp.get("error")}
          </Notice>
        </div>
      )}
      {phase === "create" && (
        <CreateStore
          onCreated={async (id) => {
            await refresh();
            setStore(id);
            router.replace(`/setup?store=${id}`);
            setPhase("connect");
          }}
        />
      )}
      {phase === "connect" && current && <Connect storeId={current.id} domain={current.domain} appCredentials={Boolean(me?.features?.appCredentials)} onSkip={() => setPhase("competitors")} />}
      {phase === "connect" && !current && sid && <Card className="p-8 text-sm text-ink-3">Mağaza yükleniyor…</Card>}
      {phase === "sync" && sid && sp.get("job") && <SyncProgress storeId={sid} jobId={sp.get("job")!} onDone={() => setPhase("competitors")} />}
      {phase === "competitors" && sid && <FirstCompetitors storeId={sid} onFinish={finish} />}
    </div>
  );
}

export default function Page() {
  return (
    <Suspense>
      <Setup />
    </Suspense>
  );
}
