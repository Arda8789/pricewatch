/**
 * Aksiyon merkezi: öneriler yapılabilir görevlere dönüşür. AI önerileri doğrudan uygulanmaz; görev önce "suggested"
 * durumunda gelir, kullanıcı kabul eder / reddeder / tamamlar. Her durum değişikliği `task_events`e ve kabul / ret
 * kararları mağazanın AI hafızasına ("decision") yazılır; böylece sonraki öneriler geçmiş kararları dikkate alır.
 */
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db";
import { aiMemory, insights, taskEvents, tasks } from "./db/schema";
import { badRequest, notFound } from "./lib/errors";

export const TASK_STATUSES = ["suggested", "accepted", "in_progress", "done", "rejected"] as const;
export const TASK_CATEGORIES = ["price", "product", "seo", "campaign", "competitor", "content", "stock", "review"] as const;

export const taskInputSchema = z.object({
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().max(4000).optional(),
  category: z.enum(TASK_CATEGORIES).default("product"),
  priority: z.number().int().min(1).max(4).default(3),
  expectedImpact: z.string().trim().max(500).optional(),
  period: z.enum(["daily", "weekly"]).default("weekly"),
  dueAt: z.coerce.date().optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
});

export async function createTask(storeId: string, input: z.infer<typeof taskInputSchema>, opts: { source?: "ai" | "user" | "insight" | "rules"; userId?: string | null; insightId?: string | null } = {}) {
  const source = opts.source ?? "user";
  const [t] = await db()
    .insert(tasks)
    .values({
      storeId,
      title: input.title,
      description: input.description ?? null,
      category: input.category,
      priority: input.priority,
      expectedImpact: input.expectedImpact ?? null,
      period: input.period,
      dueAt: input.dueAt ?? null,
      payload: input.payload ?? {},
      // Kullanıcının kendi eklediği görev doğrudan kabul edilmiş sayılır; AI / sistem önerisi onay bekler.
      status: source === "user" ? "accepted" : "suggested",
      source,
      createdBy: opts.userId ?? null,
      insightId: opts.insightId ?? null,
    })
    .returning();
  await db().insert(taskEvents).values({ taskId: t.id, storeId, status: t.status, note: source === "user" ? "Görev oluşturuldu" : "Öneri olarak eklendi", userId: opts.userId ?? null });
  return t;
}

export async function insightToTask(storeId: string, insightId: string, userId: string) {
  const i = await db().query.insights.findFirst({ where: and(eq(insights.storeId, storeId), eq(insights.id, insightId)) });
  if (!i) throw notFound("Kayıt bulunamadı.");
  const cat = (TASK_CATEGORIES as readonly string[]).includes(i.category) ? (i.category as (typeof TASK_CATEGORIES)[number]) : "product";
  const t = await createTask(
    storeId,
    { title: i.title, description: [i.description, i.recommendation].filter(Boolean).join("\n\nÖneri: "), category: cat, priority: i.priority, expectedImpact: i.impact ?? undefined, period: i.priority <= 2 ? "daily" : "weekly", payload: { refs: i.refs, data: i.data } },
    { source: "insight", userId, insightId: i.id },
  );
  // Kullanıcı kendisi dönüştürdüğü için doğrudan kabul edilmiş sayılır
  await updateTaskStatus(storeId, t.id, "accepted", userId, "Fırsat/tehdit kaydından oluşturuldu");
  await db().update(insights).set({ status: "converted", updatedAt: new Date() }).where(eq(insights.id, i.id));
  return { ...t, status: "accepted" };
}

export async function updateTaskStatus(storeId: string, taskId: string, status: (typeof TASK_STATUSES)[number], userId: string | null, note?: string) {
  const t = await db().query.tasks.findFirst({ where: and(eq(tasks.storeId, storeId), eq(tasks.id, taskId)) });
  if (!t) throw notFound("Görev bulunamadı.");
  if (!TASK_STATUSES.includes(status)) throw badRequest("Geçersiz durum.");
  await db()
    .update(tasks)
    .set({ status, updatedAt: new Date(), completedAt: status === "done" ? new Date() : null })
    .where(eq(tasks.id, t.id));
  await db().insert(taskEvents).values({ taskId: t.id, storeId, status, note: note ?? null, userId });
  if (t.source !== "user" && (status === "accepted" || status === "rejected" || status === "done")) {
    const verb = status === "rejected" ? "reddetti" : status === "done" ? "tamamladı" : "kabul etti";
    await db()
      .insert(aiMemory)
      .values({ storeId, kind: "decision", source: "system", importance: 2, content: `Kullanıcı "${t.title}" önerisini ${verb}${note ? ` (not: ${note})` : ""}.` });
  }
  return { ...t, status };
}

export async function listTasks(storeId: string, opts: { status?: string[]; period?: string } = {}) {
  const where = [eq(tasks.storeId, storeId)];
  if (opts.status?.length) where.push(inArray(tasks.status, opts.status));
  if (opts.period) where.push(eq(tasks.period, opts.period));
  return db().select().from(tasks).where(and(...where)).orderBy(tasks.priority, desc(tasks.createdAt)).limit(500);
}

export async function taskHistory(storeId: string, taskId: string) {
  return db().select().from(taskEvents).where(and(eq(taskEvents.storeId, storeId), eq(taskEvents.taskId, taskId))).orderBy(taskEvents.createdAt);
}

export async function taskCounts(storeId: string) {
  const r = await db()
    .select({ status: tasks.status, n: sql<number>`count(*)::int` })
    .from(tasks)
    .where(eq(tasks.storeId, storeId))
    .groupBy(tasks.status);
  return Object.fromEntries(r.map((x) => [x.status, x.n])) as Record<string, number>;
}
