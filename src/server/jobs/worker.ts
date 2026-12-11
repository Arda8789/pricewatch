/**
 * Arka plan işçisi. `npm run worker` ile ayrı süreç olarak (önerilen) ya da RUN_WORKER_INLINE=1 ile web sunucusunun
 * içinde çalışır. Aynı anda `WORKER_CONCURRENCY` (varsayılan 3) iş yürütür; zamanlayıcı dakikada bir çalışır.
 */
import os from "node:os";
import { log } from "../lib/logger";
import { HANDLERS, schedule, type JobContext } from "./handlers";
import { claimNext, completeJob, continueJob, failJob, requeueStale, type Job } from "./queue";

const g = globalThis as unknown as { __pwWorker?: { stop: () => Promise<void> } };

export async function runJob(job: Job, ctx: JobContext = {}) {
  const handler = HANDLERS[job.type];
  if (!handler) {
    await failJob(job, new Error(`Bilinmeyen iş türü: ${job.type}`), { retryable: false });
    return;
  }
  try {
    const result = (await handler(job, ctx)) as Record<string, unknown> | void;
    if (result && typeof result === "object" && "__continue" in result) {
      await continueJob(job.id, result.__continue as Record<string, unknown>);
      return;
    }
    await completeJob(job.id, result ?? {});
  } catch (e) {
    const retryable = (e as { retryable?: boolean }).retryable !== false;
    const willRetry = await failJob(job, e, { retryable });
    await log(willRetry ? "warn" : "error", "worker", `İş başarısız: ${job.type}`, { jobId: job.id, error: (e as Error).message, willRetry }, job.storeId);
  }
}

/** Kuyruktaki işleri bitene kadar çalıştırır (testler ve tek seferlik komutlar için). */
export async function drain(opts: { types?: string[]; max?: number; deadline?: number; jobDeadline?: number } = {}) {
  let n = 0;
  for (;;) {
    if (opts.deadline && Date.now() > opts.deadline) break;
    const job = await claimNext(`drain-${process.pid}`, opts.types);
    if (!job) break;
    await runJob(job, { deadline: opts.jobDeadline ?? opts.deadline });
    if (++n >= (opts.max ?? 500)) break;
  }
  return n;
}

export function startWorker(opts: { concurrency?: number; pollMs?: number } = {}) {
  if (g.__pwWorker) return g.__pwWorker;
  const id = `${os.hostname()}-${process.pid}`;
  const concurrency = opts.concurrency ?? Number(process.env.WORKER_CONCURRENCY || 3);
  const pollMs = opts.pollMs ?? 2000;
  let running = true;
  const loops: Promise<void>[] = [];
  for (let i = 0; i < concurrency; i++) {
    loops.push(
      (async () => {
        while (running) {
          try {
            const job = await claimNext(`${id}#${i}`);
            if (job) await runJob(job);
            else await new Promise((r) => setTimeout(r, pollMs));
          } catch (e) {
            console.error("[worker]", (e as Error).message);
            await new Promise((r) => setTimeout(r, 5000));
          }
        }
      })(),
    );
  }
  const tick = async () => {
    try {
      await requeueStale(30);
      await schedule();
    } catch (e) {
      console.error("[scheduler]", (e as Error).message);
    }
  };
  void tick();
  const timer = setInterval(tick, 60_000);
  console.log(`[worker] başladı (${id}, eşzamanlı iş: ${concurrency})`);
  g.__pwWorker = {
    stop: async () => {
      running = false;
      clearInterval(timer);
      await Promise.all(loops);
      g.__pwWorker = undefined;
    },
  };
  return g.__pwWorker;
}
