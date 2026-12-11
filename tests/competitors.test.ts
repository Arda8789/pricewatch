import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "@/server/db";
import { campaigns, competitorProducts, competitors, marketEvents, productMatches, reviews, storeProducts } from "@/server/db/schema";
import { extractCampaignSignals, extractProduct, parsePrice } from "@/server/competitors/extract";
import { isPrivateIp, parseRobots, robotsAllows } from "@/server/competitors/fetcher";
import { addProductUrl, analyzeCompetitor, createCompetitor, discoverProducts, scanCompetitor } from "@/server/competitors/service";
import { decideMatch, runMatching, scorePair } from "@/server/matching/engine";
import { pricePositions, priceHistorySeries, recommendPrice } from "@/server/pricing/analytics";
import { ean13 } from "./fakes/ideasoft";
import { FakeShop } from "./fakes/shop";
import { makeStore, makeUser, resetDb } from "./helpers";

process.env.CRAWL_MIN_DELAY_MS = "0";
let shop: FakeShop;

beforeAll(async () => {
  shop = await new FakeShop().start();
});
afterAll(async () => shop.stop());

async function seedStore() {
  const { session, user } = await makeUser();
  const store = await makeStore(session.orgIds[0]);
  const prods = [
    { name: "Bosch GSR 18V-55 Akülü Vidalama Matkabı", brand: "Bosch", sku: "06019H5200", barcode: ean13("406572902001"), price: 5000, cost: 3500 },
    { name: "Makita HP1630 Darbeli Matkap 710W", brand: "Makita", sku: "HP1630", barcode: ean13("008859290001"), price: 2400, cost: 1700 },
    { name: "Stanley Kombine Pense 180mm", brand: "Stanley", sku: "STHT0-74454", barcode: null, price: 300, cost: null },
  ];
  const ids: string[] = [];
  for (const [i, p] of prods.entries()) {
    const [r] = await db()
      .insert(storeProducts)
      .values({ storeId: store.id, externalId: 100 + i, name: p.name, brandName: p.brand, sku: p.sku, barcode: p.barcode, price: p.price, salePrice: p.price, buyingPrice: p.cost, currency: "TRY", inStock: true, status: "active" })
      .returning();
    ids.push(r.id);
  }
  return { store, user, ids, prods };
}

beforeEach(async () => {
  await resetDb();
  shop.items.clear();
  shop.blockAll = false;
  shop.add({ slug: "bosch-gsr-18v-55-vidalama", name: "Bosch Professional GSR 18V-55 Akülü Vidalama", brand: "Bosch", gtin: ean13("406572902001"), price: 4700, listPrice: 5200, inStock: true, rating: 4.5, reviews: 12 });
  shop.add({ slug: "makita-hp1630-darbeli-matkap", name: "Makita HP1630 Darbeli Matkap 710 W", brand: "Makita", price: 2600, inStock: true, format: "microdata" });
  shop.add({ slug: "stanley-kombine-pense-200mm", name: "Stanley Kombine Pense 200mm", brand: "Stanley", price: 280, inStock: true });
  shop.add({ slug: "alakasiz-bahce-hortumu", name: "Bahçe Hortumu 20m", brand: "Gardena", price: 400, inStock: true, format: "none" });
});

describe("ayrıştırıcılar", () => {
  it("Türkçe ve İngilizce fiyat biçimleri", () => {
    expect(parsePrice("1.299,90 TL")).toBe(1299.9);
    expect(parsePrice("1,299.90")).toBe(1299.9);
    expect(parsePrice("1.299")).toBe(1299);
    expect(parsePrice("249,5")).toBe(249.5);
    expect(parsePrice("0")).toBeNull();
  });
  it("robots.txt kuralları", () => {
    const r = parseRobots("User-agent: *\nDisallow: /hesap/\nAllow: /hesap/acik\nCrawl-delay: 5\n\nUser-agent: PriceWatchBot\nDisallow: /urun/gizli");
    expect(robotsAllows(r, "/urun/gizli-x")).toBe(false);
    expect(robotsAllows(r, "/hesap/x")).toBe(true); // özel grup seçildi, * grubu uygulanmaz
    const star = parseRobots("User-agent: *\nDisallow: /hesap/\nAllow: /hesap/acik\nCrawl-delay: 5");
    expect(robotsAllows(star, "/hesap/x")).toBe(false);
    expect(robotsAllows(star, "/hesap/acik")).toBe(true);
    expect(star.crawlDelay).toBe(5);
  });
  it("özel IP adresleri engellenir", () => {
    expect(isPrivateIp("10.1.2.3")).toBe(true);
    expect(isPrivateIp("192.168.1.1")).toBe(true);
    expect(isPrivateIp("169.254.169.254")).toBe(true);
    expect(isPrivateIp("8.8.8.8")).toBe(false);
  });
  it("JSON-LD ürün, liste fiyatı ve kampanya işaretleri", () => {
    const html = `<html><script type="application/ld+json">{"@graph":[{"@type":"Product","name":"X","brand":{"name":"B"},"gtin13":"4065729020015","offers":{"@type":"AggregateOffer","lowPrice":"99.90","offerCount":3,"priceCurrency":"TL","offers":[{"@type":"Offer","price":"99.90","seller":{"name":"S1"},"availability":"InStock"},{"@type":"Offer","price":"120","seller":{"name":"S2"},"availability":"OutOfStock"}]}}]}</script><body>Kargo bedava! 3 al 2 öde</body></html>`;
    const p = extractProduct(html, "https://x.com/urun/x");
    expect(p.found).toBe(true);
    expect(p.price).toBe(99.9);
    expect(p.currency).toBe("TRY");
    expect(p.offers.length).toBe(2);
    expect(p.offerCount).toBe(3);
    expect(p.inStock).toBe(true);
    const sig = extractCampaignSignals(html).map((s) => s.type);
    expect(sig).toContain("free_shipping");
    expect(sig).toContain("bundle");
  });
});

describe("eşleştirme puanı", () => {
  const own = { id: "a", name: "Bosch GSR 18V-55 Akülü Vidalama", sku: "06019H5200", barcode: ean13("406572902001"), brandName: "Bosch", salePrice: 5000 };
  it("aynı barkod çok yüksek güven", () => {
    const s = scorePair(own, { id: "b", title: "Bosch vidalama", sku: null, mpn: null, gtin: ean13("406572902001"), brand: "Bosch", price: 4900 });
    expect(s.confidence).toBeGreaterThanOrEqual(95);
    expect(s.method).toBe("barcode");
  });
  it("farklı teknik değer ve farklı model düşük güven", () => {
    const s = scorePair(own, { id: "b", title: "Bosch GSR 12V-15 Akülü Vidalama", sku: null, mpn: null, gtin: null, brand: "Bosch", price: 3000 });
    expect(s.confidence).toBeLessThan(60);
  });
  it("farklı marka düşük güven", () => {
    const s = scorePair(own, { id: "b", title: "Makita GSR 18V-55 Akülü Vidalama", sku: null, mpn: null, gtin: null, brand: "Makita", price: 5000 });
    expect(s.confidence).toBeLessThan(60);
  });
});

describe("rakip akışı", () => {
  it("analiz → keşif → tarama → eşleştirme → fiyat konumu", async () => {
    const { store, user, ids } = await seedStore();
    const c = await createCompetitor(store.id, { website: shop.origin, groupLabel: "Doğrudan rakip" });
    const a = await analyzeCompetitor(store.id, c.id);
    expect(a.status).toBe("active");
    const comp = await db().query.competitors.findFirst({ where: eq(competitors.id, c.id) });
    expect(comp?.name).toBe("Rakip Yapı");
    expect((comp?.siteProfile as Record<string, unknown>).structuredData).toBeTruthy();

    const d = await discoverProducts(store.id, c.id);
    expect(d.added).toBeGreaterThanOrEqual(3);
    const tracked = await db().select().from(competitorProducts).where(eq(competitorProducts.competitorId, c.id));
    // Katalogla ilgisiz ürün yalnızca kota boş kaldığı için alınır; eşleştirmede elenir
    expect(tracked.length).toBe(4);

    const scan = await scanCompetitor(store.id, c.id);
    expect(scan.checked).toBe(tracked.length);
    const bosch = await db().query.competitorProducts.findFirst({ where: and(eq(competitorProducts.competitorId, c.id), eq(competitorProducts.price, 4700)) });
    expect(bosch?.listPrice).toBe(5200);
    expect(bosch?.gtin).toBe(ean13("406572902001"));
    expect((await db().select().from(reviews).where(eq(reviews.source, "competitor"))).length).toBeGreaterThan(0);
    const camps = await db().select().from(campaigns).where(eq(campaigns.competitorId, c.id));
    expect(camps.some((x) => x.type === "free_shipping")).toBe(true);
    expect(camps.some((x) => x.type === "discount")).toBe(true);

    const m = await runMatching(store.id);
    expect(m.suggested).toBeGreaterThanOrEqual(2);
    const matches = await db().select().from(productMatches).where(eq(productMatches.storeId, store.id));
    const boschMatch = matches.find((x) => x.storeProductId === ids[0]);
    expect(boschMatch?.method).toBe("barcode");
    expect(boschMatch?.confidence).toBeGreaterThanOrEqual(95);
    // 180mm ile 200mm pense yüksek güvenle eşleşmemeli
    expect(matches.some((x) => x.competitorProductId === tracked.find((t) => t.url.includes("bahce-hortumu"))?.id)).toBe(false);
    const pense = matches.find((x) => x.storeProductId === ids[2]);
    expect(pense ? pense.confidence : 0).toBeLessThan(80);

    const pos = await pricePositions(store.id);
    const bp = pos.items.find((x) => x.productId === ids[0])!;
    expect(bp.position).toBe("expensive");
    expect(bp.minPrice).toBe(4700);
    expect(bp.diffPct).toBeCloseTo(6.4, 0);
    const rec = await recommendPrice(store.id, ids[0]);
    expect(rec?.action).toBe("lower");
    expect(rec!.suggestedPrice!).toBeLessThan(5000);
    expect(rec!.suggestedPrice!).toBeGreaterThanOrEqual(rec!.floorPrice!);

    // Fiyat değişimi → hareket ve geçmiş
    shop.items.get("bosch-gsr-18v-55-vidalama")!.price = 4500;
    shop.items.get("makita-hp1630-darbeli-matkap")!.inStock = false;
    shop.homepageBanner = "Yeni sezon";
    await scanCompetitor(store.id, c.id);
    const ev = await db().select().from(marketEvents).where(eq(marketEvents.storeId, store.id));
    expect(ev.some((e) => e.type === "price_drop" && e.newValue === "4500")).toBe(true);
    expect(ev.some((e) => e.type === "stock_out")).toBe(true);
    expect(ev.some((e) => e.type === "campaign_end")).toBe(true);
    const series = await priceHistorySeries(store.id, ids[0], "30d");
    const compSeries = series.series.find((s) => s.kind === "competitor");
    expect(compSeries?.points.map((p) => p.price)).toEqual([4700, 4500]);

    // Kullanıcı reddederse yeniden önerilmez
    await decideMatch(store.id, boschMatch!.id, user.id, "rejected");
    await runMatching(store.id);
    const again = await db().query.productMatches.findFirst({ where: eq(productMatches.id, boschMatch!.id) });
    expect(again?.status).toBe("rejected");
    expect((await pricePositions(store.id)).items.find((x) => x.productId === ids[0])).toBeUndefined();
  });

  it("robots.txt engeli ve bot koruması dürüstçe raporlanır", async () => {
    const { store } = await seedStore();
    shop.robots = "User-agent: *\nDisallow: /\n";
    const c = await createCompetitor(store.id, { website: shop.origin });
    const a = await analyzeCompetitor(store.id, c.id);
    expect(a.status).toBe("blocked");
    shop.robots = "User-agent: *\nDisallow: /hesap/\n";
  });

  it("elle ürün adresi eklenir; başka alan adı reddedilir; pazaryeri kataloğu taranmaz", async () => {
    const { store } = await seedStore();
    const c = await createCompetitor(store.id, { website: shop.origin });
    const row = await addProductUrl(store.id, c.id, `${shop.origin}/urun/stanley-kombine-pense-200mm`);
    expect(row.url).toContain("stanley");
    await expect(addProductUrl(store.id, c.id, "https://baska-site.com/urun/x")).rejects.toThrow(/ait değil/);
    const t = await createCompetitor(store.id, { presetKey: "trendyol" });
    expect(t.kind).toBe("marketplace");
    expect(t.accessNote).toMatch(/Resmi API/);
    const disc = await discoverProducts(store.id, t.id);
    expect(disc.added).toBe(0);
  });
});
