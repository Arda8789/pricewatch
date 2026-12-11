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

// Vercel'de bir çağrı en fazla 300 sn sürer: 6 dakikadan uzun "çalışıyor" görünen iş ölmüştür.
const STALE_MIN = 6;

export async function tick(budgetMs: number) {
  const start = Date.now();
  await requeueStale(STALE_MIN);
  await schedule();
  const processed = await drain({ deadline: start + budgetMs - 60_000, jobDeadline: start + budgetMs, max: 200 });
  return { processed };
}

let draining = false;
export async function drainBriefly() {
  if (draining) return;
  draining = true;
  const start = Date.now();
  try {
    await requeueStale(STALE_MIN);
    // Yeni iş en çok 60 sn boyunca alınır; uzun işler (senkron) 230. saniyede durumunu saklayıp sırayı bırakır.
    await drain({ deadline: start + 60_000, jobDeadline: start + 230_000, max: 20 });
  } catch (e) {
    console.error("[drain]", (e as Error).message);
  } finally {
    draining = false;
  }
}
