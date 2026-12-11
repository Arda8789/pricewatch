/** Arka plan işçisi: npm run worker */
import { startWorker } from "../src/server/jobs/worker";
import { closeDb } from "../src/server/db";

const w = startWorker();
const stop = async () => {
  console.log("[worker] kapanıyor…");
  await w.stop();
  await closeDb();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
