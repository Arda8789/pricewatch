import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { dispatch } from "@/server/api";
import { db } from "@/server/db";
import { aiMemory, storeProducts, tasks } from "@/server/db/schema";
import { resetEnvCache } from "@/server/env";
import { resetRateLimits } from "@/server/lib/ratelimit";
import { FakeAnthropic } from "./fakes/anthropic";
import { resetDb } from "./helpers";

type Client = { cookie: string; csrf: string };
async function call(c: Client | null, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (c) {
    headers.cookie = c.cookie;
    headers["x-csrf-token"] = c.csrf;
  }
  const res = await dispatch(new Request(`http://localhost:3999/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), path.split("?")[0]);
  const text = await res.text();
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* SSE ya da metin */
  }
  return { status: res.status, data, headers: res.headers };
}
async function register(email: string): Promise<Client> {
  const r = await call(null, "POST", "/auth/register", { name: "Deneme Kullanıcı", email, password: "cok-gizli-parola" });
  expect(r.status).toBe(201);
  const cookie = r.headers.get("set-cookie")!.split(";")[0];
  return { cookie, csrf: r.data.csrfToken };
}

let ai: FakeAnthropic;
beforeAll(async () => {
  ai = await new FakeAnthropic().start();
});
afterAll(async () => ai.stop());
beforeEach(async () => {
  await resetDb();
  resetRateLimits();
  process.env.ANTHROPIC_API_KEY = "";
  process.env.AI_BASE_URL = "";
  resetEnvCache();
});

describe("kimlik ve güvenlik", () => {
  it("kayıt, giriş, hatalı parola, oturum bilgisi", async () => {
    await register("a@test.local");
    const bad = await call(null, "POST", "/auth/login", { email: "a@test.local", password: "yanlis-parola" });
    expect(bad.status).toBe(401);
    const ok = await call(null, "POST", "/auth/login", { email: "a@test.local", password: "cok-gizli-parola" });
    expect(ok.status).toBe(200);
    const c = { cookie: ok.headers.get("set-cookie")!.split(";")[0], csrf: ok.data.csrfToken };
    const me = await call(c, "GET", "/auth/me");
    expect(me.data.user.email).toBe("a@test.local");
    expect(me.data.features.ai).toBe(false);
    expect(JSON.stringify(me.data)).not.toMatch(/passwordHash|password_hash/);
    const dup = await call(null, "POST", "/auth/register", { name: "X Y", email: "a@test.local", password: "cok-gizli-parola" });
    expect(dup.status).toBe(409);
    const weak = await call(null, "POST", "/auth/register", { name: "X Y", email: "b@test.local", password: "kisa" });
    expect(weak.status).toBe(400);
  });

  it("CSRF belirteci olmadan değiştiren istek reddedilir", async () => {
    const c = await register("c@test.local");
    const r = await call({ cookie: c.cookie, csrf: "yanlis" }, "POST", "/stores", { name: "Mağaza", domain: "magaza.com" });
    expect(r.status).toBe(403);
    const anon = await call(null, "GET", "/stores");
    expect(anon.status).toBe(401);
  });

  it("tenant izolasyonu: başka kullanıcının mağazasına hiçbir uçtan erişilemez", async () => {
    const a = await register("owner@test.local");
    const b = await register("intruder@test.local");
    const s = await call(a, "POST", "/stores", { name: "UstaPazar Test", domain: "https://www.UstaPazar.test/" });
    expect(s.status).toBe(201);
    expect(s.data.domain).toBe("ustapazar.test");
    const id = s.data.id;
    await db().insert(storeProducts).values({ storeId: id, externalId: 1, name: "Gizli ürün", status: "active" });
    for (const p of [`/stores/${id}`, `/stores/${id}/products`, `/stores/${id}/overview`, `/stores/${id}/competitors`, `/stores/${id}/ai/memory`, `/stores/${id}/reports`, `/stores/${id}/notifications`]) {
      const r = await call(b, "GET", p);
      expect(r.status, p).toBe(404);
    }
    const w = await call(b, "POST", `/stores/${id}/competitors`, { website: "https://rakip.com" });
    expect(w.status).toBe(404);
    const own = await call(a, "GET", `/stores/${id}/products`);
    expect(own.data.total).toBe(1);
  });

  it("AI anahtarı yoksa AI uçları açıkça yapılandırılmadığını söyler", async () => {
    const a = await register("noai@test.local");
    const s = await call(a, "POST", "/stores", { name: "Mağaza", domain: "m.com" });
    const conv = await call(a, "POST", `/stores/${s.data.id}/ai/conversations`, {});
    const r = await call(a, "POST", `/stores/${s.data.id}/ai/conversations/${conv.data.id}/messages`, { message: "Merhaba" });
    expect(r.status).toBe(400);
    expect(r.data.error).toMatch(/ANTHROPIC_API_KEY/);
  });
});

describe("AI asistanı", () => {
  it("araçlarla gerçek mağaza verisine erişir, hafızaya yazar, görev önerir", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-test";
    process.env.AI_BASE_URL = ai.url;
    resetEnvCache();
    const a = await register("ai@test.local");
    const s = await call(a, "POST", "/stores", { name: "AI Mağaza", domain: "ai.com" });
    const sid = s.data.id;
    await db().insert(storeProducts).values({ storeId: sid, externalId: 7, name: "Bosch Matkap", status: "active", salePrice: 100, price: 100, inStock: true });
    let step = 0;
    ai.responder = (r) => {
      step++;
      const last = r.body.messages[r.body.messages.length - 1];
      if (step === 1)
        return {
          stop_reason: "tool_use",
          content: [
            { type: "text", text: "Mağazanıza bakıyorum." },
            { type: "tool_use", id: "tu_1", name: "get_store_overview", input: {} },
            { type: "tool_use", id: "tu_2", name: "save_memory", input: { kind: "preference", content: "Kârlılık en düşük fiyattan daha önemli." } },
            { type: "tool_use", id: "tu_3", name: "create_action_task", input: { title: "Fiyatları gözden geçir", description: "Test", category: "price", priority: 2 } },
          ],
        };
      const results = last.content.filter((b: any) => b.type === "tool_result");
      const overview = JSON.parse(results.find((x: any) => x.tool_use_id === "tu_1").content);
      return { stop_reason: "end_turn", content: [{ type: "text", text: `Aktif ürün sayısı: ${overview.products.active.count}. Kaynak: mağaza verisi · Güven: yüksek` }] };
    };
    const conv = await call(a, "POST", `/stores/${sid}/ai/conversations`, {});
    const r = await call(a, "POST", `/stores/${sid}/ai/conversations/${conv.data.id}/messages`, { message: "Benim için kârlılık her zaman en düşük fiyattan daha önemli. Mağazamın durumu ne?" });
    expect(r.status).toBe(200);
    const events = (r.data as string).split("\n\n").filter(Boolean).map((l) => JSON.parse(l.replace(/^data: /, "")));
    expect(events.some((e) => e.type === "tool" && e.name === "get_store_overview")).toBe(true);
    const text = events.find((e) => e.type === "text").text;
    expect(text).toContain("Aktif ürün sayısı: 1");
    // İstek: model, uyarlamalı düşünme, araçlar, yedek model; sistem talimatı önbellekli
    const req0 = ai.requests[0].body;
    expect(req0.model).toBe("claude-opus-5-5");
    expect(req0.thinking).toEqual({ type: "adaptive" });
    expect(req0.fallbacks).toBe("default");
    expect(req0.tools.map((t: any) => t.name)).toContain("compare_product_prices");
    expect(req0.system[0].cache_control).toEqual({ type: "ephemeral" });
    expect(String(ai.requests[0].headers["anthropic-beta"])).toContain("server-side-fallback-2026-07-01");
    // Hafıza ve görev
    const mem = await db().select().from(aiMemory).where(eq(aiMemory.storeId, sid));
    expect(mem.some((m) => m.content.includes("Kârlılık"))).toBe(true);
    const t = await db().select().from(tasks).where(eq(tasks.storeId, sid));
    expect(t[0].status).toBe("suggested");
    // Sonraki konuşmada hafıza sistem talimatına girer ve önceki tur aynen geri gönderilir
    step = 1;
    ai.responder = () => ({ stop_reason: "end_turn", content: [{ type: "text", text: "Tamam." }] });
    await call(a, "POST", `/stores/${sid}/ai/conversations/${conv.data.id}/messages`, { message: "Teşekkürler" });
    const last = ai.requests[ai.requests.length - 1].body;
    expect(JSON.stringify(last.system)).toContain("Kârlılık en düşük fiyattan daha önemli");
    expect(last.messages.length).toBe(5); // kullanıcı, asistan(tool_use), tool_result, asistan(metin), yeni kullanıcı
    // Başka mağazanın hafızası bu mağazaya sızmaz
    const other = await call(a, "POST", "/stores", { name: "Diğer", domain: "diger.com" });
    const mem2 = await call(a, "GET", `/stores/${other.data.id}/ai/memory`);
    expect(mem2.data.items.length).toBe(0);
  });
});
