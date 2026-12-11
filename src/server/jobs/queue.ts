/**
 * PostgreSQL tabanlı iş kuyruğu.
 * - İşler `jobs` tablosunda; işçiler `FOR UPDATE SKIP LOCKED` ile iş alır (birden çok işçi güvenle çalışır).
 * - Başarısız iş üstel bekleme ile `max_attempts` kadar yeniden denenir.
 * - `dedupe_key`: aynı anahtarlı bir iş kuyrukta/çalışırken ikincisi eklenmez (ör. aynı mağazanın senkronu).
 * - Takılı kalan iş (işçi çöktü): `locked_at` 30 dakikadan eskiyse yeniden kuyruğa alınır.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { db, pool } from "../db";
import { jobs, type JobProgress } from "../db/schema";

export type Job = typeof jobs.$inferSelect;

export type EnqueueOptions = {
  storeId?: string | null;
  payload?: Record<string, unknown>;
  priority?: number; // küçük = önce
  runAt?: Date;
  maxAttempts?: number;
  dedupeKey?: string;
  progress?: JobProgress;
};

/** İşi kuyruğa ekler. Aynı dedupeKey ile aktif bir iş varsa onu döndürür. */
export async function enqueue(type: string, opts: EnqueueOptions = {}): Promise<Job> {
  const values = {
    type,
    storeId: opts.storeId ?? null,
    payload: opts.payload ?? {},
    priority: opts.priority ?? 5,
    runAt: opts.runAt ?? new Date(),
    maxAttempts: opts.maxAttempts ?? 3,
    dedupeKey: opts.dedupeKey ?? null,
    progress: opts.progress ?? {},
  };
  if (opts.dedupeKey) {
    const inserted = await db()
      .insert(jobs)
      .values(values)
      .onConflictDoNothing({ target: jobs.dedupeKey, where: sql`status in ('queued','running') and dedupe_key is not null` })
      .returning();
    if (inserted.length) return inserted[0];
    const existing = await db()
      .select()
      .from(jobs)
      .where(and(eq(jobs.dedupeKey, opts.dedupeKey), sql`${jobs.status} in ('queued','running')`))
      .limit(1);
    if (existing.length) return existing[0];
  }
  const [j] = await db().insert(jobs).values(values).returning();
  return j;
}

/** Sıradaki çalıştırılabilir işi kilitleyerek alır. */
export async function claimNext(workerId: string, types?: string[]): Promise<Job | null> {
  const typeFilter = types?.length ? `and type = any($2::text[])` : "";
  const params: unknown[] = [workerId];
  if (types?.length) params.push(types);
  const res = await pool().query(
    `update jobs set status='running', locked_at=now(), locked_by=$1, started_at=coalesce(started_at, now()), attempts=attempts+1
     where id = (
       select id from jobs
       where status='queued' and run_at <= now() ${typeFilter}
       order by priority asc, run_at asc, id asc
       for update skip locked
       limit 1
     )
     returning *`,
    params,
  );
  if (!res.rows.length) return null;
  return rowToJob(res.rows[0]);
}

function rowToJob(r: Record<string, unknown>): Job {
  return {
    id: Number(r.id),
    storeId: (r.store_id as string) ?? null,
    type: r.type as string,
    payload: (r.payload as Record<string, unknown>) ?? {},
    status: r.status as string,
    priority: r.priority as number,
    attempts: r.attempts as number,
    maxAttempts: r.max_attempts as number,
    runAt: r.run_at as Date,
    lockedAt: (r.locked_at as Date) ?? null,
    lockedBy: (r.locked_by as string) ?? null,
    progress: (r.progress as JobProgress) ?? {},
    result: (r.result as Record<string, unknown>) ?? null,
    lastError: (r.last_error as string) ?? null,
    dedupeKey: (r.dedupe_key as string) ?? null,
    createdAt: r.created_at as Date,
    startedAt: (r.started_at as Date) ?? null,
    finishedAt: (r.finished_at as Date) ?? null,
  };
}

export async function completeJob(id: number, result: Record<string, unknown> = {}) {
  await db().update(jobs).set({ status: "done", result, finishedAt: new Date(), lockedAt: null, lockedBy: null }).where(eq(jobs.id, id));
}

/** Başarısız işi yeniden kuyruğa alır ya da kalıcı olarak başarısız işaretler. */
export async function failJob(job: Job, error: unknown, opts: { retryable?: boolean } = {}) {
  const msg = (error instanceof Error ? error.message : String(error)).slice(0, 2000);
  const retry = opts.retryable !== false && job.attempts < job.maxAttempts;
  if (retry) {
    const delaySec = Math.min(3600, 30 * 2 ** (job.attempts - 1));
    await db()
      .update(jobs)
      .set({ status: "queued", lastError: msg, runAt: new Date(Date.now() + delaySec * 1000), lockedAt: null, lockedBy: null })
      .where(eq(jobs.id, job.id));
  } else {
    await db().update(jobs).set({ status: "failed", lastError: msg, finishedAt: new Date(), lockedAt: null, lockedBy: null }).where(eq(jobs.id, job.id));
  }
  return retry;
}

/** Süreye sığmayan işi, deneme sayısını harcamadan yeni durumuyla hemen yeniden kuyruğa alır. */
export async function continueJob(id: number, payload: Record<string, unknown>) {
  await pool().query(
    `update jobs set status='queued', payload=$2::jsonb, run_at=now(), locked_at=null, locked_by=null, attempts=greatest(attempts-1,0) where id=$1`,
    [id, JSON.stringify(payload)],
  );
}

export async function setProgress(id: number, progress: JobProgress) {
  await db().update(jobs).set({ progress }).where(eq(jobs.id, id));
}

export async function getJob(id: number) {
  return db().query.jobs.findFirst({ where: eq(jobs.id, id) });
}

export async function latestJob(storeId: string, type: string) {
  const r = await db().select().from(jobs).where(and(eq(jobs.storeId, storeId), eq(jobs.type, type))).orderBy(desc(jobs.id)).limit(1);
  return r[0] ?? null;
}

/** Çöken işçiden kalan işleri yeniden kuyruğa alır. */
export async function requeueStale(maxMinutes = 30) {
  const r = await pool().query(
    `update jobs set status='queued', locked_at=null, locked_by=null, last_error=coalesce(last_error,'') || ' [işçi zaman aşımı]'
     where status='running' and locked_at < now() - ($1 || ' minutes')::interval returning id`,
    [String(maxMinutes)],
  );
  return r.rowCount ?? 0;
}

/** Eski tamamlanmış işleri siler (veri temizliği). */
export async function purgeOldJobs(days = 14) {
  const r = await pool().query(`delete from jobs where status in ('done','cancelled','failed') and finished_at < now() - ($1 || ' days')::interval`, [String(days)]);
  return r.rowCount ?? 0;
}
