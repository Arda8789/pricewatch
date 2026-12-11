/**
 * İş türleri ve işleyicileri. Her işleyici kendi mağazasının (job.storeId) verisiyle çalışır.
 * Zincirleme: senkron → eşleştirme → fırsat/puan; rakip analizi → keşif → tarama → eşleştirme → fırsat.
 */
import { eq, sql } from "drizzle-orm";
import { db, pool } from "../db";
import { stores, webhookEvents } from "../db/schema";
import { aiClassifyReviews, aiDailySummary, aiDiscoverCompetitors, aiProductContent, aiStrategyNarrative, aiVerifyMatches } from "../ai/analyses";
import { isAiConfigured, aiErrorMessage } from "../ai/client";
import { classifyPendingReviews } from "../analysis/content";
import { dailyFacts, generateInsights, ruleSummaryText, saveDailySummary } from "../analysis/insights";
import { analyzeCompetitor, discoverProducts, scanCompetitor } from "../competitors/service";
import { IntegrationError } from "../integrations/types";
import { log } from "../lib/logger";
import { runMatching } from "../matching/engine";
import { notify } from "../notifications";
import { fillReport, type ReportType } from "../reports/generate";
import { runProductSyncStep, type SyncMode, type SyncResume } from "../sync/productSync";
import { enqueue, purgeOldJobs, setProgress, type Job } from "./queue";

export type JobContext = { deadline?: number };
/** İş süreye sığmazsa `{ __continue: yeniPayload }` döndürür; iş aynı kayıtla yeniden kuyruğa girer. */
export type Handler = (job: Job, ctx: JobContext) => Promise<Record<string, unknown> | void>;

const msgProgress = (job: Job) => async (message: string, pct?: number) => setProgress(job.id, { message, pct });

export const HANDLERS: Record<string, Handler> = {
  "store.sync": async (job, ctx) => {
    const storeId = job.storeId!;
    const mode = (job.payload.mode as SyncMode) ?? "incremental";
    try {
      const r = await runProductSyncStep(storeId, mode, (p) => setProgress(job.id, p), undefined, {
        deadline: ctx.deadline,
        resume: (job.payload.resume as SyncResume | undefined) ?? undefined,
      });
      if (r.partial) return { __continue: { ...job.payload, resume: r.resume } };
      const stats = r;
      await enqueue("matching.run", { storeId, dedupeKey: `match:${storeId}`, priority: 4 });
      if (stats.initialImport) {
        await notify(storeId, { type: "system", severity: "success", title: "İlk senkronizasyon tamamlandı", body: `${stats.created} ürün aktarıldı.`, link: "/overview", dedupeKey: `firstsync:${storeId}` });
        await enqueue("insights.generate", { storeId, dedupeKey: `insights:${storeId}`, priority: 4 });
      }
      return stats;
    } catch (e) {
      if (e instanceof IntegrationError && e.kind === "auth") {
        // Bağlantı sorunu tekrar denemekle düzelmez
        throw Object.assign(e, { retryable: false });
      }
      throw e;
    }
  },

  "competitor.analyze": async (job) => {
    const storeId = job.storeId!;
    const id = job.payload.competitorId as string;
    const r = await analyzeCompetitor(storeId, id, msgProgress(job));
    if (r.status === "active" || r.status === "limited") {
      await enqueue("competitor.discover", { storeId, payload: { competitorId: id }, dedupeKey: `discover:${id}`, priority: 4 });
    }
    return r as Record<string, unknown>;
  },

  "competitor.discover": async (job) => {
    const storeId = job.storeId!;
    const id = job.payload.competitorId as string;
    const r = await discoverProducts(storeId, id, { maxNew: Number(job.payload.maxNew ?? 60) }, msgProgress(job));
    await enqueue("competitor.scan", { storeId, payload: { competitorId: id }, dedupeKey: `scan:${id}`, priority: 5 });
    return r;
  },

  "competitor.scan": async (job) => {
    const storeId = job.storeId!;
    const id = job.payload.competitorId as string;
    const r = await scanCompetitor(storeId, id, { limit: Number(job.payload.limit ?? 150) }, msgProgress(job));
    await enqueue("matching.run", { storeId, dedupeKey: `match:${storeId}`, priority: 4 });
    return r;
  },

  "matching.run": async (job) => {
    const storeId = job.storeId!;
    const r = await runMatching(storeId, { competitorId: job.payload.competitorId as string | undefined });
    if (isAiConfigured()) {
      try {
        await aiVerifyMatches(storeId);
      } catch (e) {
        await log("warn", "ai", "Eşleşme doğrulama yapılamadı", { error: aiErrorMessage(e) }, storeId);
      }
    }
    await enqueue("insights.generate", { storeId, dedupeKey: `insights:${storeId}`, priority: 5, runAt: new Date(Date.now() + 5000) });
    return r;
  },

  "insights.generate": async (job) => {
    const storeId = job.storeId!;
    await classifyPendingReviews(storeId);
    const r = await generateInsights(storeId);
    return { generated: r.generated, created: r.created, resolved: r.resolved, score: r.score.overall };
  },

  "ai.dailySummary": async (job) => {
    const storeId = job.storeId!;
    if (isAiConfigured()) {
      try {
        if (job.payload.reviews !== false) await aiClassifyReviews(storeId).catch(() => 0);
        const s = await aiDailySummary(storeId);
        const text = [s.summary, s.priorities.length ? `\n\nÖncelikler:\n${s.priorities.map((p, i) => `${i + 1}. ${p}`).join("\n")}` : ""].join("");
        await saveDailySummary(storeId, text, { ...s.facts, confidence: s.confidence, priorities: s.priorities }, "ai", s.model);
        return { source: "ai" };
      } catch (e) {
        await log("warn", "ai", "AI günlük özet üretilemedi; kurala dayalı özet yazılıyor", { error: aiErrorMessage(e) }, storeId);
      }
    }
    const f = await dailyFacts(storeId);
    await saveDailySummary(storeId, ruleSummaryText(f), f, "rules");
    return { source: "rules" };
  },

  "ai.discoverCompetitors": async (job) => aiDiscoverCompetitors(job.storeId!) as unknown as Record<string, unknown>,

  "ai.productContent": async (job) => aiProductContent(job.storeId!, job.payload.productId as string) as unknown as Record<string, unknown>,

  "ai.reviews": async (job) => ({ classified: await aiClassifyReviews(job.storeId!, 100) }),

  "report.generate": async (job) => {
    const reportId = job.payload.reportId as string;
    const r = await db().execute(sql`select type from reports where id = ${reportId}`);
    const type = (r.rows[0] as { type: ReportType } | undefined)?.type;
    await fillReport(reportId, type === "ai_strategy" && isAiConfigured() ? (p) => aiStrategyNarrative(job.storeId!, p) : undefined);
    return { reportId };
  },

  "webhook.process": async (job) => {
    const ev = await db().query.webhookEvents.findFirst({ where: eq(webhookEvents.id, Number(job.payload.webhookEventId)) });
    if (!ev?.storeId) return { skipped: true };
    // Ürün / kategori / marka değişikliği: artımlı senkron (silme bilgisi tam senkronla da doğrulanır)
    if (/^(product|category|brand)\//.test(ev.topic)) {
      const mode: SyncMode = ev.topic === "product/delete" ? "full" : "incremental";
      await enqueue("store.sync", { storeId: ev.storeId, payload: { mode }, dedupeKey: `sync:${ev.storeId}`, priority: 3, runAt: new Date(Date.now() + 30_000) });
    }
    await db().update(webhookEvents).set({ processedAt: new Date() }).where(eq(webhookEvents.id, ev.id));
    return { topic: ev.topic };
  },

  "maintenance.cleanup": async () => {
    const jobsPurged = await purgeOldJobs(14);
    const p = pool();
    const logs = await p.query(`delete from system_logs where created_at < now() - interval '30 days'`);
    const sessions = await p.query(`delete from sessions where expires_at < now()`);
    const states = await p.query(`delete from oauth_states where expires_at < now() - interval '1 day'`);
    // Rakip fiyat geçmişini sınırla: 400 günden eski kayıtlar
    const ph = await p.query(`delete from price_history where recorded_at < now() - interval '400 days'`);
    const offers = await p.query(`delete from product_offers where recorded_at < now() - interval '90 days'`);
    return { jobsPurged, logs: logs.rowCount, sessions: sessions.rowCount, states: states.rowCount, priceHistory: ph.rowCount, offers: offers.rowCount };
  },
};

/** Zamanlayıcı: her dakika çağrılır; zamanı gelen periyodik işleri kuyruğa ekler (dedupe ile tekrar etmez). */
export async function schedule(now = new Date()) {
  const p = pool();
  // Mağaza senkronu: artımlı (varsayılan 6 saatte bir) ve günlük tam senkron
  const st = await p.query(`
    select s.id, coalesce((s.settings->>'syncIntervalHours')::int, 6) as every, si.last_sync_at, si.last_full_sync_at
    from stores s join store_integrations si on si.store_id = s.id
    where s.status = 'connected' and si.status = 'connected'`);
  for (const r of st.rows as { id: string; every: number; last_sync_at: Date | null; last_full_sync_at: Date | null }[]) {
    const fullDue = !r.last_full_sync_at || now.getTime() - r.last_full_sync_at.getTime() > 24 * 3600_000;
    const incDue = !r.last_sync_at || now.getTime() - r.last_sync_at.getTime() > r.every * 3600_000;
    if (fullDue || incDue) await enqueue("store.sync", { storeId: r.id, payload: { mode: fullDue ? "full" : "incremental" }, dedupeKey: `sync:${r.id}`, priority: 5 });
  }
  // Rakip taramaları (varsayılan 12 saatte bir)
  const cs = await p.query(`
    select c.id, c.store_id, c.status, c.last_scan_at, coalesce((s.settings->>'scanIntervalHours')::int, 12) as every
    from competitors c join stores s on s.id = c.store_id
    where c.tracking_enabled and c.status in ('active','limited','pending','error')`);
  for (const r of cs.rows as { id: string; store_id: string; status: string; last_scan_at: Date | null; every: number }[]) {
    if (r.status === "pending" && !r.last_scan_at) continue; // analiz işi zaten kuyrukta
    if (!r.last_scan_at || now.getTime() - r.last_scan_at.getTime() > r.every * 3600_000) {
      await enqueue("competitor.scan", { storeId: r.store_id, payload: { competitorId: r.id }, dedupeKey: `scan:${r.id}`, priority: 6 });
    }
  }
  // Günlük analiz: Türkiye saatiyle 07:00'den sonra günde bir kez
  const trHour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Istanbul", hour: "2-digit", hour12: false }).format(now));
  const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Istanbul" }).format(now);
  if (trHour >= 7) {
    const all = await db().select({ id: stores.id }).from(stores).where(sql`${stores.status} in ('connected','disconnected')`);
    for (const s of all) {
      const done = await p.query(`select 1 from jobs where dedupe_key = $1 limit 1`, [`daily:${s.id}:${day}`]);
      if (!done.rowCount) {
        await enqueue("insights.generate", { storeId: s.id, dedupeKey: `daily:${s.id}:${day}`, priority: 6 });
        await enqueue("ai.dailySummary", { storeId: s.id, dedupeKey: `summary:${s.id}:${day}`, priority: 7, runAt: new Date(now.getTime() + 60_000) });
      }
    }
  }
  // Günlük bakım
  const m = await p.query(`select 1 from jobs where dedupe_key = $1 limit 1`, [`cleanup:${day}`]);
  if (!m.rowCount && trHour >= 3) await enqueue("maintenance.cleanup", { dedupeKey: `cleanup:${day}`, priority: 9 });
}
