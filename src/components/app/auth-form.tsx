"use client";
import { ArrowRight, Lock, Mail, Store, User } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Button, Field, Input, Notice } from "@/components/ui";
import { api, setCsrf } from "@/lib/api";
import { Logo } from "./bits";
import { Galaxy } from "./galaxy";

function Form({ mode }: { mode: "login" | "register" }) {
  const router = useRouter();
  const sp = useSearchParams();
  const [f, setF] = useState({ name: "", email: "", password: "", organization: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ csrfToken: string }>(mode === "login" ? "/auth/login" : "/auth/register", { method: "POST", body: mode === "login" ? { email: f.email, password: f.password } : f });
      setCsrf(r.csrfToken);
      const next = sp.get("next");
      window.location.href = mode === "register" ? "/setup" : next && next.startsWith("/") && !next.startsWith("//") ? next : "/overview";
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      {error && <Notice tone="danger">{error}</Notice>}
      {mode === "register" && (
        <>
          <Field label="Adınız" htmlFor="name">
            <Input id="name" icon={<User className="size-4" />} required minLength={2} autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Ad Soyad" />
          </Field>
          <Field label="İşletme adı" hint="İsteğe bağlı" htmlFor="org">
            <Input id="org" icon={<Store className="size-4" />} autoComplete="organization" value={f.organization} onChange={(e) => setF({ ...f, organization: e.target.value })} placeholder="Ör. UstaPazar" />
          </Field>
        </>
      )}
      <Field label="E-posta" htmlFor="email">
        <Input id="email" type="email" icon={<Mail className="size-4" />} required autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="ornek@magaza.com" />
      </Field>
      <Field label="Parola" hint={mode === "register" ? "En az 10 karakter" : undefined} htmlFor="password">
        <Input id="password" type="password" icon={<Lock className="size-4" />} required minLength={mode === "register" ? 10 : 1} autoComplete={mode === "login" ? "current-password" : "new-password"} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} placeholder="Parolanız" />
      </Field>
      <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy} icon={!busy ? undefined : undefined}>
        {mode === "login" ? "Giriş yap" : "Hesap oluştur"}
        {!busy && <ArrowRight className="size-4" />}
      </Button>
      <p className="text-center text-sm text-ink-3">
        {mode === "login" ? (
          <>
            Hesabınız yok mu?{" "}
            <Link href="/register" className="font-medium text-accent-text hover:underline">
              Kayıt olun
            </Link>
          </>
        ) : (
          <>
            Zaten hesabınız var mı?{" "}
            <Link href="/login" className="font-medium text-accent-text hover:underline">
              Giriş yapın
            </Link>
          </>
        )}
      </p>
      <button type="button" hidden onClick={() => router.refresh()} />
    </form>
  );
}

export function AuthScreen({ mode }: { mode: "login" | "register" }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      <div className="relative hidden overflow-hidden bg-[linear-gradient(150deg,#0b0c22,#171452_60%,#0e1440)] lg:block">
        <Galaxy className="absolute inset-x-0 top-[6%] h-[52%]" variant="hero" />
        <div className="relative flex h-full flex-col justify-between p-12 text-white">
          <div className="flex items-center gap-2.5">
            <Logo compact />
            <span className="font-display text-lg font-semibold">PriceWatch</span>
          </div>
          <div className="max-w-md">
            <h2 className="font-display text-4xl leading-tight font-semibold tracking-tight">Rakiplerinizi tanıyın, bir adım önde olun.</h2>
            <p className="mt-4 text-[15px] leading-relaxed text-white/70">Fiyat, ürün, kampanya ve müşteri deneyimi istihbaratını tek yerde toplayan, mağazanıza özel yapay zekâ danışmanı.</p>
          </div>
          <p className="text-xs text-white/45">IdeaSoft mağazaları için · Veriler mağazanıza özel ve izole saklanır</p>
        </div>
      </div>
      <div className="flex items-center justify-center p-6">
        <div className="w-full max-w-sm animate-fade-up">
          <div className="mb-8 lg:hidden">
            <Logo />
          </div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-ink-1">{mode === "login" ? "Tekrar hoş geldiniz" : "PriceWatch'a başlayın"}</h1>
          <p className="mt-1.5 mb-7 text-sm text-ink-3">{mode === "login" ? "Mağazanızın rekabet durumuna bakmak için giriş yapın." : "Hesabınızı oluşturun, ardından IdeaSoft mağazanızı bağlayın."}</p>
          <Suspense>
            <Form mode={mode} />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
