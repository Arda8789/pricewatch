/**
 * Rakip yönetimi ve tarama motoru.
 * Akış: rakip eklenir → site analizi (robots, altyapı, site haritası, örnek ürün sayfası) → ürün keşfi
 * (site haritasındaki ürün adresleri mağaza kataloğuyla benzerliğe göre seçilir) → periyodik tarama
 * (fiyat, stok, kampanya, yorum, SEO) → değişiklikler `market_events` olarak kaydedilir.
 */
import crypto from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db } from "../db";
import { campaigns, competitorProducts, competitors, marketEvents, priceHistory, productOffers, reviews, seoSnapshots, stockHistory, storeProducts } from "../db/schema";
import { badRequest, conflict, notFound } from "../lib/errors";
import { log } from "../lib/logger";
import { fold, hostOf, modelTokens, normalizeDomain, tokens } from "../lib/text";
import { pctDiff, round } from "../lib/stats";
import { assertPublicUrl, getRobots, politeFetch, robotsAllows } from "./fetcher";
import {
  detectPlatform,
  extractCampaignSignals,
  extractLinks,
  extractLogo,
  extractProduct,
  extractSeo,
  extractSiteName,
  looksLikeProductUrl,
  parseSitemap,
  type ExtractedProduct,
} from "./extract";
import { presetByKey } from "./presets";

export type Competitor = typeof competitors.$inferSelect;
export type CompetitorProduct = typeof competitorProducts.$inferSelect;
type Progress = (message: string, pct?: number) => Promise<void>;
const noop: Progress = async () => {};

export async function createCompetitor(storeId: string, input: { website?: string; name?: string; presetKey?: string; groupLabel?: string; notes?: string }) {
  const preset = input.presetKey ? presetByKey(input.presetKey) : null;
  if (input.presetKey && !preset) throw badRequest("Bilinmeyen hazır platform.");
  let website = (preset?.website ?? input.website ?? "").trim();
  if (!website) throw badRequest("Web sitesi adresi gerekli.");
  if (!/^https?:\/\//i.test(website)) website = "https://" + website;
  let url: URL;
  try {
    url = await assertPublicUrl(website);
  } catch (e) {
    throw badRequest(`Adres geçersiz: ${(e as Error).message}`);
  }
  const domain = normalizeDomain(url.host);
  if (!/^[a-z0-9.-]+\.[a-z]{2,}(:\d+)?$/.test(domain) && !domain.startsWith("127.0.0.1")) throw badRequest("Geçerli bir alan adı girin (ör. ornek-magaza.com).");
  const exists = await db().query.competitors.findFirst({ where: and(eq(competitors.storeId, storeId), eq(competitors.domain, domain)) });
  if (exists) throw conflict("Bu rakip zaten ekli.");
  const [c] = await db()
    .insert(competitors)
    .values({
      storeId,
      name: input.name?.trim() || preset?.name || domain,
      website: `${url.protocol}//${url.host}`,
      domain,
      kind: preset?.kind ?? "store",
      presetKey: preset?.key ?? null,
      groupLabel: input.groupLabel?.trim() || null,
      notes: input.notes?.trim() || null,
      accessNote: preset?.accessNote ?? null,
      status: "pending",
    })
    .returning();
  return c;
}

export async function getCompetitor(storeId: string, id: string) {
  const c = await db().query.competitors.findFirst({ where: and(eq(competitors.storeId, storeId), eq(competitors.id, id)) });
  if (!c) throw notFound("Rakip bulunamadı.");
  return c;
}

/** Site analizi: erişim, altyapı, site haritası, ürün sayfalarında yapılandırılmış veri olup olmadığı. */
export async function analyzeCompetitor(storeId: string, competitorId: string, progress: Progress = noop) {
  const c = await getCompetitor(storeId, competitorId);
  const profile: Record<string, unknown> = { analyzedAt: new Date().toISOString() };
  await progress("robots.txt kontrol ediliyor", 10);
  const { rules, status: robotsStatus } = await getRobots(c.website);
  profile.robotsStatus = robotsStatus;
  profile.sitemaps = rules.sitemaps.slice(0, 20);
  profile.crawlDelay = rules.crawlDelay;
  const homeAllowed = robotsAllows(rules, "/");
  profile.homepageAllowed = homeAllowed;

  if (c.kind !== "store") {
    // Pazaryeri / karşılaştırma sitesi: katalog taranmaz; yalnızca eklenen ürün sayfaları okunur.
    const productPathsAllowed = ["/urun/", "/p/", "/product/", "/dp/", "/-p-"].some((p) => robotsAllows(rules, p));
    profile.mode = "manual_urls";
    profile.productPathsAllowed = productPathsAllowed;
    await db()
      .update(competitors)
      .set({
        siteProfile: profile,
        status: productPathsAllowed ? "active" : "limited",
        accessNote: (c.accessNote ?? "") + (productPathsAllowed ? "" : " robots.txt ürün sayfalarının otomatik okunmasını kısıtlıyor."),
        lastError: null,
      })
      .where(eq(competitors.id, c.id));
    return { status: productPathsAllowed ? "active" : "limited", profile };
  }

  if (!homeAllowed) {
    await db()
      .update(competitors)
      .set({ siteProfile: profile, status: "blocked", accessNote: "Sitenin robots.txt dosyası otomatik okumaya izin vermiyor. Bu site takip edilemez.", lastError: null })
      .where(eq(competitors.id, c.id));
    return { status: "blocked", profile };
  }
  await progress("Ana sayfa inceleniyor", 25);
  const home = await politeFetch(c.website + "/");
  if (!home.ok) {
    await db()
      .update(competitors)
      .set({ siteProfile: profile, status: home.blockedBy ? "blocked" : "error", lastError: home.error || `HTTP ${home.status}` })
      .where(eq(competitors.id, c.id));
    return { status: "error", profile, error: home.error };
  }
  profile.platform = detectPlatform(home.body);
  const siteName = extractSiteName(home.body);
  const logo = extractLogo(home.body, home.url);
  const homeSeo = extractSeo(home.body);
  profile.homeSeo = homeSeo;
  await db().insert(seoSnapshots).values({ storeId, subjectType: "competitor_site", competitorId: c.id, url: home.url, data: { ...homeSeo }, score: null });
  await recordHomepageCampaigns(storeId, c, home.body, home.url);

  await progress("Site haritası ve ürün sayfaları aranıyor", 45);
  const candidates = await collectProductUrls(c, rules.sitemaps, home.body, home.url, 3000);
  profile.productUrlCount = candidates.length;
  profile.urlSource = candidates.length ? (rules.sitemaps.length || candidates.length > 50 ? "sitemap" : "links") : "none";

  await progress("Örnek ürün sayfaları okunuyor", 70);
  let extractable = 0;
  let sampled = 0;
  let source: string | null = null;
  for (const u of candidates.slice(0, 3)) {
    const r = await politeFetch(u);
    sampled++;
    if (!r.ok) continue;
    const ex = extractProduct(r.body, r.url);
    if (ex.found && ex.price) {
      extractable++;
      source = ex.source;
    }
  }
  profile.sampled = sampled;
  profile.extractable = extractable;
  profile.structuredData = source;
  const status = extractable ? "active" : candidates.length ? "limited" : "limited";
  const note = extractable
    ? `Ürün sayfaları yapılandırılmış veri (${source}) içeriyor; fiyat, stok ve ürün bilgileri takip edilebilir.`
    : candidates.length
      ? "Ürün sayfaları bulundu ancak sayfalarda yapılandırılmış fiyat bilgisi okunamadı. Fiyat takibi sınırlı olabilir."
      : "Site haritasında ya da ana sayfada ürün sayfası bulunamadı. Ürün adreslerini elle ekleyebilirsiniz.";
  await db()
    .update(competitors)
    .set({
      siteProfile: profile,
      status,
      accessNote: note,
      lastError: null,
      logoUrl: logo ?? c.logoUrl,
      name: c.name === c.domain && siteName ? siteName.slice(0, 80) : c.name,
    })
    .where(eq(competitors.id, c.id));
  await progress("Analiz tamamlandı", 100);
  return { status, profile };
}

async function collectProductUrls(c: Competitor, robotsSitemaps: string[], homeHtml: string, homeUrl: string, max: number): Promise<string[]> {
  const out = new Set<string>();
  const sameSite = (u: string) => hostOf(u) === c.domain || hostOf(u).endsWith("." + c.domain) || hostOf(u) === hostOf(c.website);
  const queue = [...robotsSitemaps];
  if (!queue.length) queue.push(`${c.website}/sitemap.xml`);
  const seen = new Set<string>();
  // Ürün site haritaları önce okunur
  while (queue.length && seen.size < 12 && out.size < max) {
    queue.sort((a, b) => Number(/product|urun/i.test(b)) - Number(/product|urun/i.test(a)));
    const sm = queue.shift()!;
    if (seen.has(sm)) continue;
    seen.add(sm);
    const r = await politeFetch(sm);
    if (!r.ok) continue;
    const { urls, sitemaps } = parseSitemap(r.body);
    for (const s of sitemaps) if (!seen.has(s) && sameSite(s)) queue.push(s);
    for (const u of urls) if (sameSite(u) && looksLikeProductUrl(u)) out.add(u);
  }
  if (out.size < 5) {
    for (const u of extractLinks(homeHtml, homeUrl)) if (sameSite(u) && looksLikeProductUrl(u) && !/\?/.test(u)) out.add(u);
  }
  return [...out].slice(0, max);
}

/** Mağaza kataloğundaki ürünlere benzeyen rakip ürün adreslerini takibe alır. */
export async function discoverProducts(storeId: string, competitorId: string, opts: { maxNew?: number } = {}, progress: Progress = noop) {
  const c = await getCompetitor(storeId, competitorId);
  if (c.kind !== "store") return { added: 0, note: "Pazaryeri ve karşılaştırma sitelerinde katalog taranmaz; ürün adreslerini elle ekleyin." };
  if (c.status === "blocked") return { added: 0, note: "Site otomatik okumaya kapalı." };
  const maxNew = opts.maxNew ?? 60;
  await progress("Ürün adresleri toplanıyor", 10);
  const { rules } = await getRobots(c.website);
  const home = await politeFetch(c.website + "/");
  const urls = await collectProductUrls(c, rules.sitemaps, home.ok ? home.body : "", home.url, 5000);
  const tracked = new Set((await db().select({ url: competitorProducts.url }).from(competitorProducts).where(eq(competitorProducts.competitorId, c.id))).map((r) => r.url));
  const own = await db()
    .select({ name: storeProducts.name, brand: storeProducts.brandName })
    .from(storeProducts)
    .where(and(eq(storeProducts.storeId, storeId), ne(storeProducts.status, "deleted")))
    .limit(20000);
  // Mağaza kataloğundaki ayırt edici kelimeler: marka ve model kodları en güçlü sinyal
  const weight = new Map<string, number>();
  for (const p of own) {
    for (const t of tokens(p.name)) if (t.length > 2) weight.set(t, (weight.get(t) ?? 0) + 1);
    for (const m of modelTokens(p.name)) weight.set(m, (weight.get(m) ?? 0) + 5);
    if (p.brand) weight.set(fold(p.brand), (weight.get(fold(p.brand)) ?? 0) + 3);
  }
  const scored = urls
    .filter((u) => !tracked.has(u) && robotsAllows(rules, new URL(u).pathname))
    .map((u) => {
      const slug = fold(decodeURIComponent(new URL(u).pathname).replace(/[-_/]+/g, " "));
      const ts = tokens(slug);
      let score = 0;
      for (const t of ts) score += Math.min(10, weight.get(t) ?? 0);
      for (const m of modelTokens(slug)) score += weight.has(m) ? 25 : 0;
      return { u, score };
    })
    .sort((a, b) => b.score - a.score);
  // Önce kataloğa benzeyen adresler; adreslerde ürün adı geçmeyen sitelerde (ör. /urun-1234) kalan kota
  // benzerlik puanı olmayan ürün adresleriyle doldurulur. Eşleşmeyenler eşleştirme motorunda elenir.
  const matched = scored.filter((x) => x.score > 0);
  const filler = scored.filter((x) => x.score === 0).slice(0, Math.max(0, maxNew - matched.length));
  const picked = [...matched.slice(0, maxNew), ...filler];
  if (picked.length) {
    await db()
      .insert(competitorProducts)
      .values(picked.map((s) => ({ storeId, competitorId: c.id, url: s.u, status: "active" })))
      .onConflictDoNothing();
  }
  await progress(`${picked.length} ürün takibe alındı`, 100);
  return { added: picked.length, candidates: urls.length };
}

export async function addProductUrl(storeId: string, competitorId: string, rawUrl: string) {
  const c = await getCompetitor(storeId, competitorId);
  let u: URL;
  try {
    u = await assertPublicUrl(rawUrl.trim());
  } catch (e) {
    throw badRequest(`Adres geçersiz: ${(e as Error).message}`);
  }
  const h = normalizeDomain(u.host);
  if (h !== c.domain && !h.endsWith("." + c.domain)) throw badRequest(`Bu adres ${c.domain} sitesine ait değil.`);
  u.hash = "";
  const [row] = await db()
    .insert(competitorProducts)
    .values({ storeId, competitorId: c.id, url: u.toString(), status: "active" })
    .onConflictDoNothing()
    .returning();
  if (!row) throw conflict("Bu ürün sayfası zaten takipte.");
  return row;
}

async function addEvent(e: typeof marketEvents.$inferInsert) {
  await db().insert(marketEvents).values(e);
}

/** Tek bir rakip ürün sayfasını okur, değişiklikleri kaydeder. */
export async function checkCompetitorProduct(cp: CompetitorProduct, c: Competitor): Promise<{ changed: boolean; error?: string }> {
  const r = await politeFetch(cp.url);
  const now = new Date();
  if (!r.ok) {
    const gone = r.status === 404 || r.status === 410;
    // İkinci kez bulunamazsa ürün "kaldırıldı" sayılır (geçici hatalarla karışmasın)
    const wasError = cp.status === "error" && /HTTP 40[4|0]|bulunamadı/.test(cp.lastError || "");
    const status = r.blockedBy ? "blocked" : gone && wasError ? "removed" : "error";
    await db()
      .update(competitorProducts)
      .set({ status, lastError: r.error || `HTTP ${r.status}${gone ? " (sayfa bulunamadı)" : ""}`, lastCheckedAt: now })
      .where(eq(competitorProducts.id, cp.id));
    if (status === "removed" && cp.status !== "removed") {
      await addEvent({ storeId: cp.storeId, competitorId: c.id, competitorProductId: cp.id, type: "product_removed", oldValue: cp.title, meta: { url: cp.url } });
    }
    return { changed: false, error: r.error || `HTTP ${r.status}` };
  }
  const ex = extractProduct(r.body, r.url);
  const seo = extractSeo(r.body);
  if (!ex.found) {
    await db()
      .update(competitorProducts)
      .set({ status: "error", lastError: "Sayfada yapılandırılmış ürün bilgisi bulunamadı.", lastCheckedAt: now, metaTitle: seo.title, metaDescription: seo.metaDescription, h1: seo.h1 })
      .where(eq(competitorProducts.id, cp.id));
    return { changed: false, error: "no_structured_data" };
  }
  const changed = await applyExtraction(cp, c, ex, seo, r.body);
  return { changed };
}

async function applyExtraction(cp: CompetitorProduct, c: Competitor, ex: ExtractedProduct, seo: ReturnType<typeof extractSeo>, html: string) {
  const now = new Date();
  const firstCheck = !cp.lastCheckedAt;
  let changed = false;
  const base = { storeId: cp.storeId, competitorId: c.id, competitorProductId: cp.id };

  if (ex.price !== null && (cp.price === null || Math.abs(cp.price - ex.price) >= 0.01)) {
    changed = true;
    await db().insert(priceHistory).values({ storeId: cp.storeId, competitorProductId: cp.id, price: ex.price, listPrice: ex.listPrice, currency: ex.currency });
    if (!firstCheck && cp.price !== null) {
      const d = pctDiff(ex.price, cp.price);
      if (d !== null && Math.abs(d) >= 0.5) {
        await addEvent({ ...base, type: d < 0 ? "price_drop" : "price_increase", oldValue: String(cp.price), newValue: String(ex.price), deltaPct: round(d, 2) });
      }
    }
  }
  if (ex.inStock !== null && cp.inStock !== ex.inStock) {
    changed = true;
    await db().insert(stockHistory).values({ storeId: cp.storeId, competitorProductId: cp.id, inStock: ex.inStock });
    if (!firstCheck && cp.inStock !== null) await addEvent({ ...base, type: ex.inStock ? "stock_in" : "stock_out" });
  }
  if (!firstCheck && ex.reviewCount !== null && cp.reviewCount !== null && ex.reviewCount > cp.reviewCount) {
    await addEvent({ ...base, type: "new_review", oldValue: String(cp.reviewCount), newValue: String(ex.reviewCount), meta: { rating: ex.rating } });
  }
  if (!firstCheck && ((cp.metaTitle && seo.title && cp.metaTitle !== seo.title) || (cp.metaDescription && seo.metaDescription && cp.metaDescription !== seo.metaDescription))) {
    await addEvent({ ...base, type: "seo_change", oldValue: cp.metaTitle, newValue: seo.title, meta: { metaDescription: seo.metaDescription } });
  }
  if (firstCheck && c.lastScanAt) {
    await addEvent({ ...base, type: "new_product", newValue: ex.title, meta: { price: ex.price } });
  }
  if (ex.offers.length) {
    await db().insert(productOffers).values(ex.offers.slice(0, 50).map((o) => ({ storeId: cp.storeId, competitorProductId: cp.id, sellerName: o.seller, price: o.price, currency: o.currency, inStock: o.inStock })));
  }
  for (const rv of ex.reviews) {
    await db()
      .insert(reviews)
      .values({ storeId: cp.storeId, source: "competitor", competitorProductId: cp.id, externalId: `${cp.id}:${rv.id}`.slice(0, 300), rating: rv.rating, content: rv.body, reviewedAt: rv.date ? new Date(rv.date) : null })
      .onConflictDoNothing();
  }
  // Ürün düzeyinde kampanya: üstü çizili fiyat (indirim) ve sayfadaki kampanya işaretleri
  const signals = extractCampaignSignals(html);
  const productCampaigns: { type: string; title: string; detail?: string; discountPct?: number | null }[] = [];
  if (ex.listPrice && ex.price && ex.listPrice > ex.price) {
    productCampaigns.push({ type: "discount", title: `%${Math.round((1 - ex.price / ex.listPrice) * 100)} indirim`, discountPct: round((1 - ex.price / ex.listPrice) * 100, 1), detail: `${ex.listPrice} → ${ex.price}` });
  }
  if (ex.freeShipping) productCampaigns.push({ type: "free_shipping", title: "Ücretsiz kargo" });
  for (const s of signals.filter((s) => s.type !== "free_shipping" || !ex.freeShipping)) productCampaigns.push({ type: s.type, title: s.text, discountPct: s.discountPct ?? null });
  await syncCampaigns(cp.storeId, c, cp.id, productCampaigns, cp.url);

  await db()
    .update(competitorProducts)
    .set({
      title: ex.title ?? cp.title,
      brand: ex.brand,
      sku: ex.sku,
      gtin: ex.gtin,
      mpn: ex.mpn,
      category: ex.category,
      price: ex.price,
      listPrice: ex.listPrice,
      currency: ex.currency,
      inStock: ex.inStock,
      availability: ex.availability,
      imageUrl: ex.images[0] ?? null,
      imageCount: ex.images.length || null,
      rating: ex.rating,
      reviewCount: ex.reviewCount,
      sellerName: ex.sellerName,
      offerCount: ex.offerCount,
      freeShipping: ex.freeShipping,
      description: ex.description,
      metaTitle: seo.title,
      metaDescription: seo.metaDescription,
      h1: seo.h1,
      wordCount: seo.wordCount,
      dataSource: ex.source,
      status: "active",
      lastError: null,
      lastCheckedAt: now,
      ...(changed || firstCheck ? { lastChangedAt: now } : {}),
    })
    .where(eq(competitorProducts.id, cp.id));
  return changed;
}

function campaignFp(competitorId: string, productId: string | null, type: string, title: string) {
  return crypto.createHash("sha1").update([competitorId, productId ?? "site", type, fold(title).replace(/\d+([.,]\d+)?/g, "#")].join("|")).digest("hex");
}

/** Görülen kampanyaları açık tutar; artık görülmeyenleri bitirir. */
async function syncCampaigns(storeId: string, c: Competitor, productId: string | null, found: { type: string; title: string; detail?: string; discountPct?: number | null }[], url: string) {
  const fps = new Set<string>();
  for (const f of found) {
    const fp = campaignFp(c.id, productId, f.type, f.title);
    fps.add(fp);
    const inserted = await db()
      .insert(campaigns)
      .values({ storeId, competitorId: c.id, competitorProductId: productId, type: f.type, title: f.title.slice(0, 200), detail: f.detail ?? null, discountPct: f.discountPct ?? null, sourceUrl: url, fingerprint: fp })
      .onConflictDoUpdate({ target: [campaigns.storeId, campaigns.fingerprint], set: { lastSeenAt: new Date(), active: true, endedAt: null, discountPct: f.discountPct ?? null, detail: f.detail ?? null } })
      .returning({ id: campaigns.id, startedAt: campaigns.startedAt, lastSeenAt: campaigns.lastSeenAt });
    if (inserted[0] && inserted[0].startedAt.getTime() === inserted[0].lastSeenAt.getTime()) {
      await addEvent({ storeId, competitorId: c.id, competitorProductId: productId, type: "campaign_start", newValue: f.title.slice(0, 200), meta: { campaignType: f.type, discountPct: f.discountPct } });
    }
  }
  const where = productId
    ? and(eq(campaigns.storeId, storeId), eq(campaigns.competitorId, c.id), eq(campaigns.competitorProductId, productId), eq(campaigns.active, true))
    : and(eq(campaigns.storeId, storeId), eq(campaigns.competitorId, c.id), isNull(campaigns.competitorProductId), eq(campaigns.active, true));
  const open = await db().select().from(campaigns).where(where);
  for (const o of open) {
    if (!fps.has(o.fingerprint)) {
      await db().update(campaigns).set({ active: false, endedAt: new Date() }).where(eq(campaigns.id, o.id));
      await addEvent({ storeId, competitorId: c.id, competitorProductId: productId, type: "campaign_end", oldValue: o.title });
    }
  }
}

async function recordHomepageCampaigns(storeId: string, c: Competitor, html: string, url: string) {
  const signals = extractCampaignSignals(html);
  await syncCampaigns(
    storeId,
    c,
    null,
    signals.map((s) => ({ type: s.type === "discount" ? "homepage" : s.type, title: s.text, discountPct: s.discountPct ?? null })),
    url,
  );
}

/** Rakip taraması: en uzun süredir kontrol edilmeyen ürünlerden başlayarak en çok `limit` sayfa. */
export async function scanCompetitor(storeId: string, competitorId: string, opts: { limit?: number } = {}, progress: Progress = noop) {
  const c = await getCompetitor(storeId, competitorId);
  if (!c.trackingEnabled) return { checked: 0, changed: 0, errors: 0, skipped: "Takip kapalı" };
  if (c.status === "blocked") return { checked: 0, changed: 0, errors: 0, skipped: "Site otomatik okumaya kapalı" };
  const limit = opts.limit ?? 150;
  if (c.kind === "store") {
    await progress("Ana sayfa kampanyaları kontrol ediliyor", 5);
    const home = await politeFetch(c.website + "/");
    if (home.ok) await recordHomepageCampaigns(storeId, c, home.body, home.url);
  }
  const list = await db()
    .select()
    .from(competitorProducts)
    .where(and(eq(competitorProducts.competitorId, c.id), inArray(competitorProducts.status, ["active", "error"])))
    .orderBy(sql`${competitorProducts.lastCheckedAt} asc nulls first`, asc(competitorProducts.firstSeenAt))
    .limit(limit);
  let changed = 0;
  let errors = 0;
  let blocked = 0;
  for (let i = 0; i < list.length; i++) {
    const r = await checkCompetitorProduct(list[i], c);
    if (r.changed) changed++;
    if (r.error) errors++;
    if (r.error && /engelledi|robots/.test(r.error)) blocked++;
    await progress(`${i + 1} / ${list.length} ürün sayfası kontrol edildi`, Math.round(((i + 1) / Math.max(1, list.length)) * 100));
    if (blocked >= 3) break; // site engelliyorsa zorlamadan dur
  }
  const status = blocked >= 3 ? "blocked" : c.status === "pending" ? "active" : c.status;
  await db()
    .update(competitors)
    .set({ lastScanAt: new Date(), status, lastError: blocked >= 3 ? "Site otomatik erişimi engelliyor; tarama durduruldu." : errors && errors === list.length ? "Ürün sayfaları okunamadı." : null })
    .where(eq(competitors.id, c.id));
  await log("info", "competitor", "Rakip taraması bitti", { competitor: c.domain, checked: list.length, changed, errors }, storeId);
  return { checked: list.length, changed, errors };
}

export async function competitorOverview(storeId: string) {
  const cid = sql.raw('"competitors"."id"');
  const rows = await db()
    .select({
      c: competitors,
      tracked: sql<number>`(select count(*)::int from competitor_products cp where cp.competitor_id = ${cid} and cp.status <> 'removed')`,
      matched: sql<number>`(select count(distinct pm.competitor_product_id)::int from product_matches pm join competitor_products cp on cp.id = pm.competitor_product_id where cp.competitor_id = ${cid} and pm.status <> 'rejected' and pm.confidence >= 60)`,
      events7d: sql<number>`(select count(*)::int from market_events me where me.competitor_id = ${cid} and me.occurred_at > now() - interval '7 days')`,
      activeCampaigns: sql<number>`(select count(*)::int from campaigns ca where ca.competitor_id = ${cid} and ca.active)`,
    })
    .from(competitors)
    .where(eq(competitors.storeId, storeId))
    .orderBy(desc(competitors.createdAt));
  return rows.map((r) => ({ ...r.c, trackedProducts: r.tracked, matchedProducts: r.matched, events7d: r.events7d, activeCampaigns: r.activeCampaigns }));
}
