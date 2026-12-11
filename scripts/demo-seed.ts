/**
 * Demo / QA verisi: uygulamanın GERÇEK veri akışını sahte servislerle çalıştırır.
 *   npm run demo:seed
 * - Sahte IdeaSoft (tests/fakes/ideasoft.ts) üzerinden OAuth + ürün senkronu
 * - Üç sahte rakip site (tests/fakes/shop.ts) üzerinden analiz, keşif, tarama
 * - Fiyat değişimleri için taramalar birkaç kez tekrarlanır; geçmiş kayıtları grafiklerin dolması için geriye kaydırılır.
 * Mağaza adı "Demo Hırdavat (örnek veri)"; gerçek bir mağaza gibi sunulmaz. Kullanıcı: demo@pricewatch.local / demo-parola-123
 * Gerçek IdeaSoft'a ya da internete istek gitmez.
 */
process.env.ALLOW_PRIVATE_HOSTS = "1";
process.env.IDEASOFT_SCHEME = "http";
process.env.CRAWL_MIN_DELAY_MS = "0";
process.env.IDEASOFT_MAX_RPM = "100000";

import { and, eq, sql } from "drizzle-orm";
import { db, closeDb } from "../src/server/db";
import { aiMemory, competitors, marketEvents, priceHistory, productMatches, stores, users } from "../src/server/db/schema";
import { registerUser } from "../src/server/auth";
import { completeConnection, startConnection } from "../src/server/integrations/connection";
import { runProductSync } from "../src/server/sync/productSync";
import { analyzeCompetitor, createCompetitor, discoverProducts, scanCompetitor } from "../src/server/competitors/service";
import { decideMatch, runMatching } from "../src/server/matching/engine";
import { generateInsights, dailyFacts, ruleSummaryText, saveDailySummary } from "../src/server/analysis/insights";
import { classifyPendingReviews } from "../src/server/analysis/content";
import { createReport, fillReport } from "../src/server/reports/generate";
import { createTask } from "../src/server/tasks";
import { FakeIdeasoft, ean13 } from "../tests/fakes/ideasoft";
import { FakeShop } from "../tests/fakes/shop";

const BASE = [
  ["Bosch", "GSR 18V-55 Akülü Vidalama Matkabı 2x2.0Ah", 4890, "Vidalama Makineleri"],
  ["Bosch", "GSB 13 RE Darbeli Matkap 600W", 1890, "Matkaplar"],
  ["Bosch", "GWS 750-125 Avuç Taşlama 750W", 1650, "Taşlama Makineleri"],
  ["Bosch", "GBH 2-26 DRE Kırıcı Delici 800W", 5450, "Matkaplar"],
  ["Bosch", "GLM 50-27 C Lazer Metre", 4290, "Ölçüm Aletleri"],
  ["Bosch", "PSB 500 RE Darbeli Matkap 500W", 1390, "Matkaplar"],
  ["Makita", "DF333DWAE Akülü Vidalama 12V", 3650, "Vidalama Makineleri"],
  ["Makita", "HP1630 Darbeli Matkap 710W", 2290, "Matkaplar"],
  ["Makita", "GA5030R Avuç Taşlama 720W 125mm", 1790, "Taşlama Makineleri"],
  ["Makita", "HR2470 Kırıcı Delici 780W", 5190, "Matkaplar"],
  ["Makita", "DTD153Z Akülü Darbeli Tornavida 18V", 3990, "Vidalama Makineleri"],
  ["Dewalt", "DCD796D2 Akülü Darbeli Matkap 18V", 7490, "Vidalama Makineleri"],
  ["Dewalt", "DWE4157 Avuç Taşlama 900W 125mm", 2190, "Taşlama Makineleri"],
  ["Dewalt", "DCF887N Akülü Darbeli Somun Sıkma 18V", 4990, "Vidalama Makineleri"],
  ["Stanley", "STHT0-74454 Kombine Pense 180mm", 349, "El Aletleri"],
  ["Stanley", "0-65-014 Tornavida Seti 6 Parça", 289, "El Aletleri"],
  ["Stanley", "STHT0-33511 Şerit Metre 5m", 219, "Ölçüm Aletleri"],
  ["Einhell", "TC-AG 125 Avuç Taşlama 850W", 1190, "Taşlama Makineleri"],
  ["Einhell", "TE-CD 18/40 Li Akülü Vidalama 18V", 2690, "Vidalama Makineleri"],
  ["Black+Decker", "BDCD12 Akülü Vidalama 12V", 1590, "Vidalama Makineleri"],
  ["Bosch", "GST 700 Dekupaj Testere 500W", 2450, "Testereler"],
  ["Makita", "M4301 Dekupaj Testere 450W", 1990, "Testereler"],
  ["Bosch", "GKS 190 Daire Testere 1400W", 4350, "Testereler"],
  ["Dewalt", "DWE560 Daire Testere 1350W", 4790, "Testereler"],
] as const;

type Item = { slug: string; name: string; brand: string; gtin: string; price: number; cat: string };

async function main() {
  const fake = await new FakeIdeasoft().start();
  fake.categories = [
    { id: 1, name: "Elektrikli El Aletleri", slug: "elektrikli", parent: null, status: 1 },
    { id: 11, name: "Matkaplar", slug: "matkaplar", parent: { id: 1 }, status: 1 },
    { id: 12, name: "Vidalama Makineleri", slug: "vidalama", parent: { id: 1 }, status: 1 },
    { id: 13, name: "Taşlama Makineleri", slug: "taslama", parent: { id: 1 }, status: 1 },
    { id: 14, name: "Testereler", slug: "testereler", parent: { id: 1 }, status: 1 },
    { id: 2, name: "El Aletleri", slug: "el-aletleri", parent: null, status: 1 },
    { id: 3, name: "Ölçüm Aletleri", slug: "olcum", parent: null, status: 1 },
  ];
  const catId = (n: string) => (fake.categories.find((c) => c.name === n)?.id as number) ?? 1;
  const brandsList = [...new Set(BASE.map((b) => b[0]))];
  fake.brands = brandsList.map((b, i) => ({ id: i + 1, name: b, slug: b.toLowerCase() }));
  const items: Item[] = BASE.map((b, i) => ({ slug: `${b[0]}-${b[1]}`.toLowerCase().replace(/[^a-z0-9]+/g, "-"), name: `${b[0]} ${b[1]}`, brand: b[0], gtin: ean13(`86900${String(1000 + i).padStart(7, "0")}`), price: b[2], cat: b[3] }));
  items.forEach((it, i) => {
    const id = 2000 + i;
    fake.products.set(id, {
      id,
      name: it.name,
      slug: it.slug,
      sku: `UP-${1000 + i}`,
      barcode: it.gtin,
      stockAmount: i % 9 === 4 ? 0 : 3 + (i % 12),
      price1: it.price,
      currency: { id: 1, abbr: "TL" },
      discount: i % 6 === 0 ? 8 : 0,
      discountType: 1,
      buyingPrice: Math.round(it.price * (0.62 + (i % 5) * 0.03)),
      taxIncluded: 1,
      tax: 20,
      status: 1,
      brand: { id: brandsList.indexOf(it.brand as (typeof brandsList)[number]) + 1, name: it.brand },
      categories: [{ id: catId(it.cat) }],
      images: [{ id: i, sortOrder: 1, originalUrl: "", thumbUrl: "" }].filter(() => false),
      pageTitle: i % 3 === 0 ? "" : `${it.name} | Demo Hırdavat`,
      metaDescription: i % 4 === 0 ? "" : `${it.name} uygun fiyat ve hızlı kargo ile.`,
      detail: { id: i, details: i % 5 === 0 ? "<p>Kısa açıklama.</p>" : `<p>${it.name} profesyonel kullanım için tasarlanmıştır. ${"Dayanıklı gövde, ergonomik tutuş ve yüksek performans sunar. ".repeat(8)}</p>` },
      createdAt: "2026-06-01 10:00:00",
      updatedAt: "2026-11-01 10:00:00",
      children: [],
    });
  });
  fake.comments = [
    { id: 1, title: "Çok memnunum", content: "Ürün sağlam, kargo hızlıydı, tavsiye ederim", rank: 5, status: 1, product: { id: 2000 }, createdAt: "2026-11-20 10:00:00" },
    { id: 2, title: "Geç geldi", content: "Kargo çok geç geldi, paket ezikti", rank: 2, status: 1, product: { id: 2001 }, createdAt: "2026-11-25 10:00:00" },
    { id: 3, title: "İdare eder", content: "Fiyatına göre iyi", rank: 3, status: 1, product: { id: 2007 }, createdAt: "2026-11-28 10:00:00" },
    { id: 4, title: "Teslimat sorunlu", content: "Kargo gecikti ve müşteri hizmetleri cevap vermedi", rank: 1, status: 1, product: { id: 2011 }, createdAt: "2026-12-01 10:00:00" },
    { id: 5, title: "Harika", content: "Kaliteli ürün, orijinal", rank: 5, status: 1, product: { id: 2004 }, createdAt: "2026-12-02 10:00:00" },
  ];

  // Rakipler: benzer kataloglar, farklı fiyatlar
  const shops = [await new FakeShop().start(), await new FakeShop().start(), await new FakeShop().start()];
  const profiles = [
    { factor: [0.95, 1.08], take: (i: number) => i % 4 !== 3, gtinShare: 0.7, banner: "Tüm siparişlerde ücretsiz kargo! Sepette %10 indirim fırsatı" },
    { factor: [0.9, 1.02], take: (i: number) => i % 3 !== 1, gtinShare: 0.4, banner: "Kış kampanyası: seçili ürünlerde 3 al 2 öde" },
    { factor: [1.0, 1.15], take: (i: number) => i % 2 === 0, gtinShare: 0.2, banner: "Hoş geldiniz" },
  ];
  shops.forEach((sh, si) => {
    const pr = profiles[si];
    sh.homepageBanner = pr.banner;
    items.forEach((it, i) => {
      if (!pr.take(i)) return;
      const f = pr.factor[0] + ((i * 7 + si * 3) % 10) / 10 * (pr.factor[1] - pr.factor[0]);
      const price = Math.round(it.price * f);
      sh.add({ slug: it.slug, name: si === 2 ? it.name.replace(/(\d+)W/, "$1 W") : it.name, brand: it.brand, gtin: (i * 13 + si) % 10 < pr.gtinShare * 10 ? it.gtin : undefined, price, listPrice: i % 5 === si ? Math.round(price * 1.15) : undefined, inStock: (i + si) % 11 !== 0, rating: 3.8 + ((i + si) % 12) / 10, reviews: 5 + ((i * 3) % 40), format: si === 1 && i % 4 === 0 ? "microdata" : "jsonld" });
    });
    // rakipte olup mağazada olmayan ürünler
    for (const extra of ["Bosch GSR 12V-15 Akülü Vidalama 12V", "Makita DHP482Z Akülü Darbeli Matkap 18V", "Dewalt DCG405N Akülü Avuç Taşlama 18V", "Stanley FatMax Su Terazisi 60cm"]) {
      if ((extra.length + si) % 2) sh.add({ slug: extra.toLowerCase().replace(/[^a-z0-9]+/g, "-"), name: extra, brand: extra.split(" ")[0], price: 1500 + extra.length * 40, inStock: true, rating: 4.4, reviews: 12 });
    }
  });

  // Kullanıcı ve mağaza
  const email = "demo@pricewatch.local";
  let user = await db().query.users.findFirst({ where: eq(users.email, email) });
  if (user) {
    console.log("Demo kullanıcı zaten var; demo mağazası yeniden kuruluyor.");
  } else {
    user = await registerUser({ name: "Demo Kullanıcı", email, password: "demo-parola-123", organization: "Demo İşletme" });
  }
  const { memberships } = await import("../src/server/db/schema");
  const m = await db().query.memberships.findFirst({ where: eq(memberships.userId, user.id) });
  await db().delete(stores).where(and(eq(stores.orgId, m!.orgId), eq(stores.domain, "demo-hirdavat.test")));
  const [store] = await db()
    .insert(stores)
    .values({ orgId: m!.orgId, name: "Demo Hırdavat (örnek veri)", domain: "demo-hirdavat.test", settings: { pricingStrategy: "balanced", minMarginPct: 12, targetMarginPct: 25, scanIntervalHours: 12, syncIntervalHours: 6 } })
    .returning();

  const { authorizeUrl } = await startConnection({ storeId: store.id, userId: user.id, apiHost: fake.host, clientId: "cid_test", clientSecret: "secret_test" });
  const loc = new URL((await fetch(authorizeUrl, { redirect: "manual" })).headers.get("location")!);
  await completeConnection({ state: loc.searchParams.get("state")!, code: loc.searchParams.get("code")!, userId: user.id });
  const stats = await runProductSync(store.id, "full");
  console.log("Senkron:", stats.created, "ürün");

  const comps = [];
  for (const [i, sh] of shops.entries()) {
    const c = await createCompetitor(store.id, { website: sh.origin, name: ["Yapı Market Pro", "Hırdavatçım", "Usta Aletleri"][i], groupLabel: i === 2 ? "Dolaylı rakip" : "Doğrudan rakip" });
    await analyzeCompetitor(store.id, c.id);
    await discoverProducts(store.id, c.id, { maxNew: 40 });
    comps.push({ c, sh });
  }
  await createCompetitor(store.id, { presetKey: "trendyol" });
  await createCompetitor(store.id, { presetKey: "akakce" });

  // Zaman içinde fiyat hareketi: 6 tur tarama, her turda bazı fiyatlar değişir
  const rounds = 6;
  for (let r = 0; r < rounds; r++) {
    for (const { c, sh } of comps) {
      if (r > 0) {
        let k = 0;
        for (const it of sh.items.values()) {
          k++;
          if ((k + r) % 5 === 0) it.price = Math.round(it.price * (r % 2 ? 0.96 : 1.04));
          if ((k + r) % 13 === 0) it.inStock = !it.inStock;
        }
        if (r === 3) sh.homepageBanner = sh.homepageBanner.includes("ücretsiz") ? "Efsane Cuma: sepette %15 indirim" : sh.homepageBanner;
      }
      await scanCompetitor(store.id, c.id, { limit: 200 });
    }
    // Bu turdaki kayıtları geriye kaydır (grafikler için): tur başına ~5 gün
    const shift = (rounds - 1 - r) * 5;
    if (shift > 0) {
      await db().execute(sql`update price_history set recorded_at = recorded_at - (${String(shift)} || ' days')::interval where store_id = ${store.id} and recorded_at > now() - interval '1 minute'`);
      await db().execute(sql`update market_events set occurred_at = occurred_at - (${String(shift)} || ' days')::interval + (random() * interval '20 hours') where store_id = ${store.id} and occurred_at > now() - interval '1 minute'`);
      await db().execute(sql`update campaigns set started_at = started_at - (${String(shift)} || ' days')::interval, last_seen_at = last_seen_at - (${String(shift)} || ' days')::interval where store_id = ${store.id} and started_at > now() - interval '1 minute'`);
    }
    if (r === 0) await runMatching(store.id);
  }
  // Mağazanın kendi fiyat geçmişini de kaydır (ilk kayıt 25 gün önce)
  await db().execute(sql`update price_history set recorded_at = recorded_at - interval '25 days' where store_id = ${store.id} and store_product_id is not null`);
  await db().update(competitors).set({ lastScanAt: new Date() }).where(eq(competitors.storeId, store.id));

  const mt = await runMatching(store.id);
  // Barkodla eşleşenlerin bir kısmını kullanıcı onaylamış gibi işaretle
  const ms = await db().select().from(productMatches).where(and(eq(productMatches.storeId, store.id), eq(productMatches.method, "barcode")));
  for (const x of ms.slice(0, Math.ceil(ms.length / 2))) await decideMatch(store.id, x.id, user.id, "confirmed");
  console.log("Eşleştirme:", mt);

  await classifyPendingReviews(store.id);
  // Puan geçmişi için birkaç anlık görüntü (geriye kaydırılmış)
  for (let d = 4; d >= 0; d--) {
    await generateInsights(store.id);
    if (d > 0) await db().execute(sql`update score_snapshots set created_at = created_at - (${String(d * 6)} || ' days')::interval, overall = greatest(0, overall - ${d * 2}) where store_id = ${store.id} and created_at > now() - interval '1 minute'`);
  }
  const facts = await dailyFacts(store.id);
  await saveDailySummary(store.id, ruleSummaryText(facts), facts, "rules");
  await db().insert(aiMemory).values({ storeId: store.id, kind: "preference", content: "Kârlılık benim için her zaman en düşük fiyattan daha önemli.", source: "user", importance: 4 });
  await createTask(store.id, { title: "Ücretsiz kargo eşiğini rakiplerle karşılaştır", description: "Yapı Market Pro ücretsiz kargo kampanyası başlattı.", category: "campaign", priority: 2, period: "weekly" }, { source: "ai", userId: user.id });
  const rep = await createReport(store.id, "weekly_competition", user.id);
  await fillReport(rep.id);

  const ev = await db().select({ n: sql<number>`count(*)::int` }).from(marketEvents).where(eq(marketEvents.storeId, store.id));
  const ph = await db().select({ n: sql<number>`count(*)::int` }).from(priceHistory).where(eq(priceHistory.storeId, store.id));
  console.log(`Hazır: ${ev[0].n} piyasa hareketi, ${ph[0].n} fiyat kaydı.`);
  console.log("Giriş: demo@pricewatch.local / demo-parola-123");
  await fake.stop();
  for (const s of shops) await s.stop();
  await closeDb();
}

main().catch(async (e) => {
  console.error(e);
  await closeDb();
  process.exit(1);
});
