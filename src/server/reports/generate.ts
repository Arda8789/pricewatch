/**
 * Raporlama merkezi. Raporlar gerçek verilerden üretilir ve `reports.payload` içinde yapılandırılmış olarak saklanır;
 * PDF ve Excel çıktıları bu yapıdan oluşturulur (export.ts).
 */
import { and, desc, eq, gte, lte, ne, sql } from "drizzle-orm";
import { db } from "../db";
import { campaigns, competitorProducts, competitors, insights, marketEvents, priceHistory, reports, storeProducts, stores } from "../db/schema";
import { notify } from "../notifications";
import { pricePositions } from "../pricing/analytics";
import { round } from "../lib/stats";
import { contentComparison, missingProducts, reviewSummary, storeContentOverview } from "../analysis/content";
import { computeScore, scoreHistory } from "../analysis/score";
import { dailyFacts, ruleSummaryText } from "../analysis/insights";

export const REPORT_TYPES = {
  daily_moves: { title: "Günlük rakip hareketleri", days: 1 },
  weekly_competition: { title: "Haftalık rekabet raporu", days: 7 },
  monthly_store: { title: "Aylık mağaza analizi", days: 30 },
  competitor_comparison: { title: "Rakip karşılaştırma raporu", days: 30 },
  category_comparison: { title: "Kategori karşılaştırma raporu", days: 30 },
  product_prices: { title: "Ürün fiyat raporu", days: 1 },
  price_history: { title: "Fiyat geçmişi raporu", days: 30 },
  product_opportunities: { title: "Ürün fırsatları raporu", days: 30 },
  seo: { title: "SEO raporu", days: 30 },
  campaigns: { title: "Kampanya raporu", days: 30 },
  ai_strategy: { title: "AI strateji raporu", days: 30 },
} as const;
export type ReportType = keyof typeof REPORT_TYPES;

export type ReportSection =
  | { kind: "text"; title: string; text: string }
  | { kind: "kv"; title: string; items: { label: string; value: string }[] }
  | { kind: "table"; title: string; columns: string[]; rows: (string | number | null)[][] };

export type ReportPayload = { title: string; storeName: string; periodStart: string; periodEnd: string; generatedAt: string; dataNote: string; sections: ReportSection[] };

const EVENT_LABELS: Record<string, string> = {
  price_drop: "Fiyat düşürdü",
  price_increase: "Fiyat artırdı",
  new_product: "Yeni ürün",
  product_removed: "Ürün kaldırıldı",
  stock_out: "Stok tükendi",
  stock_in: "Stoğa girdi",
  campaign_start: "Kampanya başladı",
  campaign_end: "Kampanya bitti",
  new_review: "Yeni yorum",
  seo_change: "SEO değişikliği",
};
export const eventLabel = (t: string) => EVENT_LABELS[t] ?? t;
const fmt = (n: number | null | undefined, suffix = "") => (n === null || n === undefined ? "—" : `${n.toLocaleString("tr-TR", { maximumFractionDigits: 2 })}${suffix}`);
const date = (d: Date | null | undefined) => (d ? d.toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", dateStyle: "short", timeStyle: "short" }) : "—");

async function eventsTable(storeId: string, from: Date, to: Date, limit = 300): Promise<ReportSection> {
  const rows = await db()
    .select({ e: marketEvents, c: competitors.name, t: competitorProducts.title })
    .from(marketEvents)
    .leftJoin(competitors, eq(competitors.id, marketEvents.competitorId))
    .leftJoin(competitorProducts, eq(competitorProducts.id, marketEvents.competitorProductId))
    .where(and(eq(marketEvents.storeId, storeId), gte(marketEvents.occurredAt, from), lte(marketEvents.occurredAt, to)))
    .orderBy(desc(marketEvents.occurredAt))
    .limit(limit);
  return {
    kind: "table",
    title: "Rakip hareketleri",
    columns: ["Zaman", "Rakip", "Hareket", "Ürün", "Önce", "Sonra", "Değişim %"],
    rows: rows.map((r) => [date(r.e.occurredAt), r.c ?? "—", eventLabel(r.e.type), r.t ?? "—", r.e.oldValue, r.e.newValue, r.e.deltaPct]),
  };
}

async function priceTable(storeId: string, filter?: string): Promise<ReportSection> {
  const pp = await pricePositions(storeId, { limit: 5000, position: filter });
  const pos = { cheapest: "En uygun", competitive: "Rekabetçi", expensive: "Pahalı", unknown: "—" };
  return {
    kind: "table",
    title: "Ürün fiyat konumu",
    columns: ["Ürün", "Stok kodu", "Fiyatınız", "En düşük rakip", "Medyan", "Fark %", "Konum", "Rakip sayısı", "Marj %", "Eşleşme"],
    rows: pp.items.map((i) => [i.name, i.sku, i.ownPrice, i.minPrice, i.medianPrice, i.diffPct, pos[i.position], i.competitorCount, i.marginPct, i.allConfirmed ? "Onaylı" : "Doğrulanmamış"]),
  };
}

async function insightsTable(storeId: string, kind?: string): Promise<ReportSection> {
  const rows = await db()
    .select()
    .from(insights)
    .where(and(eq(insights.storeId, storeId), eq(insights.status, "open"), ...(kind ? [eq(insights.kind, kind)] : [])))
    .orderBy(insights.priority, desc(insights.updatedAt))
    .limit(200);
  const pr = ["", "Kritik", "Yüksek", "Orta", "Düşük"];
  return { kind: "table", title: kind === "opportunity" ? "Fırsatlar" : "Fırsatlar ve tehditler", columns: ["Öncelik", "Tür", "Başlık", "Açıklama", "Öneri", "Güven %"], rows: rows.map((r) => [pr[r.priority], r.kind === "threat" ? "Tehdit" : "Fırsat", r.title, r.description, r.recommendation, r.confidence]) };
}

export async function buildReport(storeId: string, type: ReportType, from: Date, to: Date): Promise<ReportPayload> {
  const store = await db().query.stores.findFirst({ where: eq(stores.id, storeId) });
  const sections: ReportSection[] = [];
  const score = async () => {
    const s = await computeScore(storeId);
    sections.push({
      kind: "kv",
      title: "Rekabet puanı",
      items: [
        { label: "Genel puan", value: s.overall === null ? "Veri yetersiz" : `${s.overall}/100 (veri kapsamı %${round(s.coverage * 100, 0)})` },
        ...s.components.map((c) => ({ label: c.label, value: c.score === null ? `Veri yetersiz — ${c.explanation}` : `${c.score} — ${c.explanation}` })),
      ],
    });
  };
  switch (type) {
    case "daily_moves":
    case "weekly_competition":
    case "monthly_store": {
      const f = await dailyFacts(storeId);
      sections.push({ kind: "text", title: "Özet", text: ruleSummaryText(f) });
      await score();
      const pp = await pricePositions(storeId, { limit: 1 });
      sections.push({
        kind: "kv",
        title: "Fiyat konumu",
        items: [
          { label: "Karşılaştırılan ürün", value: fmt(pp.summary.compared) },
          { label: "En uygun olduğunuz", value: fmt(pp.summary.cheapest) },
          { label: "Rekabetçi", value: fmt(pp.summary.competitive) },
          { label: "Pahalı", value: fmt(pp.summary.expensive) },
          { label: "Ortalama fark", value: fmt(pp.summary.avgGapPct, "%") },
        ],
      });
      sections.push(await eventsTable(storeId, from, to));
      sections.push(await insightsTable(storeId));
      if (type === "monthly_store") {
        const hist = await scoreHistory(storeId, 30);
        sections.push({ kind: "table", title: "Puan geçmişi", columns: ["Tarih", "Genel puan", "Veri kapsamı"], rows: hist.map((h) => [date(h.createdAt), h.overall, round(h.coverage * 100, 0)]) });
        const ct = await storeContentOverview(storeId);
        sections.push({ kind: "kv", title: "İçerik", items: [{ label: "Aktif ürün", value: fmt(ct.productCount) }, { label: "Ortalama içerik puanı", value: fmt(ct.avgScore) }] });
      }
      break;
    }
    case "competitor_comparison": {
      const rows = await db().execute(sql`
        select c.name, c.domain, c.kind, c.status,
          (select count(*)::int from competitor_products cp where cp.competitor_id = c.id and cp.status='active') as products,
          (select count(*)::int from market_events me where me.competitor_id = c.id and me.occurred_at between ${from} and ${to}) as events,
          (select count(*)::int from market_events me where me.competitor_id = c.id and me.type='price_drop' and me.occurred_at between ${from} and ${to}) as drops,
          (select count(*)::int from campaigns ca where ca.competitor_id = c.id and ca.active) as camps,
          (select round(avg(cp.rating)::numeric,2) from competitor_products cp where cp.competitor_id = c.id) as rating
        from competitors c where c.store_id = ${storeId} order by events desc`);
      sections.push({
        kind: "table",
        title: "Rakipler",
        columns: ["Rakip", "Alan adı", "Tür", "Durum", "Takip edilen ürün", "Hareket", "Fiyat düşüşü", "Aktif kampanya", "Ort. puan"],
        rows: (rows.rows as Record<string, unknown>[]).map((r) => [r.name as string, r.domain as string, r.kind as string, r.status as string, r.products as number, r.events as number, r.drops as number, r.camps as number, r.rating === null ? null : Number(r.rating)]),
      });
      const pp = await pricePositions(storeId, { limit: 100000 });
      const byComp = new Map<string, { cheaper: number; total: number; gap: number[] }>();
      for (const i of pp.items) {
        for (const o of i.offers) {
          const v = byComp.get(o.competitorName) ?? { cheaper: 0, total: 0, gap: [] };
          v.total++;
          if (i.ownPrice !== null && o.price < i.ownPrice) v.cheaper++;
          if (i.ownPrice) v.gap.push(((i.ownPrice - o.price) / o.price) * 100);
          byComp.set(o.competitorName, v);
        }
      }
      sections.push({
        kind: "table",
        title: "Fiyat karşılaştırması (eşleşen ürünler)",
        columns: ["Rakip", "Ortak ürün", "Rakibin daha ucuz olduğu", "Ortalama fark % (siz − rakip)"],
        rows: [...byComp.entries()].map(([k, v]) => [k, v.total, v.cheaper, v.gap.length ? round(v.gap.reduce((a, b) => a + b, 0) / v.gap.length, 1) : null]),
      });
      break;
    }
    case "category_comparison": {
      const pp = await pricePositions(storeId, { limit: 100000 });
      const byCat = new Map<string, { n: number; cheap: number; exp: number; gaps: number[] }>();
      for (const i of pp.items) {
        const k = (i.category ?? "Kategorisiz").split(" > ").slice(0, 2).join(" > ");
        const v = byCat.get(k) ?? { n: 0, cheap: 0, exp: 0, gaps: [] };
        v.n++;
        if (i.position === "cheapest") v.cheap++;
        if (i.position === "expensive") v.exp++;
        if (i.diffPct !== null) v.gaps.push(i.diffPct);
        byCat.set(k, v);
      }
      sections.push({
        kind: "table",
        title: "Kategori bazında fiyat rekabeti",
        columns: ["Kategori", "Karşılaştırılan", "En uygun", "Pahalı", "Ortalama fark %"],
        rows: [...byCat.entries()].sort((a, b) => b[1].n - a[1].n).map(([k, v]) => [k, v.n, v.cheap, v.exp, v.gaps.length ? round(v.gaps.reduce((a, b) => a + b, 0) / v.gaps.length, 1) : null]),
      });
      const cats = await db().execute(sql`select coalesce(split_part(primary_category_name, ' > ', 1), 'Kategorisiz') as cat, count(*)::int as n from store_products where store_id = ${storeId} and status = 'active' group by 1 order by 2 desc limit 50`);
      sections.push({ kind: "table", title: "Mağaza kategori dağılımı", columns: ["Kategori", "Aktif ürün"], rows: (cats.rows as { cat: string; n: number }[]).map((r) => [r.cat, r.n]) });
      break;
    }
    case "product_prices":
      sections.push(await priceTable(storeId));
      break;
    case "price_history": {
      const rows = await db()
        .select({ h: priceHistory, sp: storeProducts.name, cp: competitorProducts.title, c: competitors.name })
        .from(priceHistory)
        .leftJoin(storeProducts, eq(storeProducts.id, priceHistory.storeProductId))
        .leftJoin(competitorProducts, eq(competitorProducts.id, priceHistory.competitorProductId))
        .leftJoin(competitors, eq(competitors.id, competitorProducts.competitorId))
        .where(and(eq(priceHistory.storeId, storeId), gte(priceHistory.recordedAt, from), lte(priceHistory.recordedAt, to)))
        .orderBy(desc(priceHistory.recordedAt))
        .limit(5000);
      sections.push({ kind: "table", title: "Fiyat kayıtları", columns: ["Zaman", "Kaynak", "Ürün", "Fiyat", "Liste fiyatı"], rows: rows.map((r) => [date(r.h.recordedAt), r.c ?? "Mağazanız", r.sp ?? r.cp ?? "—", r.h.price, r.h.listPrice]) });
      break;
    }
    case "product_opportunities": {
      const m = await missingProducts(storeId, 200);
      sections.push({ kind: "text", title: "Özet", text: `Takip ettiğiniz rakiplerde olup mağazanızda olmayan ${m.total} ürün bulundu; ${m.highFit} tanesi kataloğunuzdaki markalarla uyumlu.` });
      sections.push({ kind: "table", title: "Eksik ürünler", columns: ["Ürün", "Marka", "Rakip", "Fiyat", "Uyum", "Neden", "Adres"], rows: m.items.map((i) => [i.title, i.brand, i.competitor, i.price, i.fit === "high" ? "Yüksek" : "Düşük", i.reason, i.url]) });
      sections.push(await insightsTable(storeId, "opportunity"));
      break;
    }
    case "seo": {
      const ct = await storeContentOverview(storeId);
      sections.push({ kind: "kv", title: "Genel", items: [{ label: "Aktif ürün", value: fmt(ct.productCount) }, { label: "Ortalama içerik puanı", value: fmt(ct.avgScore) }, ...Object.entries(ct.issueCounts).map(([k, v]) => ({ label: k, value: fmt(v) }))] });
      sections.push({ kind: "table", title: "En düşük puanlı ürünler", columns: ["Ürün", "Puan", "Sorunlar"], rows: ct.worst.map((w) => [w.name, w.score, w.issues.map((i) => i.message).join(" · ")]) });
      const cc = await contentComparison(storeId);
      sections.push({ kind: "table", title: "Rakiple içerik karşılaştırması", columns: ["Ürün", "Kelime (siz)", "Kelime (rakip)", "Görsel (siz)", "Görsel (rakip)"], rows: cc.items.map((i) => [i.name, i.ownWords, i.compWords, i.ownImages, i.compImages]) });
      break;
    }
    case "campaigns": {
      const rows = await db()
        .select({ ca: campaigns, c: competitors.name, t: competitorProducts.title })
        .from(campaigns)
        .innerJoin(competitors, eq(competitors.id, campaigns.competitorId))
        .leftJoin(competitorProducts, eq(competitorProducts.id, campaigns.competitorProductId))
        .where(and(eq(campaigns.storeId, storeId), sql`(${campaigns.active} or ${campaigns.endedAt} >= ${from})`))
        .orderBy(desc(campaigns.startedAt))
        .limit(500);
      sections.push({ kind: "table", title: "Rakip kampanyaları", columns: ["Rakip", "Tür", "Kampanya", "Ürün", "İndirim %", "Başlangıç", "Bitiş", "Durum"], rows: rows.map((r) => [r.c, r.ca.type, r.ca.title, r.t ?? "Site geneli", r.ca.discountPct, date(r.ca.startedAt), date(r.ca.endedAt), r.ca.active ? "Aktif" : "Bitti"]) });
      break;
    }
    case "ai_strategy": {
      const f = await dailyFacts(storeId);
      sections.push({ kind: "text", title: "Durum özeti", text: ruleSummaryText(f) });
      await score();
      sections.push(await insightsTable(storeId));
      const rv = await reviewSummary(storeId);
      sections.push({ kind: "kv", title: "Müşteri deneyimi", items: [{ label: "Mağaza yorumları", value: `${rv.own.count} yorum, ortalama ${rv.own.avgRating ?? "—"}/5` }, { label: "Sık şikâyetler", value: rv.own.topComplaints.map((t) => `${t.label} (${t.count})`).join(", ") || "—" }] });
      // AI anlatısı ayrı adımda eklenir (jobs: report.generate → ai.strategyNarrative)
      break;
    }
  }
  return {
    title: REPORT_TYPES[type].title,
    storeName: store?.name ?? "",
    periodStart: from.toISOString(),
    periodEnd: to.toISOString(),
    generatedAt: new Date().toISOString(),
    dataNote: "Bu rapor PriceWatch veritabanındaki gerçek verilerden üretildi. Rakip verileri, rakip sitelerin yayımladığı yapılandırılmış bilgilere dayanır; onaylanmamış eşleşmeler ayrıca belirtilmiştir.",
    sections,
  };
}

export async function createReport(storeId: string, type: ReportType, userId: string | null, range?: { from?: Date; to?: Date }) {
  const to = range?.to ?? new Date();
  const from = range?.from ?? new Date(to.getTime() - REPORT_TYPES[type].days * 86400_000);
  const [r] = await db().insert(reports).values({ storeId, type, title: REPORT_TYPES[type].title, periodStart: from, periodEnd: to, status: "pending", createdBy: userId }).returning();
  return r;
}

export async function fillReport(reportId: string, extra?: (p: ReportPayload) => Promise<ReportPayload>) {
  const r = await db().query.reports.findFirst({ where: eq(reports.id, reportId) });
  if (!r) return null;
  try {
    let payload = await buildReport(r.storeId, r.type as ReportType, r.periodStart, r.periodEnd);
    if (extra) payload = await extra(payload);
    await db().update(reports).set({ status: "ready", payload: payload as unknown as Record<string, unknown>, error: null }).where(eq(reports.id, r.id));
    await notify(r.storeId, { type: "report", severity: "success", title: `${r.title} hazır`, link: `/reports?id=${r.id}`, dedupeKey: `report:${r.id}` });
  } catch (e) {
    await db().update(reports).set({ status: "failed", error: (e as Error).message.slice(0, 500) }).where(eq(reports.id, r.id));
    throw e;
  }
  return r.id;
}

export async function listReports(storeId: string) {
  return db()
    .select({ id: reports.id, type: reports.type, title: reports.title, status: reports.status, periodStart: reports.periodStart, periodEnd: reports.periodEnd, createdAt: reports.createdAt, error: reports.error })
    .from(reports)
    .where(and(eq(reports.storeId, storeId), ne(reports.status, "deleted")))
    .orderBy(desc(reports.createdAt))
    .limit(200);
}
