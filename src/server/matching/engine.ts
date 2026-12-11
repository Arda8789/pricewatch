/**
 * Ürün eşleştirme motoru.
 *
 * Güven puanı (0-100) ve başlangıç eşikleri (testlerle ayarlanabilir: THRESHOLDS):
 *   95-100 çok yüksek · 80-94 yüksek · 60-79 kontrol önerilir · <60 belirsiz
 * Kurallar:
 *   - Geçerli ve aynı GTIN/EAN → 98. İki geçerli GTIN farklıysa en çok 30 (farklı ürün).
 *   - Aynı SKU/MPN: markası da tutuyorsa 92, yoksa 80.
 *   - Başlık benzerliği (kelime Jaccard + trigram) temel puanı verir; marka, model kodu ve teknik değer (18V, 750W, 125mm)
 *     uyumu artırır, çelişkisi düşürür. Fiyat oranı 2,5 katı aşarsa ceza.
 * Hiçbir eşleşme otomatik olarak "onaylı" yapılmaz. Kullanıcının reddettiği çift yeniden önerilmez;
 * kullanıcının onayladığı rakip ürün başka bir ürüne önerilmez.
 */
import { and, eq, inArray, ne } from "drizzle-orm";
import { db } from "../db";
import { competitorProducts, productMatches, storeProducts } from "../db/schema";
import { clamp } from "../lib/stats";
import { fold, isValidGtin, jaccard, modelTokens, normGtin, tokens, trigramSimilarity } from "../lib/text";

export const THRESHOLDS = { veryHigh: 95, high: 80, review: 60, suggestMin: 50, analyticsMin: 80 };

export type MatchInputOwn = { id: string; name: string; sku: string | null; barcode: string | null; brandName: string | null; salePrice: number | null };
export type MatchInputComp = { id: string; title: string | null; sku: string | null; mpn: string | null; gtin: string | null; brand: string | null; price: number | null };

export type MatchScore = { confidence: number; method: "barcode" | "sku" | "title"; reasons: string[] };

const SPEC_RE = /(\d+(?:[.,]\d+)?)\s?(v|w|mm|cm|ml|lt|l|kg|gr|g|ah|nm|inch|in|gb|tb|mah|hp|rpm|m)\b/gi;

export function specTokens(s: string | null | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of fold(s).matchAll(SPEC_RE)) {
    const unit = m[2].toLowerCase().replace(/^lt$/, "l").replace(/^gr$/, "g");
    const val = m[1].replace(",", ".");
    if (!out.has(unit)) out.set(unit, val);
  }
  return out;
}

const alnum = (s: string | null | undefined) => fold(s).replace(/[^a-z0-9]/g, "");

export function confidenceLabel(c: number): "very_high" | "high" | "review" | "uncertain" {
  return c >= THRESHOLDS.veryHigh ? "very_high" : c >= THRESHOLDS.high ? "high" : c >= THRESHOLDS.review ? "review" : "uncertain";
}

export function scorePair(own: MatchInputOwn, comp: MatchInputComp): MatchScore {
  const reasons: string[] = [];
  const title = comp.title || "";
  const ownTokens = tokens(own.name);
  const compTokens = tokens(title);
  const titleSim = 0.6 * jaccard(ownTokens, compTokens) + 0.4 * trigramSimilarity(own.name, title);
  let score = 20 + titleSim * 55;
  reasons.push(`Başlık benzerliği %${Math.round(titleSim * 100)}`);

  const ob = fold(own.brandName);
  const cb = fold(comp.brand);
  const brandInTitle = ob && fold(title).includes(ob);
  let brandMatch = false;
  if (ob && cb) {
    if (ob === cb || ob.includes(cb) || cb.includes(ob)) {
      score += 10;
      brandMatch = true;
      reasons.push("Marka aynı");
    } else {
      score -= 30;
      reasons.push(`Marka farklı (${own.brandName} / ${comp.brand})`);
    }
  } else if (brandInTitle) {
    score += 6;
    brandMatch = true;
    reasons.push("Marka başlıkta geçiyor");
  }

  const om = new Set(modelTokens(own.name));
  const cm = new Set(modelTokens(title));
  if (comp.mpn) cm.add(alnum(comp.mpn));
  if (om.size && cm.size) {
    const shared = [...om].filter((t) => cm.has(t));
    if (shared.length) {
      score += 15;
      reasons.push(`Model kodu aynı (${shared.slice(0, 2).join(", ")})`);
    } else {
      score -= 20;
      reasons.push("Model kodları farklı");
    }
  }

  const os = specTokens(own.name);
  const cs = specTokens(title);
  const conflicts: string[] = [];
  for (const [unit, v] of os) if (cs.has(unit) && Number(cs.get(unit)) !== Number(v)) conflicts.push(`${v}${unit} ≠ ${cs.get(unit)}${unit}`);
  if (conflicts.length) {
    score -= 20;
    reasons.push(`Teknik değer farkı: ${conflicts.slice(0, 2).join(", ")}`);
  }

  if (own.salePrice && comp.price) {
    const ratio = comp.price / own.salePrice;
    if (ratio > 2.5 || ratio < 0.4) {
      score -= 15;
      reasons.push("Fiyatlar arasında olağandışı fark");
    }
  }

  let method: MatchScore["method"] = "title";
  const osku = alnum(own.sku);
  if (osku.length >= 4 && (osku === alnum(comp.sku) || osku === alnum(comp.mpn))) {
    score = Math.max(score, brandMatch ? 92 : 80);
    method = "sku";
    reasons.unshift("Stok kodu / üretici kodu aynı");
  }
  const og = isValidGtin(own.barcode) ? normGtin(own.barcode) : null;
  const cg = isValidGtin(comp.gtin) ? normGtin(comp.gtin) : null;
  if (og && cg) {
    if (og === cg) {
      score = Math.max(score, 98);
      method = "barcode";
      reasons.unshift("Barkod (GTIN/EAN) aynı");
    } else {
      score = Math.min(score, 30);
      reasons.unshift("Barkodlar farklı");
    }
  }
  return { confidence: Math.round(clamp(score, 0, 100)), method, reasons };
}

/** Bir mağazanın (isteğe göre tek rakibinin) ürünlerini eşleştirir; öneri kaydeder. */
export async function runMatching(storeId: string, opts: { competitorId?: string } = {}) {
  const own = await db()
    .select({ id: storeProducts.id, name: storeProducts.name, sku: storeProducts.sku, barcode: storeProducts.barcode, brandName: storeProducts.brandName, salePrice: storeProducts.salePrice })
    .from(storeProducts)
    .where(and(eq(storeProducts.storeId, storeId), ne(storeProducts.status, "deleted")));
  if (!own.length) return { evaluated: 0, suggested: 0 };
  const comps = await db()
    .select()
    .from(competitorProducts)
    .where(and(eq(competitorProducts.storeId, storeId), ne(competitorProducts.status, "removed"), ...(opts.competitorId ? [eq(competitorProducts.competitorId, opts.competitorId)] : [])));
  const compsWithData = comps.filter((c) => c.title);
  if (!compsWithData.length) return { evaluated: 0, suggested: 0 };

  // dizinler
  const byGtin = new Map<string, MatchInputOwn[]>();
  const bySku = new Map<string, MatchInputOwn[]>();
  const byToken = new Map<string, Set<number>>();
  own.forEach((o, i) => {
    const g = isValidGtin(o.barcode) ? normGtin(o.barcode) : null;
    if (g) byGtin.set(g, [...(byGtin.get(g) ?? []), o]);
    const s = alnum(o.sku);
    if (s.length >= 4) bySku.set(s, [...(bySku.get(s) ?? []), o]);
    for (const t of new Set([...tokens(o.name), ...modelTokens(o.name)])) {
      if (t.length < 2) continue;
      if (!byToken.has(t)) byToken.set(t, new Set());
      byToken.get(t)!.add(i);
    }
  });
  const maxDf = Math.max(30, own.length * 0.15);

  const existing = await db()
    .select()
    .from(productMatches)
    .where(and(eq(productMatches.storeId, storeId), inArray(productMatches.competitorProductId, compsWithData.map((c) => c.id))));
  const decided = new Map(existing.map((m) => [`${m.storeProductId}|${m.competitorProductId}`, m]));
  const confirmedComp = new Set(existing.filter((m) => m.status === "confirmed").map((m) => m.competitorProductId));

  let suggested = 0;
  for (const c of compsWithData) {
    if (confirmedComp.has(c.id)) continue;
    const cand = new Map<string, MatchInputOwn>();
    const g = isValidGtin(c.gtin) ? normGtin(c.gtin) : null;
    if (g) for (const o of byGtin.get(g) ?? []) cand.set(o.id, o);
    for (const s of [alnum(c.sku), alnum(c.mpn)]) if (s.length >= 4) for (const o of bySku.get(s) ?? []) cand.set(o.id, o);
    const counts = new Map<number, number>();
    for (const t of new Set([...tokens(c.title), ...modelTokens(c.title)])) {
      const set = byToken.get(t);
      if (!set || set.size > maxDf) continue;
      for (const i of set) counts.set(i, (counts.get(i) ?? 0) + (/\d/.test(t) ? 3 : 1));
    }
    [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15)
      .forEach(([i]) => cand.set(own[i].id, own[i]));
    let best: { o: MatchInputOwn; s: MatchScore } | null = null;
    for (const o of cand.values()) {
      const prev = decided.get(`${o.id}|${c.id}`);
      if (prev?.status === "rejected") continue;
      const s = scorePair(o, c);
      if (!best || s.confidence > best.s.confidence) best = { o, s };
    }
    if (!best || best.s.confidence < THRESHOLDS.suggestMin) continue;
    const prev = decided.get(`${best.o.id}|${c.id}`);
    if (prev) {
      if (prev.status === "suggested" && prev.confidence !== best.s.confidence && prev.method !== "ai") {
        await db().update(productMatches).set({ confidence: best.s.confidence, method: best.s.method, reasons: best.s.reasons }).where(eq(productMatches.id, prev.id));
      }
      continue;
    }
    // Aynı rakip ürün için daha zayıf eski öneriler kaldırılır
    await db().delete(productMatches).where(and(eq(productMatches.competitorProductId, c.id), eq(productMatches.status, "suggested")));
    await db().insert(productMatches).values({ storeId, storeProductId: best.o.id, competitorProductId: c.id, confidence: best.s.confidence, method: best.s.method, reasons: best.s.reasons }).onConflictDoNothing();
    suggested++;
  }
  return { evaluated: compsWithData.length, suggested };
}

export async function decideMatch(storeId: string, matchId: string, userId: string, decision: "confirmed" | "rejected") {
  const m = await db().query.productMatches.findFirst({ where: and(eq(productMatches.storeId, storeId), eq(productMatches.id, matchId)) });
  if (!m) return null;
  await db().update(productMatches).set({ status: decision, decidedBy: userId, decidedAt: new Date() }).where(eq(productMatches.id, m.id));
  if (decision === "confirmed") {
    // Bir rakip ürün yalnızca bir mağaza ürünüyle eşleşir: diğer öneriler kaldırılır
    await db().delete(productMatches).where(and(eq(productMatches.competitorProductId, m.competitorProductId), eq(productMatches.status, "suggested"), ne(productMatches.id, m.id)));
  }
  return { ...m, status: decision };
}

/** Kullanıcının elle yaptığı eşleştirme: onaylı ve %100 güven. */
export async function manualMatch(storeId: string, userId: string, storeProductId: string, competitorProductId: string) {
  const sp = await db().query.storeProducts.findFirst({ where: and(eq(storeProducts.storeId, storeId), eq(storeProducts.id, storeProductId)) });
  const cp = await db().query.competitorProducts.findFirst({ where: and(eq(competitorProducts.storeId, storeId), eq(competitorProducts.id, competitorProductId)) });
  if (!sp || !cp) return null;
  await db().delete(productMatches).where(and(eq(productMatches.competitorProductId, cp.id), ne(productMatches.storeProductId, sp.id), ne(productMatches.status, "rejected")));
  const [m] = await db()
    .insert(productMatches)
    .values({ storeId, storeProductId: sp.id, competitorProductId: cp.id, confidence: 100, method: "manual", reasons: ["Kullanıcı tarafından eşleştirildi"], status: "confirmed", decidedBy: userId, decidedAt: new Date() })
    .onConflictDoUpdate({ target: [productMatches.storeProductId, productMatches.competitorProductId], set: { status: "confirmed", confidence: 100, method: "manual", decidedBy: userId, decidedAt: new Date() } })
    .returning();
  return m;
}
