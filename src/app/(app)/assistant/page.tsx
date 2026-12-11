"use client";
import { ArrowUp, Bot, Check, Copy, Database, ListPlus, MessageSquarePlus, PackageSearch, Sparkles, Swords, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Markdown } from "@/components/app/bits";
import { useSession } from "@/components/app/session";
import { Badge, Button, Card, cn, Dropdown, Input, MenuItem, Notice, Skeleton, Tooltip, useToast } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { dateTime, relTime } from "@/lib/format";

type Conv = { id: string; title: string; updatedAt: string };
type Msg = { id: string; role: "user" | "assistant"; text: string; toolCalls: { name: string; summary?: string }[]; meta: { model?: string; at?: string }; createdAt: string };

const SUGGESTIONS = [
  "Mağazamın genel durumunu analiz et",
  "Rakiplerim bugün ne yaptı?",
  "Hangi ürünlerimde fiyat dezavantajı var?",
  "En büyük fırsatlarım neler?",
  "Hangi ürünleri mağazama eklemeliyim?",
  "Bu hafta ne yapmalıyım?",
  "Son 30 gündeki önemli gelişmeleri özetle",
  "Rakiplerimin fiyat stratejilerini karşılaştır",
];

function ThinkingIndicator({ steps }: { steps: string[] }) {
  return (
    <div className="flex gap-3">
      <span className="relative grid size-8 shrink-0 place-items-center rounded-full bg-gradient-to-br from-accent to-accent-2 text-white">
        <Sparkles className="size-4" />
        <span className="absolute inset-0 animate-ping rounded-full bg-accent/30" />
      </span>
      <div className="min-w-0 flex-1 rounded-[var(--radius-inner)] border border-line bg-surface-1 px-4 py-3">
        <div className="flex items-center gap-2 text-sm text-ink-2">
          <span className="flex gap-1">
            {[0, 1, 2].map((i) => (
              <span key={i} className="size-1.5 animate-bounce rounded-full bg-accent" style={{ animationDelay: `${i * 120}ms` }} />
            ))}
          </span>
          PriceWatch AI mağaza verilerinizi analiz ediyor
        </div>
        {steps.length > 0 && (
          <ul className="mt-2 space-y-1">
            {steps.map((s, i) => (
              <li key={i} className="flex animate-fade-up items-center gap-2 text-xs text-ink-3">
                <Check className="size-3.5 text-success" /> {s}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export default function AssistantPage() {
  const { store, me } = useSession();
  const toast = useToast();
  const convs = useApi<Conv[]>(store ? `/stores/${store.id}/ai/conversations` : null);
  const [active, setActive] = useState<string | null>(null);
  const conv = useApi<{ messages: Msg[] }>(store && active ? `/stores/${store.id}/ai/conversations/${active}` : null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [steps, setSteps] = useState<string[]>([]);
  const [ctxProduct, setCtxProduct] = useState<{ id: string; name: string } | null>(null);
  const [ctxComp, setCtxComp] = useState<{ id: string; name: string } | null>(null);
  const [pq, setPq] = useState("");
  const products = useApi<{ items: { id: string; name: string }[] }>(store && pq.length > 1 ? `/stores/${store.id}/products?q=${encodeURIComponent(pq)}&pageSize=8` : null);
  const comps = useApi<{ id: string; name: string }[]>(store ? `/stores/${store.id}/competitors` : null);
  const endRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (conv.data) setMessages(conv.data.messages);
  }, [conv.data]);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, steps]);

  if (!store) return null;
  const aiReady = Boolean(me?.features?.ai);

  const send = async (text: string) => {
    if (!text.trim() || streaming) return;
    let convId = active;
    try {
      if (!convId) {
        const c = await api<Conv>(`/stores/${store.id}/ai/conversations`, { method: "POST", body: { title: text.slice(0, 80) } });
        convId = c.id;
        setActive(c.id);
      }
    } catch (e) {
      toast({ tone: "danger", title: "Konuşma başlatılamadı", body: (e as Error).message });
      return;
    }
    const temp: Msg = { id: `tmp-${Date.now()}`, role: "user", text, toolCalls: [], meta: {}, createdAt: new Date().toISOString() };
    setMessages((m) => [...m, temp]);
    setInput("");
    setStreaming(true);
    setSteps([]);
    const csrf = (await api<{ csrfToken: string }>("/auth/me")).csrfToken;
    try {
      const res = await fetch(`/api/stores/${store.id}/ai/conversations/${convId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-csrf-token": csrf },
        body: JSON.stringify({ message: text, context: { productId: ctxProduct?.id, competitorId: ctxComp?.id } }),
      });
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || "AI isteği başarısız.");
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const parts = buf.split("\n\n");
        buf = parts.pop() ?? "";
        for (const p of parts) {
          if (!p.startsWith("data: ")) continue;
          const ev = JSON.parse(p.slice(6));
          if (ev.type === "tool") setSteps((s) => [...s, ev.summary]);
          if (ev.type === "error") throw new Error(ev.message);
        }
      }
      await conv.mutate();
      void convs.mutate();
    } catch (e) {
      setMessages((m) => [...m, { id: `err-${Date.now()}`, role: "assistant", text: `⚠️ ${(e as Error).message}`, toolCalls: [], meta: {}, createdAt: new Date().toISOString() }]);
    } finally {
      setStreaming(false);
      setSteps([]);
    }
  };

  const toTask = async (m: Msg) => {
    const firstLine = m.text.split("\n").find((l) => l.trim() && !l.startsWith("#"))?.replace(/[*_#>-]/g, "").trim() ?? "AI önerisi";
    await api(`/stores/${store.id}/tasks`, { method: "POST", body: { title: firstLine.slice(0, 180), description: m.text.slice(0, 3900), category: "product", priority: 3, period: "weekly" } });
    toast({ tone: "success", title: "Aksiyon Merkezi'ne eklendi" });
  };

  return (
    <div className="grid h-[calc(100vh-8.5rem)] gap-4 lg:grid-cols-[280px_1fr]">
      <Card className="hidden min-h-0 flex-col lg:flex">
        <div className="p-3">
          <Button
            variant="primary"
            className="w-full"
            icon={<MessageSquarePlus className="size-4" />}
            onClick={() => {
              setActive(null);
              setMessages([]);
              taRef.current?.focus();
            }}
          >
            Yeni konuşma
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {convs.loading ? (
            <div className="space-y-2 p-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-10" />)}</div>
          ) : (
            convs.data?.map((c) => (
              <div key={c.id} className={cn("group flex items-center rounded-[var(--radius-control)] transition-colors", active === c.id ? "bg-accent-soft" : "hover:bg-surface-hover")}>
                <button className="min-w-0 flex-1 px-3 py-2.5 text-left" onClick={() => setActive(c.id)}>
                  <div className={cn("truncate text-sm", active === c.id ? "font-medium text-accent-text" : "text-ink-1")}>{c.title}</div>
                  <div className="text-[11px] text-ink-3">{relTime(c.updatedAt)}</div>
                </button>
                <button
                  className="mr-1 hidden rounded-md p-1.5 text-ink-3 group-hover:block hover:text-danger"
                  aria-label="Konuşmayı sil"
                  onClick={async () => {
                    await api(`/stores/${store.id}/ai/conversations/${c.id}`, { method: "DELETE" });
                    if (active === c.id) {
                      setActive(null);
                      setMessages([]);
                    }
                    void convs.mutate();
                  }}
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </Card>

      <Card className="flex min-h-0 flex-col overflow-hidden">
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 md:px-8">
          {!aiReady && (
            <div className="mx-auto mb-6 max-w-2xl">
              <Notice tone="warning" title="AI servisi yapılandırılmamış">
                Asistan, Claude API anahtarı (ANTHROPIC_API_KEY) sunucuya eklendiğinde çalışır. Diğer bütün analizler AI olmadan da çalışmaya devam eder.
              </Notice>
            </div>
          )}
          {!messages.length && !streaming ? (
            <div className="mx-auto flex max-w-2xl flex-col items-center pt-6 text-center">
              <span className="grid size-14 place-items-center rounded-2xl bg-gradient-to-br from-accent to-accent-2 text-white shadow-[0_12px_30px_-12px_var(--accent)]">
                <Sparkles className="size-6" />
              </span>
              <h1 className="mt-4 font-display text-2xl font-semibold tracking-tight text-ink-1">PriceWatch AI</h1>
              <p className="mt-2 max-w-md text-sm text-ink-3">Mağazanızın gerçek verilerini, rakip hareketlerini ve geçmiş kararlarınızı kullanarak yanıt verir. Kalıcı tercihlerinizi söylediğinizde hafızasına kaydeder.</p>
              <div className="mt-8 grid w-full gap-2 sm:grid-cols-2">
                {SUGGESTIONS.map((s) => (
                  <button key={s} disabled={!aiReady} onClick={() => send(s)} className="rounded-[var(--radius-inner)] border border-line bg-surface-2 px-4 py-3 text-left text-sm text-ink-2 transition hover:border-line-strong hover:bg-surface-hover hover:text-ink-1 disabled:opacity-50">
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl space-y-6">
              {conv.loading && <Skeleton className="h-24" />}
              {messages.map((m) =>
                m.role === "user" ? (
                  <div key={m.id} className="flex justify-end">
                    <div className="max-w-[85%] rounded-[var(--radius-inner)] rounded-br-md bg-accent-solid px-4 py-2.5 text-sm whitespace-pre-wrap text-on-accent">{m.text.replace(/\n\n\(Bağlam:[^)]*\)/g, "")}</div>
                  </div>
                ) : (
                  <div key={m.id} className="flex gap-3">
                    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-gradient-to-br from-accent to-accent-2 text-white">
                      <Bot className="size-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      {m.toolCalls.length > 0 && (
                        <div className="mb-2 flex flex-wrap gap-1.5">
                          {m.toolCalls.map((t, i) => (
                            <Badge key={i} icon={<Database className="size-3" />}>
                              {t.summary ?? t.name}
                            </Badge>
                          ))}
                        </div>
                      )}
                      <div className="rounded-[var(--radius-inner)] rounded-tl-md border border-line bg-surface-1 px-4 py-3">
                        <Markdown text={m.text} />
                      </div>
                      <div className="mt-1.5 flex items-center gap-1 text-xs text-ink-3">
                        <span>{m.meta.model ? `${m.meta.model} · ` : ""}{dateTime(m.createdAt)}</span>
                        <Tooltip content="Kopyala">
                          <button className="rounded p-1 hover:text-ink-1" aria-label="Kopyala" onClick={() => void navigator.clipboard?.writeText(m.text)}>
                            <Copy className="size-3.5" />
                          </button>
                        </Tooltip>
                        <Tooltip content="Öneriyi Aksiyon Merkezi'ne kaydet">
                          <button className="rounded p-1 hover:text-ink-1" aria-label="Görev olarak kaydet" onClick={() => toTask(m)}>
                            <ListPlus className="size-3.5" />
                          </button>
                        </Tooltip>
                      </div>
                    </div>
                  </div>
                ),
              )}
              {streaming && <ThinkingIndicator steps={steps} />}
              <div ref={endRef} />
            </div>
          )}
        </div>
        <div className="border-t border-line bg-surface-2/60 p-3 md:p-4">
          <div className="mx-auto max-w-3xl">
            {(ctxProduct || ctxComp) && (
              <div className="mb-2 flex flex-wrap gap-1.5">
                {ctxProduct && (
                  <Badge tone="accent" icon={<PackageSearch className="size-3" />}>
                    {ctxProduct.name.slice(0, 40)}
                    <button onClick={() => setCtxProduct(null)} aria-label="Ürün bağlamını kaldır">
                      <X className="size-3" />
                    </button>
                  </Badge>
                )}
                {ctxComp && (
                  <Badge tone="accent" icon={<Swords className="size-3" />}>
                    {ctxComp.name}
                    <button onClick={() => setCtxComp(null)} aria-label="Rakip bağlamını kaldır">
                      <X className="size-3" />
                    </button>
                  </Badge>
                )}
              </div>
            )}
            <form
              className="flex items-end gap-2 rounded-[var(--radius-inner)] border border-line bg-surface-1 p-2 shadow-[var(--shadow-sm)] focus-within:border-accent focus-within:shadow-[0_0_0_3px_var(--ring)]"
              onSubmit={(e) => {
                e.preventDefault();
                void send(input);
              }}
            >
              <Dropdown
                align="left"
                width="w-80"
                trigger={() => (
                  <Button type="button" size="icon" variant="ghost" aria-label="Ürün ya da rakip seç">
                    <PackageSearch className="size-4" />
                  </Button>
                )}
              >
                {(close) => (
                  <div className="space-y-2 p-1">
                    <Input autoFocus placeholder="Ürün ara…" value={pq} onChange={(e) => setPq(e.target.value)} />
                    <div className="max-h-40 overflow-y-auto">
                      {products.data?.items.map((p) => (
                        <MenuItem key={p.id} icon={<PackageSearch />} onClick={() => (setCtxProduct(p), close())}>
                          {p.name}
                        </MenuItem>
                      ))}
                    </div>
                    <div className="border-t border-line pt-2 text-[11px] font-medium tracking-wide text-ink-3 uppercase">Rakip</div>
                    <div className="max-h-40 overflow-y-auto">
                      {comps.data?.map((c) => (
                        <MenuItem key={c.id} icon={<Swords />} onClick={() => (setCtxComp(c), close())}>
                          {c.name}
                        </MenuItem>
                      ))}
                    </div>
                  </div>
                )}
              </Dropdown>
              <textarea
                ref={taRef}
                value={input}
                disabled={!aiReady}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void send(input);
                  }
                }}
                rows={1}
                placeholder={aiReady ? "Mağazanız ya da rakipleriniz hakkında bir şey sorun…" : "AI servisi yapılandırılmamış"}
                className="max-h-40 min-h-10 flex-1 resize-none bg-transparent px-2 py-2 text-sm text-ink-1 outline-none placeholder:text-ink-3"
              />
              <Button type="submit" variant="primary" size="icon" disabled={!input.trim() || streaming || !aiReady} aria-label="Gönder">
                <ArrowUp className="size-4" />
              </Button>
            </form>
            <p className="mt-2 text-center text-[11px] text-ink-3">AI yanıtları mağaza verilerinize dayanır; kaynak ve güven seviyesi yanıtın sonunda belirtilir. Öneriler siz onaylamadan uygulanmaz.</p>
          </div>
        </div>
      </Card>
    </div>
  );
}
