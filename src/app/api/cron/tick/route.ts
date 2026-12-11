import { timingSafeEqual } from "node:crypto";
import { tick } from "@/server/jobs/serverless";
import { env } from "@/server/env";

export const maxDuration = 300;

function authorized(req: Request) {
  const secret = env().CRON_SECRET;
  if (!secret) return false;
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

export async function GET(req: Request) {
  if (!authorized(req)) return new Response("Yetkisiz", { status: 401 });
  const res = await tick(270_000);
  return Response.json({ ok: true, ...res });
}
