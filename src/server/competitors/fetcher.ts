/**
 * Dış sitelere kibar ve güvenli istek.
 * - Yalnızca http(s); iç ağ / loopback / link-local adreslere istek yok (SSRF koruması; her yönlendirmede yeniden denetlenir).
 * - robots.txt'ye uyulur (PriceWatchBot ve * grupları, Allow/Disallow en uzun eşleşme, Crawl-delay). 24 saat önbellek.
 * - Alan adı başına en az 3 sn (ya da Crawl-delay) bekleme; 403/429/503'te alan adı bir süre dinlendirilir.
 * - Zaman aşımı 20 sn, en çok 3 MB yanıt. Kimliğimizi saklamayan bir User-Agent kullanılır.
 * - Erişim engellerini (CAPTCHA, bot koruması) aşmaya çalışılmaz; engel kullanıcıya açıkça bildirilir.
 */
import dns from "node:dns/promises";
import net from "node:net";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { hostStates } from "../db/schema";
import { env } from "../env";

export type FetchResult = {
  ok: boolean;
  status: number; // 0: ağ hatası
  url: string; // son adres (yönlendirmelerden sonra)
  contentType: string;
  body: string;
  error?: string;
  blockedBy?: "robots" | "host_backoff" | "private_address" | "bot_protection";
};

const minDelayMs = () => Number(process.env.CRAWL_MIN_DELAY_MS ?? 3000);
const MAX_BYTES = 3 * 1024 * 1024;
const lastHit = new Map<string, number>();

export function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80") || v.startsWith("::ffff:127.") || v.startsWith("::ffff:10.") || v.startsWith("::ffff:192.168.");
}

export async function assertPublicUrl(u: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(u);
  } catch {
    throw new Error("Geçersiz adres.");
  }
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Yalnızca http ve https adresleri desteklenir.");
  if (url.username || url.password) throw new Error("Adreste kullanıcı bilgisi olamaz.");
  if (env().ALLOW_PRIVATE_HOSTS === "1") return url;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) throw new Error("İç ağ adreslerine istek gönderilmez.");
  const addrs = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true })).map((a) => a.address);
  if (!addrs.length || addrs.some(isPrivateIp)) throw new Error("İç ağ adreslerine istek gönderilmez.");
  return url;
}

// ───────────────────────────── robots.txt

type RobotsRules = { allow: string[]; disallow: string[]; crawlDelay: number | null; sitemaps: string[] };

export function parseRobots(txt: string, agent = "pricewatchbot"): RobotsRules {
  const groups: { agents: string[]; allow: string[]; disallow: string[]; delay: number | null }[] = [];
  const sitemaps: string[] = [];
  let cur: (typeof groups)[number] | null = null;
  let lastWasAgent = false;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const k = line.slice(0, idx).trim().toLowerCase();
    const v = line.slice(idx + 1).trim();
    if (k === "sitemap") {
      sitemaps.push(v);
      continue;
    }
    if (k === "user-agent") {
      if (!cur || !lastWasAgent) {
        cur = { agents: [], allow: [], disallow: [], delay: null };
        groups.push(cur);
      }
      cur.agents.push(v.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!cur) continue;
    if (k === "allow" && v) cur.allow.push(v);
    else if (k === "disallow" && v) cur.disallow.push(v);
    else if (k === "crawl-delay") cur.delay = Number(v) || null;
  }
  const specific = groups.filter((g) => g.agents.some((a) => a !== "*" && agent.startsWith(a)));
  const chosen = specific.length ? specific : groups.filter((g) => g.agents.includes("*"));
  return {
    allow: chosen.flatMap((g) => g.allow),
    disallow: chosen.flatMap((g) => g.disallow),
    crawlDelay: chosen.map((g) => g.delay).find((d) => d !== null) ?? null,
    sitemaps,
  };
}

function ruleMatch(path: string, rule: string): boolean {
  const re = "^" + rule.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$");
  return new RegExp(re.endsWith("$") ? re : re).test(path);
}

export function robotsAllows(rules: RobotsRules, pathWithQuery: string): boolean {
  let best: { len: number; allow: boolean } | null = null;
  for (const r of rules.allow) if (ruleMatch(pathWithQuery, r) && (!best || r.length >= best.len)) best = { len: r.length, allow: true };
  for (const r of rules.disallow) if (ruleMatch(pathWithQuery, r) && (!best || r.length > best.len)) best = { len: r.length, allow: false };
  return best ? best.allow : true;
}

async function rawFetch(url: string, maxRedirects = 5): Promise<FetchResult> {
  let current = url;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    try {
      await assertPublicUrl(current);
    } catch (e) {
      return { ok: false, status: 0, url: current, contentType: "", body: "", error: (e as Error).message, blockedBy: "private_address" };
    }
    let res: Response;
    try {
      res = await fetch(current, {
        redirect: "manual",
        headers: { "User-Agent": env().CRAWLER_USER_AGENT, Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", "Accept-Language": "tr-TR,tr;q=0.9" },
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      return { ok: false, status: 0, url: current, contentType: "", body: "", error: `Ağ hatası: ${(e as Error).message}` };
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      current = new URL(res.headers.get("location")!, current).toString();
      continue;
    }
    const reader = res.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_BYTES) {
          await reader.cancel();
          break;
        }
        chunks.push(value);
      }
    }
    const body = Buffer.concat(chunks).toString("utf8");
    return { ok: res.ok, status: res.status, url: current, contentType: res.headers.get("content-type") || "", body };
  }
  return { ok: false, status: 0, url: current, contentType: "", body: "", error: "Çok fazla yönlendirme." };
}

async function hostState(host: string) {
  return db().query.hostStates.findFirst({ where: eq(hostStates.host, host) });
}

export async function getRobots(origin: string): Promise<{ rules: RobotsRules; status: number }> {
  const host = new URL(origin).host;
  const st = await hostState(host);
  if (st?.robotsFetchedAt && Date.now() - st.robotsFetchedAt.getTime() < 24 * 3600_000) {
    return { rules: parseRobots(st.robotsTxt || ""), status: st.robotsStatus ?? 0 };
  }
  const r = await rawFetch(`${origin}/robots.txt`);
  // 4xx: robots.txt yok → kısıt yok. 5xx / ağ hatası: belirsiz → temkinli davranılıp tarama yapılmaz.
  const txt = r.ok ? r.body.slice(0, 500_000) : r.status >= 400 && r.status < 500 ? "" : "User-agent: *\nDisallow: /";
  await db()
    .insert(hostStates)
    .values({ host, robotsTxt: txt, robotsStatus: r.status, robotsFetchedAt: new Date(), crawlDelaySec: parseRobots(txt).crawlDelay })
    .onConflictDoUpdate({ target: hostStates.host, set: { robotsTxt: txt, robotsStatus: r.status, robotsFetchedAt: new Date(), crawlDelaySec: parseRobots(txt).crawlDelay } });
  return { rules: parseRobots(txt), status: r.status };
}

const BOT_WALL = /captcha|cf-chl|challenge-platform|access denied|robot check|are you a robot|px-captcha|distil_r_captcha/i;

/** Kibar getir: robots.txt, alan adı bekleme süresi, engel tespiti. */
export async function politeFetch(url: string, opts: { ignoreRobots?: boolean } = {}): Promise<FetchResult> {
  let u: URL;
  try {
    u = await assertPublicUrl(url);
  } catch (e) {
    return { ok: false, status: 0, url, contentType: "", body: "", error: (e as Error).message, blockedBy: "private_address" };
  }
  const host = u.host;
  const st = await hostState(host);
  if (st?.blockedUntil && st.blockedUntil > new Date()) {
    return { ok: false, status: 0, url, contentType: "", body: "", error: `Site bir süre dinlendiriliyor (${st.blockedUntil.toISOString()} sonrasına kadar).`, blockedBy: "host_backoff" };
  }
  if (!opts.ignoreRobots) {
    const { rules } = await getRobots(u.origin);
    if (!robotsAllows(rules, u.pathname + u.search)) {
      return { ok: false, status: 0, url, contentType: "", body: "", error: "Sitenin robots.txt dosyası bu sayfanın otomatik okunmasına izin vermiyor.", blockedBy: "robots" };
    }
  }
  const delay = Math.max(minDelayMs(), (st?.crawlDelaySec ?? 0) * 1000);
  const last = Math.max(lastHit.get(host) ?? 0, st?.lastRequestAt?.getTime() ?? 0);
  const wait = last + delay - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, Math.min(wait, 60_000)));
  lastHit.set(host, Date.now());

  const r = await rawFetch(url);
  const blocked = [403, 429, 503].includes(r.status) || (r.status === 200 && r.body.length < 20_000 && BOT_WALL.test(r.body.slice(0, 20_000)) && !/application\/ld\+json/i.test(r.body));
  const errors = blocked ? (st?.consecutiveErrors ?? 0) + 1 : 0;
  const blockedUntil = blocked ? new Date(Date.now() + Math.min(24 * 3600_000, 15 * 60_000 * 2 ** Math.min(errors - 1, 6))) : null;
  await db()
    .insert(hostStates)
    .values({ host, lastRequestAt: new Date(), consecutiveErrors: errors, blockedUntil })
    .onConflictDoUpdate({ target: hostStates.host, set: { lastRequestAt: new Date(), consecutiveErrors: errors, blockedUntil } });
  if (blocked) return { ...r, ok: false, error: `Site otomatik erişimi engelledi (HTTP ${r.status}). Bot koruması aşılmaya çalışılmaz.`, blockedBy: "bot_protection" };
  return r;
}

export function resetFetcherMemory() {
  lastHit.clear();
}
