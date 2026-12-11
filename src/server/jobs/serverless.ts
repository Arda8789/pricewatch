/**
 * Sunucusuz (Vercel) kurulum: sürekli çalışan işçi yok. İşler iki yoldan işlenir:
 * 1) Her API isteğinden sonra (after) birkaç iş, 2) /api/cron/tick zamanlanmış çağrısı.
 * Ayrıntı: docs/ENVIRONMENT_SETUP.md → Vercel.
 */
import { requeueStale } from "./queue";
import { schedule } from "./handlers";
import { drain } from "./worker";
import { env } from "../env";

export function drainAfterRequestEnabled() {
  const v = env().DRAIN_AFTER_REQUEST;
  return v ? v === "1" : Boolean(process.env.VERCEL);
}

export async function tick(budgetMs: number) {
  const deadline = Date.now() + budgetMs;
  await requeueStale(30);
  await schedule();
  const processed = await drain({ deadline, max: 200 });
  return { processed };
}

let draining = false;
export async function drainBriefly(budgetMs = 45_000) {
  if (draining) return;
  draining = true;
  try {
    await drain({ deadline: Date.now() + budgetMs, max: 20 });
  } catch (e) {
    console.error("[drain]", (e as Error).message);
  } finally {
    draining = false;
  }
}
