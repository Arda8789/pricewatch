// RUN_WORKER_INLINE=1 ise arka plan işçisi web sunucusuyla aynı süreçte başlar (yerel geliştirme / tek süreçli kurulum).
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.RUN_WORKER_INLINE === "1") {
    const { startWorker } = await import("./server/jobs/worker");
    startWorker();
  }
}
