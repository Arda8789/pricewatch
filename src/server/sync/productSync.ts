/**
 * Ürün senkronizasyonu (platformdan bağımsız; yalnızca StoreApi kullanır).
 *
 * - Tam senkron: bütün ürünler `sinceId` ile sayfa sayfa okunur; sonunda bu turda görülmeyen ürünler "silindi" sayılır
 *   (yalnızca bütün sayfalar hatasız okunduysa).
 * - Artımlı senkron: yalnızca son senkrondan bu yana güncellenenler (`updatedSince`, 2 saat örtüşmeli).
 *   Silinenler artımlı senkronda görülemez: webhook (product/delete) ve günlük tam senkron bunu yakalar.
 * - Her ürünün içerik özeti (hash) saklanır; değişmeyen ürün yeniden yazılmaz.
 * - Fiyat ve stok değişiklikleri `price_history` / `stock_history` tablolarına, diğer değişiklikler `product_events`e yazılır.
 * - İlk içe aktarımda ürün başına "yeni ürün" olayı üretilmez (gürültü olmasın diye).
 */
import { notify } from "../notifications";
import { convertPrices, fxOf, type Fx } from "../pricing/fx";
import crypto from "node:crypto";
import { and, eq, inArray, lt, ne, sql } from "drizzle-orm";
import { db } from "../db";
import { brands, categories, priceHistory, productEvents, productVariants, reviews, stockHistory, storeIntegrations, storeProducts, stores } from "../db/schema";
import type { JobProgress } from "../db/schema";
import { storeApi } from "../integrations/connection";
import type { NormalizedProduct, StoreApi } from "../integrations/types";
import { log } from "../lib/logger";

export type SyncMode = "full" | "incremental";

export type SyncStats = {
  mode: SyncMode;
  total: number | null;
  processed: number;
  created: number;
  updated: number;
  unchanged: number;
  deleted: number;
  priceChanges: number;
  stockChanges: number;
  categories: number;
  brands: number;
  reviews: number | null;
  initialImport: boolean;
};

type Step = NonNullable<JobProgress["steps"]>[number];

export const SYNC_STEPS: Step[] = [
  { key: "connect", label: "Mağaza bağlantısı doğrulanıyor", state: "pending" },
  { key: "permissions", label: "API izinleri kontrol ediliyor", state: "pending" },
  { key: "count", label: "Ürünler listeleniyor", state: "pending" },
  { key: "taxonomy", label: "Kategoriler ve markalar eşleştiriliyor", state: "pending" },
  { key: "products", label: "Ürün bilgileri aktarılıyor", state: "pending" },
  { key: "reviews", label: "Ürün yorumları alınıyor", state: "pending" },
  { key: "finalize", label: "Senkronizasyon tamamlanıyor", state: "pending" },
];

export function hashProduct(p: NormalizedProduct): string {
  const { createdAt: _c, updatedAt: _u, ...rest } = p;
  return crypto.createHash("sha1").update(JSON.stringify(rest)).digest("hex");
}

const numEq = (a: number | null | undefined, b: number | null | undefined) => (a ?? null) === (b ?? null) || (a != null && b != null && Math.abs(a - b) < 0.005);

/** Süre sınırlı ortamlarda (Vercel) senkronun kaldığı yerden sürmesi için saklanan durum. */
export type SyncResume = {
  cursor: number | null;
  startedAt: string;
  effectiveMode: SyncMode;
  updatedSince: string | null;
  stats: SyncStats;
  pages: number;
};

export type SyncResult = (SyncStats & { partial: false }) | { partial: true; resume: SyncResume };

/** Tek seferde tam senkron (süre sınırı yok). */
export async function runProductSync(
  storeId: string,
  mode: SyncMode,
  onProgress: (p: JobProgress) => Promise<void> = async () => {},
  apiOverride?: StoreApi,
): Promise<SyncStats> {
  const r = await runProductSyncStep(storeId, mode, onProgress, apiOverride);
  if (r.partial) throw new Error("Senkron tamamlanamadı.");
  return r;
}

/** Süre sınırlı senkron adımı: deadline geçerse kaldığı yeri döndürür. */
export async function runProductSyncStep(
  storeId: string,
  mode: SyncMode,
  onProgress: (p: JobProgress) => Promise<void> = async () => {},
  apiOverride?: StoreApi,
  opts: { deadline?: number; resume?: SyncResume } = {},
): Promise<SyncResult> {
  const resume = opts.resume;
  const steps: Step[] = SYNC_STEPS.map((s) => ({ ...s }));
  const progress = async (key: string, state: Step["state"], detail?: string, pct?: number) => {
    const s = steps.find((x) => x.key === key)!;
    s.state = state;
    if (detail !== undefined) s.detail = detail;
    await onProgress({ step: key, pct, message: s.label, steps: steps.map((x) => ({ ...x })) });
  };

  const store = await db().query.stores.findFirst({ where: eq(stores.id, storeId) });
  const integ = await db().query.storeIntegrations.findFirst({ where: eq(storeIntegrations.storeId, storeId) });
  if (!store || !integ) throw new Error("Mağaza bağlı değil.");
  const fx = fxOf(store);
  const startedAt = resume ? new Date(resume.startedAt) : new Date();
  const existingCount = resume ? null : await db().select({ n: sql<number>`count(*)::int` }).from(storeProducts).where(eq(storeProducts.storeId, storeId));
  // Hiç tamamlanmış senkron yoksa (ör. yarıda kalmış ilk aktarım) ilk aktarım sayılır.
  const initialImport = resume ? resume.stats.initialImport : existingCount![0].n === 0 || !integ.lastSyncAt;
  const effectiveMode: SyncMode = resume ? resume.effectiveMode : initialImport || !integ.lastSyncAt ? "full" : mode;
  const updatedSince = resume
    ? resume.updatedSince
      ? new Date(resume.updatedSince)
      : undefined
    : effectiveMode === "incremental" && integ.lastSyncAt
      ? new Date(integ.lastSyncAt.getTime() - 2 * 3600_000)
      : undefined;
  const stats: SyncStats = resume ? { ...resume.stats } : {
    mode: effectiveMode,
    total: null,
    processed: 0,
    created: 0,
    updated: 0,
    unchanged: 0,
    deleted: 0,
    priceChanges: 0,
    stockChanges: 0,
    categories: 0,
    brands: 0,
    reviews: null,
    initialImport,
  };

  // 1. bağlantı
  await progress("connect", "running");
  const api = apiOverride ?? (await storeApi(storeId));
  await progress("connect", "done", `${integ.apiHost}`);

  if (resume) {
    for (const k of ["permissions", "count"]) steps.find((x) => x.key === k)!.state = "done";
    steps.find((x) => x.key === "count")!.detail = stats.total === null ? "Toplam sayı alınamadı" : `${stats.total} ürün`;
  } else {
  // 2. izinler
  await progress("permissions", "running");
  const perms = await api.checkPermissions();
  const missing = perms.filter((p) => p.required && p.granted === false);
  if (missing.length) {
    await progress("permissions", "failed", `Eksik izin: ${missing.map((m) => m.label).join(", ")}`);
    throw new Error(`IdeaSoft API kaydında gerekli izinler yok: ${missing.map((m) => m.label).join(", ")}. Mağaza panelinde Entegrasyonlar → API kaydına bu izinleri ekleyin.`);
  }
  const optionalMissing = perms.filter((p) => !p.required && p.granted === false);
  await progress("permissions", "done", optionalMissing.length ? `İsteğe bağlı izin yok: ${optionalMissing.map((m) => m.label).join(", ")}` : "Gerekli izinler tamam");

  // 3. sayım
  await progress("count", "running");
  stats.total = await api.countProducts(updatedSince ? { updatedSince } : undefined).catch(() => null);
  await progress("count", "done", stats.total === null ? "Toplam sayı alınamadı" : `${stats.total} ürün${updatedSince ? " (güncellenen)" : ""}`);
  }

  // 4. kategoriler ve markalar
  await progress("taxonomy", "running");
  const cats = await api.listCategories();
  const catById = new Map(cats.map((c) => [c.externalId, c]));
  const pathOf = (id: number) => {
    const parts: string[] = [];
    let cur = catById.get(id);
    for (let i = 0; cur && i < 8; i++) {
      parts.unshift(cur.name);
      cur = cur.parentExternalId ? catById.get(cur.parentExternalId) : undefined;
    }
    return parts.join(" > ");
  };
  for (let i = 0; i < cats.length; i += 200) {
    const chunk = cats.slice(i, i + 200);
    await db()
      .insert(categories)
      .values(chunk.map((c) => ({ storeId, externalId: c.externalId, name: c.name, slug: c.slug, parentExternalId: c.parentExternalId, status: c.status, path: pathOf(c.externalId) })))
      .onConflictDoUpdate({
        target: [categories.storeId, categories.externalId],
        set: { name: sql`excluded.name`, slug: sql`excluded.slug`, parentExternalId: sql`excluded.parent_external_id`, status: sql`excluded.status`, path: sql`excluded.path`, updatedAt: new Date() },
      });
  }
  const brandRows = await api.listBrands();
  for (let i = 0; i < brandRows.length; i += 200) {
    await db()
      .insert(brands)
      .values(brandRows.slice(i, i + 200).map((b) => ({ storeId, externalId: b.externalId, name: b.name, slug: b.slug })))
      .onConflictDoUpdate({ target: [brands.storeId, brands.externalId], set: { name: sql`excluded.name`, slug: sql`excluded.slug`, updatedAt: new Date() } });
  }
  stats.categories = cats.length;
  stats.brands = brandRows.length;
  const brandName = new Map(brandRows.map((b) => [b.externalId, b.name]));
  await progress("taxonomy", "done", `${cats.length} kategori, ${brandRows.length} marka`);

  // 5. ürünler
  await progress("products", "running", "0 ürün", 0);
  let cursor: number | null = resume?.cursor ?? null;
  let pages = resume?.pages ?? 0;
  let pagesThisRun = 0;
  for (;;) {
    // Her çağrıda en az bir sayfa işlenir; böylece süre ne kadar kısa olursa olsun senkron ilerler.
    if (opts.deadline && pagesThisRun > 0 && Date.now() > opts.deadline) {
      // Süre doldu: durum saklanır, iş aynı yerden yeniden kuyruğa alınır.
      await progress("products", "running", `${stats.processed}${stats.total ? " / " + stats.total : ""} ürün · devam ediyor`);
      return { partial: true, resume: { cursor, startedAt: startedAt.toISOString(), effectiveMode, updatedSince: updatedSince?.toISOString() ?? null, stats, pages } };
    }
    const page = await api.listProducts({ cursor, updatedSince });
    pages++;
    pagesThisRun++;
    const items = page.items.filter((p) => !p.parentExternalId); // varyantlar ana ürünün içinde işlenir
    if (items.length) await upsertPage(storeId, items, initialImport, stats, { catPath: pathOf, brandName, fx });
    stats.processed += page.items.length;
    const pct = stats.total ? Math.min(99, Math.round((stats.processed / stats.total) * 100)) : undefined;
    await progress("products", "running", `${stats.processed}${stats.total ? " / " + stats.total : ""} ürün`, pct);
    if (!page.nextCursor || pages > 5000) break;
    cursor = page.nextCursor;
  }
  await progress("products", "done", `${stats.created} yeni, ${stats.updated} güncellenen, ${stats.unchanged} değişmeyen`, 100);

  // 6. yorumlar (izin varsa)
  await progress("reviews", "running");
  try {
    const rv = await api.listReviews({ limit: 100 });
    if (rv === null) {
      await progress("reviews", "skipped", "Yorum okuma izni yok");
    } else {
      stats.reviews = await saveOwnReviews(storeId, rv);
      await progress("reviews", "done", `${rv.length} yorum`);
    }
  } catch (e) {
    await progress("reviews", "skipped", `Yorumlar alınamadı: ${(e as Error).message.slice(0, 120)}`);
  }

  // 7. bitiş: tam senkronda görülmeyenler silindi
  await progress("finalize", "running");
  if (effectiveMode === "full") {
    const gone = await db()
      .update(storeProducts)
      .set({ status: "deleted", deletedAt: new Date() })
      .where(and(eq(storeProducts.storeId, storeId), lt(storeProducts.lastSeenAt, startedAt), ne(storeProducts.status, "deleted")))
      .returning({ id: storeProducts.id });
    stats.deleted = gone.length;
    if (gone.length) await db().insert(productEvents).values(gone.map((g) => ({ storeId, productId: g.id, type: "deleted", changes: {} })));
  }
  await db()
    .update(storeIntegrations)
    .set({ lastSyncAt: startedAt, ...(effectiveMode === "full" ? { lastFullSyncAt: startedAt } : {}) })
    .where(eq(storeIntegrations.storeId, storeId));
  // Kuru tanımlı olmayan yabancı para fiyatlar: kullanıcıdan sabit kur istenir.
  const foreign = await db()
    .select({ cur: storeProducts.currency, n: sql<number>`count(*)::int` })
    .from(storeProducts)
    .where(and(eq(storeProducts.storeId, storeId), ne(storeProducts.status, "deleted"), ne(storeProducts.currency, fx.storeCurrency)))
    .groupBy(storeProducts.currency);
  for (const f of foreign) {
    if (!f.cur) continue;
    await notify(storeId, {
      type: "system",
      severity: "warning",
      title: `${f.n} ürünün fiyatı ${f.cur} cinsinden`,
      body: `Rakiplerle doğru karşılaştırma için Ayarlar → Fiyatlandırma bölümünden sabit ${f.cur} kurunu girin.`,
      link: "/settings",
      dedupeKey: `fx-missing:${storeId}:${f.cur}`,
    });
  }
  await progress("finalize", "done", stats.deleted ? `${stats.deleted} ürün mağazada artık yok` : "Tamamlandı", 100);
  await log("info", "sync", "Ürün senkronu tamamlandı", { ...stats }, storeId);
  return { ...stats, partial: false };
}

async function upsertPage(
  storeId: string,
  items: NormalizedProduct[],
  initialImport: boolean,
  stats: SyncStats,
  ctx: { catPath: (id: number) => string; brandName: Map<number, string>; fx: Fx },
) {
  const ids = items.map((p) => p.externalId);
  const existing = await db()
    .select()
    .from(storeProducts)
    .where(and(eq(storeProducts.storeId, storeId), inArray(storeProducts.externalId, ids)));
  const byExt = new Map(existing.map((e) => [e.externalId, e]));
  const now = new Date();

  const valuesOf = (p: NormalizedProduct, hash: string) => {
      const primaryCat = p.categoryExternalIds[0];
      const cv = convertPrices(ctx.fx, p);
      return {
        storeId,
        externalId: p.externalId,
        name: p.name,
        fullName: p.fullName,
        slug: p.slug,
        url: p.url,
        sku: p.sku,
        barcode: p.barcode,
        brandExternalId: p.brand?.externalId ?? null,
        brandName: p.brand?.name || (p.brand ? ctx.brandName.get(p.brand.externalId) : null) || null,
        categoryExternalIds: p.categoryExternalIds,
        primaryCategoryName: primaryCat ? ctx.catPath(primaryCat) || null : null,
        price: cv.price,
        salePrice: cv.salePrice,
        discount: p.discount,
        discountType: p.discountType,
        buyingPrice: cv.buyingPrice,
        currency: cv.currency,
        sourceCurrency: p.currency,
        sourcePrice: p.price,
        sourceSalePrice: p.salePrice,
        sourceBuyingPrice: p.buyingPrice,
        taxRate: p.taxRate,
        taxIncluded: p.taxIncluded,
        stockAmount: p.stockAmount,
        inStock: p.inStock,
        status: p.status,
        hasVariants: p.variants.length > 0,
        variantCount: p.variants.length,
        images: p.images,
        pageTitle: p.pageTitle,
        metaDescription: p.metaDescription,
        descriptionHtml: p.descriptionHtml,
        shortDescription: p.shortDescription,
        searchKeywords: p.searchKeywords,
        externalCreatedAt: p.createdAt,
        externalUpdatedAt: p.updatedAt,
        contentHash: hash,
        lastSeenAt: now,
        deletedAt: null,
      };
  };

  await db().transaction(async (tx) => {
    // Yeni ürünler ve değişmeyenler toplu yazılır (uzak veritabanında gidiş-dönüş sayısını azaltır).
    const fresh = items.filter((p) => !byExt.has(p.externalId));
    const idByExt = new Map<number, string>();
    if (fresh.length) {
      const rows = await tx
        .insert(storeProducts)
        .values(fresh.map((p) => valuesOf(p, hashProduct(p))))
        .returning({ id: storeProducts.id, externalId: storeProducts.externalId });
      for (const r of rows) idByExt.set(r.externalId, r.id);
      stats.created += rows.length;
      const pid = (p: NormalizedProduct) => idByExt.get(p.externalId)!;
      if (!initialImport) await tx.insert(productEvents).values(fresh.map((p) => ({ storeId, productId: pid(p), type: "created", changes: {} })));
      const prices = fresh.filter((p) => p.salePrice !== null);
      if (prices.length)
        await tx.insert(priceHistory).values(
          prices.map((p) => {
            const cv = convertPrices(ctx.fx, p);
            return { storeId, storeProductId: pid(p), price: cv.salePrice, listPrice: cv.price, currency: cv.currency };
          }),
        );
      const stocks = fresh.filter((p) => p.inStock !== null);
      if (stocks.length) await tx.insert(stockHistory).values(stocks.map((p) => ({ storeId, storeProductId: pid(p), inStock: p.inStock, stockAmount: p.stockAmount })));
    }
    const same = items.filter((p) => {
      const old = byExt.get(p.externalId);
      return old && old.contentHash === hashProduct(p) && old.status !== "deleted";
    });
    if (same.length) {
      await tx
        .update(storeProducts)
        .set({ lastSeenAt: now })
        .where(inArray(storeProducts.id, same.map((p) => byExt.get(p.externalId)!.id)));
      stats.unchanged += same.length;
    }
    const sameSet = new Set(same.map((p) => p.externalId));

    for (const p of items) {
      const hash = hashProduct(p);
      const old = byExt.get(p.externalId);
      const values = valuesOf(p, hash);
      let productId: string;
      if (!old) {
        productId = idByExt.get(p.externalId)!;
      } else {
        productId = old.id;
        if (sameSet.has(p.externalId)) {
          // toplu güncellendi
        } else {
          await tx.update(storeProducts).set(values).where(eq(storeProducts.id, old.id));
          stats.updated++;
          const changes: Record<string, { from: unknown; to: unknown }> = {};
          for (const k of ["name", "sku", "barcode", "status", "pageTitle", "metaDescription", "brandName"] as const) {
            if ((old[k] ?? null) !== (values[k] ?? null)) changes[k] = { from: old[k], to: values[k] };
          }
          if (old.status === "deleted") await tx.insert(productEvents).values({ storeId, productId, type: "reactivated", changes: {} });
          const priceChanged = !numEq(old.salePrice, values.salePrice) || !numEq(old.price, values.price);
          if (priceChanged) {
            stats.priceChanges++;
            await tx.insert(priceHistory).values({ storeId, storeProductId: productId, price: values.salePrice, listPrice: values.price, currency: values.currency });
            await tx.insert(productEvents).values({ storeId, productId, type: "price_change", changes: { salePrice: { from: old.salePrice, to: values.salePrice }, price: { from: old.price, to: values.price } } });
          }
          if (old.inStock !== p.inStock || !numEq(old.stockAmount, p.stockAmount)) {
            stats.stockChanges++;
            await tx.insert(stockHistory).values({ storeId, storeProductId: productId, inStock: p.inStock, stockAmount: p.stockAmount });
            if (old.inStock !== p.inStock) await tx.insert(productEvents).values({ storeId, productId, type: "stock_change", changes: { inStock: { from: old.inStock, to: p.inStock } } });
          }
          if (Object.keys(changes).length) await tx.insert(productEvents).values({ storeId, productId, type: "updated", changes });
        }
      }
      // varyantlar
      if (p.variants.length) {
        for (const v of p.variants) {
          const vc = convertPrices(ctx.fx, { currency: p.currency, price: v.price, salePrice: v.salePrice, buyingPrice: null, taxIncluded: p.taxIncluded, taxRate: p.taxRate });
          await tx
            .insert(productVariants)
            .values({ storeId, productId, externalId: v.externalId, name: v.name, sku: v.sku, barcode: v.barcode, price: vc.price, salePrice: vc.salePrice, sourcePrice: v.price, sourceSalePrice: v.salePrice, stockAmount: v.stockAmount, status: v.status })
            .onConflictDoUpdate({
              target: [productVariants.storeId, productVariants.externalId],
              set: { productId, name: v.name, sku: v.sku, barcode: v.barcode, price: vc.price, salePrice: vc.salePrice, sourcePrice: v.price, sourceSalePrice: v.salePrice, stockAmount: v.stockAmount, status: v.status, updatedAt: now },
            });
        }
        await tx
          .delete(productVariants)
          .where(and(eq(productVariants.productId, productId), sql`${productVariants.externalId} not in (${sql.join(p.variants.map((v) => sql`${v.externalId}`), sql`, `)})`));
      } else if (old?.hasVariants) {
        await tx.delete(productVariants).where(eq(productVariants.productId, productId));
      }
    }
  });
}

async function saveOwnReviews(storeId: string, rows: Awaited<ReturnType<StoreApi["listReviews"]>> & object) {
  if (!rows.length) return 0;
  const exts = [...new Set(rows.map((r) => r.productExternalId).filter((x): x is number => x !== null))];
  const prods = exts.length
    ? await db()
        .select({ id: storeProducts.id, ext: storeProducts.externalId })
        .from(storeProducts)
        .where(and(eq(storeProducts.storeId, storeId), inArray(storeProducts.externalId, exts)))
    : [];
  const pid = new Map(prods.map((p) => [p.ext, p.id]));
  let n = 0;
  for (const r of rows) {
    if (r.status === 0) continue; // onaylanmamış / pasif yorum
    const res = await db()
      .insert(reviews)
      .values({
        storeId,
        source: "own",
        storeProductId: r.productExternalId ? (pid.get(r.productExternalId) ?? null) : null,
        externalId: r.externalId,
        rating: r.rating,
        title: r.title,
        content: r.content,
        reviewedAt: r.createdAt,
      })
      .onConflictDoNothing()
      .returning({ id: reviews.id });
    n += res.length;
  }
  return n;
}
