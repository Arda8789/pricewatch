import { and, desc, eq, gte, ilike, inArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { storeIntegrations } from "../db/schema";
import { analysisResults, campaigns, competitorProducts, competitors, insights, marketEvents, notifications, productMatches, reviews, storeProducts, systemLogs, tasks } from "../db/schema";
import { aiErrorMessage, isAiConfigured } from "../ai/client";
import { ask, conversationMessages, createConversation, getConversation, listConversations, type StreamEvent } from "../ai/assistant";
import { addMemory, listMemory, setMemoryActive, MEMORY_KINDS } from "../ai/memory";
import { contentComparison, missingProducts, reviewSummary, storeContentOverview, TOPIC_LABELS } from "../analysis/content";
import { latestDailySummary, dailyFacts, ruleSummaryText } from "../analysis/insights";
import { computeScore, scoreHistory } from "../analysis/score";
import { addProductUrl, competitorOverview, createCompetitor, getCompetitor } from "../competitors/service";
import { PRESETS } from "../competitors/presets";
import { enqueue, latestJob } from "../jobs/queue";
import { badRequest, notFound, tooMany } from "../lib/errors";
import { rateLimit } from "../lib/ratelimit";
import { confidenceLabel, decideMatch, manualMatch, THRESHOLDS } from "../matching/engine";
import { markRead, NOTIFICATION_TYPES } from "../notifications";
import { pricePositions, recommendPrice } from "../pricing/analytics";
import { createReport, listReports, REPORT_TYPES, eventLabel, type ReportPayload, type ReportType } from "../reports/generate";
import { toPdf, toXlsx } from "../reports/export";
import { createTask, insightToTask, listTasks, taskCounts, taskHistory, taskInputSchema, updateTaskStatus, TASK_STATUSES } from "../tasks";
import { intParam, route } from "./core";
import { reports } from "../db/schema";

// ───────────────────────────── genel bakış

route("GET", "/stores/:storeId/overview", "store", async (ctx) => {
  const sid = ctx.store.id;
  const [score, history, pp, facts, summary, events, comps, openTasks, tracked, topInsights] = await Promise.all([
    computeScore(sid),
    scoreHistory(sid, 90),
    pricePositions(sid, { limit: 5 }),
    dailyFacts(sid),
    latestDailySummary(sid),
    db()
      .select({ e: marketEvents, c: { id: competitors.id, name: competitors.name }, cp: { title: competitorProducts.title, url: competitorProducts.url } })
      .from(marketEvents)
      .leftJoin(competitors, eq(competitors.id, marketEvents.competitorId))
      .leftJoin(competitorProducts, eq(competitorProducts.id, marketEvents.competitorProductId))
      .where(eq(marketEvents.storeId, sid))
      .orderBy(desc(marketEvents.occurredAt))
      .limit(8),
    db().select({ n: sql<number>`count(*)::int`, active: sql<number>`count(*) filter (where ${competitors.trackingEnabled})::int` }).from(competitors).where(eq(competitors.storeId, sid)),
    db().select().from(tasks).where(and(eq(tasks.storeId, sid), inArray(tasks.status, ["suggested", "accepted", "in_progress"]))).orderBy(tasks.priority, desc(tasks.createdAt)).limit(5),
    db().select({ n: sql<number>`count(*)::int` }).from(storeProducts).where(and(eq(storeProducts.storeId, sid), eq(storeProducts.status, "active"))),
    db().select().from(insights).where(and(eq(insights.storeId, sid), eq(insights.status, "open"))).orderBy(insights.priority, desc(insights.updatedAt)).limit(6),
  ]);
  const todayPriceChanges = await db()
    .select({ n: sql<number>`count(*)::int` })
    .from(marketEvents)
    .where(and(eq(marketEvents.storeId, sid), inArray(marketEvents.type, ["price_drop", "price_increase"]), gte(marketEvents.occurredAt, new Date(Date.now() - 86400_000))));
  // Otomasyonlar: arka planda periyodik çalışan işler, gerçek ayar ve son çalışma zamanlarıyla
  const integ = await db().query.storeIntegrations.findFirst({ where: eq(storeIntegrations.storeId, sid) });
  const lastScan = await db().select({ t: sql<Date | null>`max(${competitors.lastScanAt})` }).from(competitors).where(eq(competitors.storeId, sid));
  const lastInsights = await db().execute(sql`select max(finished_at) as t from jobs where store_id = ${sid} and type = 'insights.generate' and status = 'done'`);
  const st = ctx.store.settings ?? {};
  const connected = ctx.store.status === "connected";
  const automations = [
    { key: "sync", title: "Ürünleri IdeaSoft ile senkronize et", schedule: `${st.syncIntervalHours ?? 6} saatte bir · günde bir tam senkron`, status: connected ? "active" : ctx.store.status === "disconnected" ? "error" : "paused", note: connected ? null : "Mağaza bağlı değil", lastRun: integ?.lastSyncAt ?? null },
    { key: "scan", title: "Rakipleri tara, fiyat ve stokları takip et", schedule: `${st.scanIntervalHours ?? 12} saatte bir · ${comps[0].active} rakip`, status: comps[0].active ? "active" : "paused", note: comps[0].active ? null : "Takipte rakip yok", lastRun: lastScan[0]?.t ?? null },
    { key: "insights", title: "Fırsat, tehdit ve rekabet puanı analizi", schedule: "Her sabah 07:00 · her taramadan sonra", status: "active", note: null, lastRun: ((lastInsights.rows[0] as { t: Date | null } | undefined)?.t ?? null) },
    { key: "summary", title: "Günlük özet hazırla", schedule: "Her sabah 07:00", status: isAiConfigured() ? "active" : "rules", note: isAiConfigured() ? null : "AI anahtarı yok: kurala dayalı", lastRun: summary?.createdAt ?? null },
  ];
  return {
    automations,
    score,
    scoreHistory: history.map((h) => ({ t: h.createdAt, overall: h.overall })),
    priceSummary: pp.summary,
    facts,
    summary: summary ? { text: (summary.payload as { text: string }).text, source: summary.source, model: summary.model, createdAt: summary.createdAt, dataAsOf: summary.dataAsOf } : { text: ruleSummaryText(facts), source: "rules", model: null, createdAt: new Date(), dataAsOf: new Date() },
    recentEvents: events.map((r) => ({ id: r.e.id, type: r.e.type, label: eventLabel(r.e.type), competitor: r.c, product: r.cp?.title ?? null, url: r.cp?.url ?? null, oldValue: r.e.oldValue, newValue: r.e.newValue, deltaPct: r.e.deltaPct, occurredAt: r.e.occurredAt, storeProductId: r.e.storeProductId })),
    competitors: comps[0],
    trackedProducts: tracked[0].n,
    todayPriceChanges: todayPriceChanges[0].n,
    openTasks,
    topInsights,
    aiConfigured: isAiConfigured(),
  };
});

route("GET", "/stores/:storeId/score", "store", async (ctx) => ({ current: await computeScore(ctx.store.id), history: await scoreHistory(ctx.store.id, intParam(ctx.query.get("days"), 90, 7, 365)) }));

route("POST", "/stores/:storeId/insights/refresh", "store", async (ctx) => enqueue("insights.generate", { storeId: ctx.store.id, dedupeKey: `insights:${ctx.store.id}`, priority: 2 }));
route("POST", "/stores/:storeId/summary/refresh", "store", async (ctx) => {
  await enqueue("insights.generate", { storeId: ctx.store.id, dedupeKey: `insights:${ctx.store.id}`, priority: 2 });
  return enqueue("ai.dailySummary", { storeId: ctx.store.id, dedupeKey: `summary-manual:${ctx.store.id}`, priority: 3, runAt: new Date(Date.now() + 3000) });
});

// ───────────────────────────── rakipler

route("GET", "/stores/:storeId/competitors/presets", "store", async () => PRESETS);
route("GET", "/stores/:storeId/competitors", "store", async (ctx) => competitorOverview(ctx.store.id));

route("POST", "/stores/:storeId/competitors", "store", async (ctx) => {
  const input = await ctx.body(z.object({ website: z.string().max(300).optional(), name: z.string().max(100).optional(), presetKey: z.string().max(40).optional(), groupLabel: z.string().max(60).optional(), notes: z.string().max(1000).optional() }));
  const c = await createCompetitor(ctx.store.id, input);
  const job = await enqueue("competitor.analyze", { storeId: ctx.store.id, payload: { competitorId: c.id }, dedupeKey: `analyze:${c.id}`, priority: 2 });
  return { competitor: c, jobId: job.id };
});

route("GET", "/stores/:storeId/competitors/:competitorId", "store", async (ctx) => {
  const c = await getCompetitor(ctx.store.id, ctx.params.competitorId);
  const [products, events, camps, eventsByDay, lastJob, priceStats] = await Promise.all([
    db().select().from(competitorProducts).where(eq(competitorProducts.competitorId, c.id)).orderBy(desc(competitorProducts.lastChangedAt)).limit(300),
    db().select().from(marketEvents).where(eq(marketEvents.competitorId, c.id)).orderBy(desc(marketEvents.occurredAt)).limit(100),
    db().select().from(campaigns).where(eq(campaigns.competitorId, c.id)).orderBy(desc(campaigns.startedAt)).limit(100),
    db().execute(sql`select date_trunc('day', occurred_at at time zone 'Europe/Istanbul')::date as day, type, count(*)::int as n from market_events where competitor_id = ${c.id} and occurred_at > now() - interval '30 days' group by 1, 2 order by 1`),
    db().execute(sql`select id, type, status, progress, last_error, created_at, finished_at from jobs where store_id = ${ctx.store.id} and payload->>'competitorId' = ${c.id} order by id desc limit 1`),
    pricePositions(ctx.store.id, { limit: 100000 }),
  ]);
  const shared = priceStats.items.filter((i) => i.offers.some((o) => o.competitorId === c.id));
  const theyCheaper = shared.filter((i) => i.ownPrice !== null && i.offers.some((o) => o.competitorId === c.id && o.price < i.ownPrice!)).length;
  const matchedIds = new Set(
    (await db().select({ id: productMatches.competitorProductId }).from(productMatches).where(and(eq(productMatches.storeId, ctx.store.id), sql`${productMatches.status} <> 'rejected'`, sql`(${productMatches.status} = 'confirmed' or ${productMatches.confidence} >= 60)`))).map((r) => r.id),
  );
  return {
    competitor: c,
    products: products.map((p) => ({ ...p, matched: matchedIds.has(p.id) })),
    events: events.map((e) => ({ ...e, label: eventLabel(e.type), product: products.find((p) => p.id === e.competitorProductId)?.title ?? null })),
    campaigns: camps,
    eventsByDay: eventsByDay.rows,
    lastJob: lastJob.rows[0] ?? null,
    stats: { tracked: products.filter((p) => p.status !== "removed").length, withPrice: products.filter((p) => p.price !== null).length, sharedProducts: shared.length, theyCheaper, newProducts30d: events.filter((e) => e.type === "new_product").length, activeCampaigns: camps.filter((x) => x.active).length },
  };
});

route("PUT", "/stores/:storeId/competitors/:competitorId", "store", async (ctx) => {
  const c = await getCompetitor(ctx.store.id, ctx.params.competitorId);
  const input = await ctx.body(z.object({ name: z.string().trim().min(1).max(100).optional(), groupLabel: z.string().trim().max(60).nullable().optional(), trackingEnabled: z.boolean().optional(), notes: z.string().max(1000).nullable().optional() }));
  const [r] = await db()
    .update(competitors)
    .set({ ...input, ...(input.trackingEnabled === false ? { status: "paused" } : input.trackingEnabled === true && c.status === "paused" ? { status: "active" } : {}) })
    .where(eq(competitors.id, c.id))
    .returning();
  return r;
});

route("DELETE", "/stores/:storeId/competitors/:competitorId", "store", async (ctx) => {
  const c = await getCompetitor(ctx.store.id, ctx.params.competitorId);
  await db().delete(competitors).where(eq(competitors.id, c.id));
  return { ok: true };
});

for (const [action, type] of [
  ["scan", "competitor.scan"],
  ["analyze", "competitor.analyze"],
  ["discover", "competitor.discover"],
] as const) {
  route("POST", `/stores/:storeId/competitors/:competitorId/${action}`, "store", async (ctx) => {
    const c = await getCompetitor(ctx.store.id, ctx.params.competitorId);
    return enqueue(type, { storeId: ctx.store.id, payload: { competitorId: c.id }, dedupeKey: `${action}:${c.id}`, priority: 2 });
  });
}

route("POST", "/stores/:storeId/competitors/:competitorId/products", "store", async (ctx) => {
  const input = await ctx.body(z.object({ url: z.string().min(8).max(1000) }));
  const row = await addProductUrl(ctx.store.id, ctx.params.competitorId, input.url);
  await enqueue("competitor.scan", { storeId: ctx.store.id, payload: { competitorId: ctx.params.competitorId }, dedupeKey: `scan:${ctx.params.competitorId}`, priority: 2 });
  return row;
});

route("DELETE", "/stores/:storeId/competitor-products/:cpId", "store", async (ctx) => {
  await db().delete(competitorProducts).where(and(eq(competitorProducts.storeId, ctx.store.id), eq(competitorProducts.id, ctx.params.cpId)));
  return { ok: true };
});

route("GET", "/stores/:storeId/competitor-products", "store", async (ctx) => {
  const w: SQL[] = [eq(competitorProducts.storeId, ctx.store.id), sql`${competitorProducts.title} is not null`];
  if (ctx.query.get("q")) w.push(ilike(competitorProducts.title, `%${ctx.query.get("q")}%`));
  return db()
    .select({ id: competitorProducts.id, title: competitorProducts.title, price: competitorProducts.price, url: competitorProducts.url, competitor: competitors.name })
    .from(competitorProducts)
    .innerJoin(competitors, eq(competitors.id, competitorProducts.competitorId))
    .where(and(...w))
    .limit(30);
});

route("POST", "/stores/:storeId/competitors/discover-ai", "store", async (ctx) => {
  if (!isAiConfigured()) throw badRequest("AI servisi yapılandırılmamış. Rakip keşfi için ANTHROPIC_API_KEY gerekli.");
  return enqueue("ai.discoverCompetitors", { storeId: ctx.store.id, dedupeKey: `discover-ai:${ctx.store.id}`, priority: 3 });
});

route("GET", "/stores/:storeId/competitors-discovery", "store", async (ctx) => {
  const r = await db().select().from(analysisResults).where(and(eq(analysisResults.storeId, ctx.store.id), eq(analysisResults.type, "competitor_discovery"))).orderBy(desc(analysisResults.createdAt)).limit(1);
  return { result: r[0] ?? null, job: await latestJob(ctx.store.id, "ai.discoverCompetitors") };
});

// ───────────────────────────── eşleştirme

route("GET", "/stores/:storeId/matches", "store", async (ctx) => {
  const status = ctx.query.get("status") || "suggested";
  const band = ctx.query.get("band");
  const w: SQL[] = [eq(productMatches.storeId, ctx.store.id), eq(productMatches.status, status)];
  if (band === "very_high") w.push(gte(productMatches.confidence, THRESHOLDS.veryHigh));
  if (band === "high") w.push(sql`${productMatches.confidence} between ${THRESHOLDS.high} and ${THRESHOLDS.veryHigh - 1}`);
  if (band === "review") w.push(sql`${productMatches.confidence} between ${THRESHOLDS.review} and ${THRESHOLDS.high - 1}`);
  if (band === "uncertain") w.push(sql`${productMatches.confidence} < ${THRESHOLDS.review}`);
  const page = intParam(ctx.query.get("page"), 1, 1, 1000);
  const rows = await db()
    .select({ m: productMatches, sp: { id: storeProducts.id, name: storeProducts.name, sku: storeProducts.sku, barcode: storeProducts.barcode, salePrice: storeProducts.salePrice, images: storeProducts.images, brand: storeProducts.brandName }, cp: { id: competitorProducts.id, title: competitorProducts.title, price: competitorProducts.price, gtin: competitorProducts.gtin, url: competitorProducts.url, imageUrl: competitorProducts.imageUrl, brand: competitorProducts.brand }, c: { name: competitors.name } })
    .from(productMatches)
    .innerJoin(storeProducts, eq(storeProducts.id, productMatches.storeProductId))
    .innerJoin(competitorProducts, eq(competitorProducts.id, productMatches.competitorProductId))
    .innerJoin(competitors, eq(competitors.id, competitorProducts.competitorId))
    .where(and(...w))
    .orderBy(desc(productMatches.confidence))
    .limit(50)
    .offset((page - 1) * 50);
  const counts = await db()
    .select({ status: productMatches.status, n: sql<number>`count(*)::int` })
    .from(productMatches)
    .where(eq(productMatches.storeId, ctx.store.id))
    .groupBy(productMatches.status);
  return { thresholds: THRESHOLDS, counts: Object.fromEntries(counts.map((c) => [c.status, c.n])), items: rows.map((r) => ({ ...r.m, band: confidenceLabel(r.m.confidence), product: { ...r.sp, image: r.sp.images?.[0]?.thumbUrl ?? r.sp.images?.[0]?.url ?? null, images: undefined }, competitorProduct: r.cp, competitor: r.c.name })) };
});

route("POST", "/stores/:storeId/matches/:matchId/decision", "store", async (ctx) => {
  const input = await ctx.body(z.object({ decision: z.enum(["confirmed", "rejected"]) }));
  const r = await decideMatch(ctx.store.id, ctx.params.matchId, ctx.session.user.id, input.decision);
  if (!r) throw notFound("Eşleşme bulunamadı.");
  return r;
});

route("POST", "/stores/:storeId/matches/bulk", "store", async (ctx) => {
  const input = await ctx.body(z.object({ ids: z.array(z.string().uuid()).max(200), decision: z.enum(["confirmed", "rejected"]) }));
  for (const id of input.ids) await decideMatch(ctx.store.id, id, ctx.session.user.id, input.decision);
  return { updated: input.ids.length };
});

route("POST", "/stores/:storeId/matches/manual", "store", async (ctx) => {
  const input = await ctx.body(z.object({ storeProductId: z.string().uuid(), competitorProductId: z.string().uuid() }));
  const m = await manualMatch(ctx.store.id, ctx.session.user.id, input.storeProductId, input.competitorProductId);
  if (!m) throw notFound("Ürün bulunamadı.");
  return m;
});

route("POST", "/stores/:storeId/matching/run", "store", async (ctx) => enqueue("matching.run", { storeId: ctx.store.id, dedupeKey: `match:${ctx.store.id}`, priority: 2 }));

// ───────────────────────────── fiyat ve piyasa

route("GET", "/stores/:storeId/prices", "store", async (ctx) => {
  const page = intParam(ctx.query.get("page"), 1, 1, 1000);
  const size = intParam(ctx.query.get("pageSize"), 25, 5, 100);
  return pricePositions(ctx.store.id, { position: ctx.query.get("position") || undefined, q: ctx.query.get("q") || undefined, limit: size, offset: (page - 1) * size });
});

route("GET", "/stores/:storeId/products/:productId/recommendation", "store", async (ctx) => {
  const r = await recommendPrice(ctx.store.id, ctx.params.productId);
  if (!r) throw notFound("Ürün bulunamadı.");
  return r;
});

route("GET", "/stores/:storeId/events", "store", async (ctx) => {
  const days = intParam(ctx.query.get("days"), 30, 1, 365);
  const w: SQL[] = [eq(marketEvents.storeId, ctx.store.id), gte(marketEvents.occurredAt, new Date(Date.now() - days * 86400_000))];
  if (ctx.query.get("type")) w.push(inArray(marketEvents.type, ctx.query.get("type")!.split(",")));
  if (ctx.query.get("competitorId")) w.push(eq(marketEvents.competitorId, ctx.query.get("competitorId")!));
  const page = intParam(ctx.query.get("page"), 1, 1, 1000);
  const rows = await db()
    .select({ e: marketEvents, c: { id: competitors.id, name: competitors.name }, cp: { title: competitorProducts.title, url: competitorProducts.url } })
    .from(marketEvents)
    .leftJoin(competitors, eq(competitors.id, marketEvents.competitorId))
    .leftJoin(competitorProducts, eq(competitorProducts.id, marketEvents.competitorProductId))
    .where(and(...w))
    .orderBy(desc(marketEvents.occurredAt))
    .limit(50)
    .offset((page - 1) * 50);
  return rows.map((r) => ({ ...r.e, label: eventLabel(r.e.type), competitor: r.c, product: r.cp?.title ?? null, url: r.cp?.url ?? null }));
});

route("GET", "/stores/:storeId/campaigns", "store", async (ctx) => {
  const active = ctx.query.get("active");
  return db()
    .select({ ca: campaigns, c: { id: competitors.id, name: competitors.name }, cp: { title: competitorProducts.title } })
    .from(campaigns)
    .innerJoin(competitors, eq(competitors.id, campaigns.competitorId))
    .leftJoin(competitorProducts, eq(competitorProducts.id, campaigns.competitorProductId))
    .where(and(eq(campaigns.storeId, ctx.store.id), ...(active === "1" ? [eq(campaigns.active, true)] : active === "0" ? [eq(campaigns.active, false)] : [])))
    .orderBy(desc(campaigns.startedAt))
    .limit(300)
    .then((rows) => rows.map((r) => ({ ...r.ca, competitor: r.c, product: r.cp?.title ?? null })));
});

// ───────────────────────────── ürün analizi

route("GET", "/stores/:storeId/content", "store", async (ctx) => ({ overview: await storeContentOverview(ctx.store.id), comparison: await contentComparison(ctx.store.id) }));
route("GET", "/stores/:storeId/missing-products", "store", async (ctx) => missingProducts(ctx.store.id, intParam(ctx.query.get("limit"), 100, 1, 500)));
route("GET", "/stores/:storeId/reviews", "store", async (ctx) => {
  const source = ctx.query.get("source") || "own";
  const sentiment = ctx.query.get("sentiment");
  const list = await db()
    .select({ r: reviews, sp: storeProducts.name, cp: competitorProducts.title })
    .from(reviews)
    .leftJoin(storeProducts, eq(storeProducts.id, reviews.storeProductId))
    .leftJoin(competitorProducts, eq(competitorProducts.id, reviews.competitorProductId))
    .where(and(eq(reviews.storeId, ctx.store.id), eq(reviews.source, source), ...(sentiment ? [eq(reviews.sentiment, sentiment)] : [])))
    .orderBy(desc(reviews.reviewedAt))
    .limit(100);
  return { summary: await reviewSummary(ctx.store.id), topics: TOPIC_LABELS, items: list.map((x) => ({ ...x.r, product: x.sp ?? x.cp })) };
});
route("POST", "/stores/:storeId/reviews/analyze", "store", async (ctx) => {
  if (!isAiConfigured()) throw badRequest("AI servisi yapılandırılmamış; yorumlar kural tabanlı sınıflandırılıyor.");
  return enqueue("ai.reviews", { storeId: ctx.store.id, dedupeKey: `reviews:${ctx.store.id}`, priority: 3 });
});

route("POST", "/stores/:storeId/products/:productId/ai-content", "store", async (ctx) => {
  if (!isAiConfigured()) throw badRequest("AI servisi yapılandırılmamış. İçerik üretimi için ANTHROPIC_API_KEY gerekli.");
  const p = await db().query.storeProducts.findFirst({ where: and(eq(storeProducts.storeId, ctx.store.id), eq(storeProducts.id, ctx.params.productId)) });
  if (!p) throw notFound("Ürün bulunamadı.");
  return enqueue("ai.productContent", { storeId: ctx.store.id, payload: { productId: p.id }, dedupeKey: `content:${p.id}`, priority: 2 });
});
route("GET", "/stores/:storeId/products/:productId/ai-content", "store", async (ctx) => {
  const r = await db().select().from(analysisResults).where(and(eq(analysisResults.storeId, ctx.store.id), eq(analysisResults.type, "content_analysis"), eq(analysisResults.subjectRef, ctx.params.productId))).orderBy(desc(analysisResults.createdAt)).limit(1);
  return r[0] ?? null;
});

// ───────────────────────────── fırsatlar

route("GET", "/stores/:storeId/insights", "store", async (ctx) => {
  const w: SQL[] = [eq(insights.storeId, ctx.store.id), inArray(insights.status, (ctx.query.get("status") || "open").split(","))];
  if (ctx.query.get("kind")) w.push(eq(insights.kind, ctx.query.get("kind")!));
  if (ctx.query.get("category")) w.push(eq(insights.category, ctx.query.get("category")!));
  return db().select().from(insights).where(and(...w)).orderBy(insights.priority, desc(insights.confidence), desc(insights.updatedAt)).limit(300);
});
route("PUT", "/stores/:storeId/insights/:insightId", "store", async (ctx) => {
  const input = await ctx.body(z.object({ status: z.enum(["open", "dismissed", "resolved"]) }));
  const [r] = await db().update(insights).set({ status: input.status, updatedAt: new Date() }).where(and(eq(insights.storeId, ctx.store.id), eq(insights.id, ctx.params.insightId))).returning();
  if (!r) throw notFound();
  return r;
});
route("POST", "/stores/:storeId/insights/:insightId/task", "store", async (ctx) => insightToTask(ctx.store.id, ctx.params.insightId, ctx.session.user.id));

// ───────────────────────────── aksiyon merkezi

route("GET", "/stores/:storeId/tasks", "store", async (ctx) => ({
  items: await listTasks(ctx.store.id, { status: ctx.query.get("status")?.split(",").filter(Boolean), period: ctx.query.get("period") || undefined }),
  counts: await taskCounts(ctx.store.id),
}));
route("POST", "/stores/:storeId/tasks", "store", async (ctx) => createTask(ctx.store.id, await ctx.body(taskInputSchema), { source: "user", userId: ctx.session.user.id }));
route("PUT", "/stores/:storeId/tasks/:taskId", "store", async (ctx) => {
  const input = await ctx.body(z.object({ status: z.enum(TASK_STATUSES), note: z.string().max(1000).optional() }));
  return updateTaskStatus(ctx.store.id, ctx.params.taskId, input.status, ctx.session.user.id, input.note);
});
route("GET", "/stores/:storeId/tasks/:taskId/history", "store", async (ctx) => taskHistory(ctx.store.id, ctx.params.taskId));

// ───────────────────────────── bildirimler

route("GET", "/stores/:storeId/notifications", "store", async (ctx) => {
  const w: SQL[] = [eq(notifications.storeId, ctx.store.id)];
  if (ctx.query.get("unread") === "1") w.push(sql`${notifications.readAt} is null`);
  if (ctx.query.get("type")) w.push(eq(notifications.type, ctx.query.get("type")!));
  const items = await db().select().from(notifications).where(and(...w)).orderBy(desc(notifications.createdAt)).limit(intParam(ctx.query.get("limit"), 50, 1, 200));
  const unread = await db().select({ n: sql<number>`count(*)::int` }).from(notifications).where(and(eq(notifications.storeId, ctx.store.id), sql`${notifications.readAt} is null`));
  return { items, unread: unread[0].n, types: NOTIFICATION_TYPES };
});
route("POST", "/stores/:storeId/notifications/read", "store", async (ctx) => {
  const input = await ctx.body(z.object({ ids: z.union([z.literal("all"), z.array(z.string().uuid()).max(500)]) }));
  await markRead(ctx.store.id, input.ids);
  return { ok: true };
});

// ───────────────────────────── raporlar

route("GET", "/stores/:storeId/reports", "store", async (ctx) => ({ items: await listReports(ctx.store.id), types: REPORT_TYPES }));
route("POST", "/stores/:storeId/reports", "store", async (ctx) => {
  const input = await ctx.body(z.object({ type: z.enum(Object.keys(REPORT_TYPES) as [ReportType, ...ReportType[]]), from: z.coerce.date().optional(), to: z.coerce.date().optional() }));
  if (input.from && input.to && input.from > input.to) throw badRequest("Başlangıç tarihi bitişten sonra olamaz.");
  const r = await createReport(ctx.store.id, input.type, ctx.session.user.id, { from: input.from, to: input.to });
  await enqueue("report.generate", { storeId: ctx.store.id, payload: { reportId: r.id }, priority: 2 });
  return r;
});
route("GET", "/stores/:storeId/reports/:reportId", "store", async (ctx) => {
  const r = await db().query.reports.findFirst({ where: and(eq(reports.storeId, ctx.store.id), eq(reports.id, ctx.params.reportId)) });
  if (!r) throw notFound("Rapor bulunamadı.");
  return r;
});
route("DELETE", "/stores/:storeId/reports/:reportId", "store", async (ctx) => {
  await db().delete(reports).where(and(eq(reports.storeId, ctx.store.id), eq(reports.id, ctx.params.reportId)));
  return { ok: true };
});
route("GET", "/stores/:storeId/reports/:reportId/download", "store", async (ctx) => {
  const r = await db().query.reports.findFirst({ where: and(eq(reports.storeId, ctx.store.id), eq(reports.id, ctx.params.reportId)) });
  if (!r || r.status !== "ready" || !r.payload) throw notFound("Rapor hazır değil.");
  const format = ctx.query.get("format") === "xlsx" ? "xlsx" : "pdf";
  const p = r.payload as unknown as ReportPayload;
  const buf = format === "xlsx" ? await toXlsx(p) : await toPdf(p);
  const name = `pricewatch-${r.type}-${r.createdAt.toISOString().slice(0, 10)}.${format}`;
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": format === "xlsx" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "application/pdf",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
});

// ───────────────────────────── AI asistan

route("GET", "/stores/:storeId/ai/conversations", "store", async (ctx) => listConversations(ctx.store.id, ctx.session.user.id));
route("POST", "/stores/:storeId/ai/conversations", "store", async (ctx) => {
  const input = await ctx.body(z.object({ title: z.string().max(120).optional() }));
  return createConversation(ctx.store.id, ctx.session.user.id, input.title || "Yeni konuşma");
});
route("GET", "/stores/:storeId/ai/conversations/:conversationId", "store", async (ctx) => {
  const c = await getConversation(ctx.store.id, ctx.session.user.id, ctx.params.conversationId);
  const msgs = await conversationMessages(c.id);
  return { conversation: c, messages: msgs.map((m) => ({ id: m.id, role: m.role, text: m.text, toolCalls: m.toolCalls, meta: m.meta, createdAt: m.createdAt })) };
});
route("DELETE", "/stores/:storeId/ai/conversations/:conversationId", "store", async (ctx) => {
  const c = await getConversation(ctx.store.id, ctx.session.user.id, ctx.params.conversationId);
  const { aiConversations } = await import("../db/schema");
  await db().delete(aiConversations).where(eq(aiConversations.id, c.id));
  return { ok: true };
});
route("POST", "/stores/:storeId/ai/conversations/:conversationId/messages", "store", async (ctx) => {
  if (!isAiConfigured()) throw badRequest("AI servisi yapılandırılmamış. Sunucu ortamına ANTHROPIC_API_KEY eklenmeli.");
  const rl = rateLimit(`ai:${ctx.session.user.id}`, 30, 600_000);
  if (!rl.ok) throw tooMany("Kısa sürede çok fazla AI isteği gönderildi; birkaç dakika sonra tekrar deneyin.");
  const input = await ctx.body(z.object({ message: z.string().trim().min(1).max(8000), context: z.object({ productId: z.string().uuid().optional(), competitorId: z.string().uuid().optional() }).optional() }));
  await getConversation(ctx.store.id, ctx.session.user.id, ctx.params.conversationId);
  const enc = new TextEncoder();
  const storeId = ctx.store.id;
  const userId = ctx.session.user.id;
  const stream = new ReadableStream({
    async start(controller) {
      const send = (e: StreamEvent) => controller.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`));
      try {
        await ask({ storeId, userId, conversationId: ctx.params.conversationId, message: input.message, context: input.context, onEvent: send });
      } catch (e) {
        send({ type: "error", message: aiErrorMessage(e) });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store", Connection: "keep-alive" } });
});

route("GET", "/stores/:storeId/ai/memory", "store", async (ctx) => ({ items: await listMemory(ctx.store.id, true), kinds: MEMORY_KINDS }));
route("POST", "/stores/:storeId/ai/memory", "store", async (ctx) => {
  const input = await ctx.body(z.object({ kind: z.enum(["preference", "goal", "fact", "competitor_note"]), content: z.string().trim().min(3).max(1000) }));
  return addMemory(ctx.store.id, input.kind, input.content, "user", 4);
});
route("PUT", "/stores/:storeId/ai/memory/:memoryId", "store", async (ctx) => {
  const input = await ctx.body(z.object({ active: z.boolean() }));
  await setMemoryActive(ctx.store.id, ctx.params.memoryId, input.active);
  return { ok: true };
});

// ───────────────────────────── sistem kayıtları (mağazaya ait)

route("GET", "/stores/:storeId/logs", "store", async (ctx) =>
  db().select().from(systemLogs).where(eq(systemLogs.storeId, ctx.store.id)).orderBy(desc(systemLogs.createdAt)).limit(intParam(ctx.query.get("limit"), 100, 1, 500)),
);
