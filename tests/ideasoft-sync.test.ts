import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { priceHistory, productEvents, productVariants, reviews, storeIntegrations, storeProducts, stores } from "@/server/db/schema";
import { completeConnection, startConnection, storeApi } from "@/server/integrations/connection";
import { ideasoft, ideasoftSalePrice, normalizeProduct } from "@/server/integrations/ideasoft/adapter";
import { applyFx, fxOf } from "@/server/pricing/fx";
import { runProductSync, runProductSyncStep, type SyncResume } from "@/server/sync/productSync";
import { hmacSha256Base64 } from "@/server/lib/crypto";
import { FakeIdeasoft } from "./fakes/ideasoft";
import { makeStore, makeUser, resetDb } from "./helpers";

let fake: FakeIdeasoft;

async function connect(f: FakeIdeasoft) {
  const { user, session } = await makeUser();
  const store = await makeStore(session.orgIds[0]);
  const { authorizeUrl } = await startConnection({ storeId: store.id, userId: user.id, apiHost: f.host, clientId: "cid_test", clientSecret: "secret_test" });
  // Tarayıcının yaptığı gibi yetki sayfasına gidip yönlendirmeden code ve state'i al
  const r = await fetch(authorizeUrl, { redirect: "manual" });
  const loc = new URL(r.headers.get("location")!);
  await completeConnection({ state: loc.searchParams.get("state")!, code: loc.searchParams.get("code")!, userId: user.id });
  return { user, session, store };
}

beforeAll(async () => {
  fake = await new FakeIdeasoft().start();
});
afterAll(async () => fake.stop());
beforeEach(async () => {
  await resetDb();
  fake.products.clear();
  fake.seedCatalog(250, { withVariants: true });
});

describe("IdeaSoft dönüştürme", () => {
  it("indirim tipine göre satış fiyatı", () => {
    expect(ideasoftSalePrice(100, 10, 1)).toBe(90);
    expect(ideasoftSalePrice(440, 326.7, 0)).toBe(326.7); // "Fiyat" tipinde değer indirimli fiyatın kendisi
    expect(ideasoftSalePrice(100, 0, 0)).toBe(100);
    expect(ideasoftSalePrice(14.29, 15.5, 0)).toBe(15.5); // "Fiyat" tipinde girilen değer her zaman satış fiyatıdır (UstaPazar örneği)
  });
  it("ürün kaydını ortak modele çevirir; bilinmeyen alanları uydurmaz", () => {
    const p = normalizeProduct(
      { id: 5, name: "X", price1: 200, discount: 0, discountType: 1, buyingPrice: 0, currency: { abbr: "TL" }, status: 1, slug: "x", images: [{ originalUrl: "//cdn/x.jpg" }] },
      { domain: "magaza.com", apiHost: "magaza.com" },
    );
    expect(p.buyingPrice).toBeNull();
    expect(p.currency).toBe("TRY");
    expect(p.stockAmount).toBeNull();
    expect(p.inStock).toBeNull();
    expect(p.url).toBe("https://magaza.com/urun/x");
    expect(p.images[0].url).toBe("https://cdn/x.jpg");
  });
  it("webhook imzası doğrulanır", () => {
    const body = JSON.stringify({ "product/update": { id: 5 }, domain: "a.myideasoft.com" });
    const sig = hmacSha256Base64(body, "secret_test");
    expect(ideasoft.verifyWebhook(body, sig, "secret_test")).toBe(true);
    expect(ideasoft.verifyWebhook(body + " ", sig, "secret_test")).toBe(false);
    expect(ideasoft.parseWebhook(JSON.parse(body))).toEqual({ topic: "product/update", entityId: 5, domain: "a.myideasoft.com" });
  });
});

describe("OAuth ve senkron", () => {
  it("bağlanır, tokenları şifreli saklar ve state'i tek kullanımlık tutar", async () => {
    const { store, user } = await connect(fake);
    const integ = await db().query.storeIntegrations.findFirst({ where: eq(storeIntegrations.storeId, store.id) });
    expect(integ?.status).toBe("connected");
    expect(integ?.accessTokenEnc).toMatch(/^v1:/);
    expect(integ?.accessTokenEnc).not.toContain("at_");
    expect((await db().query.stores.findFirst({ where: eq(stores.id, store.id) }))?.status).toBe("connected");
    await expect(completeConnection({ state: "uydurma", code: "x", userId: user.id })).rejects.toThrow(/Güvenlik/);
  });

  it("süre sınırlı senkron sayfa sayfa kaldığı yerden sürer ve sonunda tam senkronla aynı sonucu verir", async () => {
    const { store } = await connect(fake);
    let resume: SyncResume | undefined;
    let steps = 0;
    for (;;) {
      const r = await runProductSyncStep(store.id, "full", undefined, undefined, { deadline: Date.now() - 1, resume });
      steps++;
      if (!r.partial) {
        expect(r.created).toBe(250);
        expect(r.initialImport).toBe(true);
        expect(r.deleted).toBe(0);
        break;
      }
      resume = r.resume;
      expect(steps).toBeLessThan(10);
    }
    expect(steps).toBe(3); // 250 ürün / sayfa başına 100
    const count = await db().select({ n: sql<number>`count(*)::int` }).from(storeProducts).where(eq(storeProducts.storeId, store.id));
    expect(count[0].n).toBe(250);
    const integ = await db().query.storeIntegrations.findFirst({ where: eq(storeIntegrations.storeId, store.id) });
    expect(integ?.lastFullSyncAt).toBeTruthy();
  });

  it("Euro fiyatları sabit kurla TL'ye çevirir; indirimli fiyatı esas alır; kur değişince yeniden hesaplar", async () => {
    const p = fake.products.get(1001)!;
    Object.assign(p, { price1: 14.29, discount: 15.5, discountType: 0, currency: { id: 3, abbr: "EUR", label: "EUR" }, taxIncluded: 1, tax: 20 });
    const q = fake.products.get(1002)!;
    Object.assign(q, { price1: 10, discount: 0, discountType: 1, currency: { id: 3, abbr: "EUR", label: "EUR" }, taxIncluded: 0, tax: 20 });
    const { store } = await connect(fake);
    await db().update(stores).set({ settings: { fxRates: { EUR: 55 } } }).where(eq(stores.id, store.id));
    await runProductSync(store.id, "full");
    const row = (ext: number) => db().query.storeProducts.findFirst({ where: and(eq(storeProducts.storeId, store.id), eq(storeProducts.externalId, ext)) });
    const a = await row(1001);
    expect(a?.salePrice).toBe(852.5); // 15,5 € × 55 — vitrindeki fiyat
    expect(a?.price).toBe(785.95);
    expect(a?.currency).toBe("TRY");
    expect(a?.sourceCurrency).toBe("EUR");
    expect(a?.sourceSalePrice).toBe(15.5);
    const b = await row(1002);
    expect(b?.salePrice).toBe(660); // KDV hariç: 10 × 55 × 1,20
    // TL ürünler değişmez
    expect((await row(1003))?.currency).toBe("TRY");
    // kur değişimi
    const s = await db().query.stores.findFirst({ where: eq(stores.id, store.id) });
    await db().update(stores).set({ settings: { fxRates: { EUR: 50 } } }).where(eq(stores.id, store.id));
    const r = await applyFx(store.id, fxOf({ ...s!, settings: { fxRates: { EUR: 50 } } }));
    expect(r.repriced).toBe(2);
    expect((await row(1001))?.salePrice).toBe(775);
    // ikinci senkron: fiyat değişikliği sayılmaz
    const st = await runProductSync(store.id, "full");
    expect(st.priceChanges).toBe(0);
  });

  it("ilk tam senkron bütün sayfaları çeker, varyantları ve yorumları kaydeder", async () => {
    const { store } = await connect(fake);
    const progress: string[] = [];
    const stats = await runProductSync(store.id, "full", async (p) => {
      if (p.step) progress.push(p.step);
    });
    expect(stats.mode).toBe("full");
    expect(stats.created).toBe(250);
    expect(stats.initialImport).toBe(true);
    const count = await db().select({ n: sql<number>`count(*)::int` }).from(storeProducts).where(eq(storeProducts.storeId, store.id));
    expect(count[0].n).toBe(250);
    expect(progress).toContain("products");
    // sayfalama: limit 100 → 3 sayfa ürün isteği
    expect(fake.requests.filter((r) => r.path.startsWith("/admin-api/products?")).length).toBeGreaterThanOrEqual(3);
    const v = await db().select().from(productVariants).where(eq(productVariants.storeId, store.id));
    expect(v.length).toBe(1);
    const p5 = await db().query.storeProducts.findFirst({ where: and(eq(storeProducts.storeId, store.id), eq(storeProducts.externalId, 1005)) });
    expect(p5?.salePrice).toBeCloseTo(p5!.price! * 0.9, 1);
    expect((await db().select().from(reviews)).length).toBe(2);
    // ilk içe aktarımda "yeni ürün" olayı yok
    expect((await db().select().from(productEvents).where(eq(productEvents.type, "created"))).length).toBe(0);
  });

  it("artımlı senkron fiyat/stok değişimini geçmişe yazar, tam senkron silineni bulur", async () => {
    const { store } = await connect(fake);
    await runProductSync(store.id, "full");
    fake.touch(1010, { price1: 9999 });
    fake.touch(1011, { stockAmount: 0 });
    const stats = await runProductSync(store.id, "incremental");
    expect(stats.mode).toBe("incremental");
    expect(stats.priceChanges).toBe(1);
    expect(stats.stockChanges).toBeGreaterThanOrEqual(1);
    const p = await db().query.storeProducts.findFirst({ where: and(eq(storeProducts.storeId, store.id), eq(storeProducts.externalId, 1010)) });
    const hist = await db().select().from(priceHistory).where(eq(priceHistory.storeProductId, p!.id));
    expect(hist.length).toBe(2);
    expect(hist.map((h) => h.listPrice)).toContain(9999);
    expect(hist.map((h) => h.price)).toContain(8999.1); // %10 indirimli satış fiyatı

    fake.products.delete(1020);
    fake.products.set(5000, { ...fake.products.get(1021)!, id: 5000, sku: "NEW-1", name: "Yeni Ürün" });
    const full = await runProductSync(store.id, "full");
    expect(full.deleted).toBe(1);
    expect(full.created).toBe(1);
    const created = await db().select().from(productEvents).where(eq(productEvents.type, "created"));
    expect(created.length).toBe(1);
  });

  it("süresi dolan token yenilenir ve refresh token döner; reddedilirse bağlantı kopar", async () => {
    const { store } = await connect(fake);
    // access token'ın süresini doldur
    await db().update(storeIntegrations).set({ tokenExpiresAt: new Date(Date.now() - 1000) }).where(eq(storeIntegrations.storeId, store.id));
    const before = new Set(fake.refreshTokens);
    const api = await storeApi(store.id);
    expect(await api.countProducts()).toBe(250);
    const issued = [...fake.refreshTokens].filter((t) => !before.has(t));
    expect(issued.length).toBe(1); // yeni refresh token verildi
    expect(fake.refreshTokens.size).toBe(before.size); // eskisi geçersiz kılındı (rotasyon)

    // IdeaSoft refresh token'ı reddederse
    fake.refreshTokens.clear();
    await db().update(storeIntegrations).set({ tokenExpiresAt: new Date(Date.now() - 1000) }).where(eq(storeIntegrations.storeId, store.id));
    await expect(api.countProducts()).rejects.toThrow();
    const s = await db().query.stores.findFirst({ where: eq(stores.id, store.id) });
    expect(s?.status).toBe("disconnected");
  });

  it("gerekli izin yoksa senkron açık bir hata verir; 429'da bekleyip devam eder", async () => {
    const limited = await new FakeIdeasoft({ rateLimitEvery: 4 }).start();
    limited.seedCatalog(120);
    const { store } = await connect(limited);
    const stats = await runProductSync(store.id, "full");
    expect(stats.created).toBe(120);
    expect(limited.requests.length).toBeGreaterThan(8);
    await limited.stop();

    await resetDb();
    const denied = await new FakeIdeasoft({ denyScopes: ["product_read"] }).start();
    denied.seedCatalog(5);
    const c = await connect(denied);
    await expect(runProductSync(c.store.id, "full")).rejects.toThrow(/izin/);
    await denied.stop();
  });
});
