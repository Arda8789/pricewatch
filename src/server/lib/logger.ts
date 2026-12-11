/**
 * Sistem kayıtları: konsol + system_logs tablosu. Gizli bilgiler (token, secret, password, authorization)
 * kayda yazılmadan önce maskelenir.
 */
import { db } from "../db";
import { systemLogs } from "../db/schema";

const SECRET_KEYS = /(token|secret|password|authorization|cookie|api[_-]?key|code)$/i;

export function redact(v: unknown, depth = 0): unknown {
  if (depth > 5) return "[derin]";
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => redact(x, depth + 1));
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      out[k] = SECRET_KEYS.test(k) ? "[gizli]" : redact(val, depth + 1);
    }
    return out;
  }
  if (typeof v === "string") {
    return v.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/g, "$1[gizli]").slice(0, 2000);
  }
  return v;
}

type Level = "debug" | "info" | "warn" | "error";

export async function log(level: Level, source: string, message: string, meta: Record<string, unknown> = {}, storeId?: string | null) {
  const safe = redact(meta) as Record<string, unknown>;
  const line = `[${source}] ${message}`;
  if (process.env.NODE_ENV !== "test" || level === "error") {
    (level === "error" ? console.error : level === "warn" ? console.warn : console.log)(line, Object.keys(safe).length ? JSON.stringify(safe).slice(0, 500) : "");
  }
  if (level === "debug") return;
  try {
    await db().insert(systemLogs).values({ level, source, message: message.slice(0, 2000), meta: safe, storeId: storeId ?? null });
  } catch {
    /* kayıt yazılamazsa uygulama durmaz */
  }
}
