/** Türkçe metin normalleştirme ve benzerlik yardımcıları (ürün eşleştirme, arama, SEO). */

const TR_MAP: Record<string, string> = { ç: "c", ğ: "g", ı: "i", İ: "i", ö: "o", ş: "s", ü: "u", â: "a", î: "i", û: "u" };

export function trLower(s: string): string {
  return s.replace(/İ/g, "i").replace(/I/g, "ı").toLowerCase();
}

export function fold(s: string | null | undefined): string {
  if (!s) return "";
  return trLower(s)
    .replace(/[çğıöşüâîû]/g, (c) => TR_MAP[c] ?? c)
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9.,/+\-x ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const STOP = new Set(["ve", "ile", "icin", "the", "and", "for", "set", "adet", "yeni", "orijinal", "urun", "ozel", "kampanya", "indirim", "firsat"]);

export function tokens(s: string | null | undefined): string[] {
  return fold(s)
    .replace(/[,/+]/g, " ")
    .split(" ")
    .map((t) => t.replace(/^[.\-]+|[.\-]+$/g, ""))
    .filter((t) => t.length > 0 && !STOP.has(t));
}

/** Model numarası gibi görünen belirteçler: harf+rakam karışımı (GSR 18V-55, A3456, 12V). */
export function modelTokens(s: string | null | undefined): string[] {
  const raw = fold(s).split(/\s+/);
  const out = new Set<string>();
  for (let i = 0; i < raw.length; i++) {
    const t = raw[i].replace(/[^a-z0-9\-.]/g, "");
    if (/[a-z]/.test(t) && /\d/.test(t) && t.length >= 2) out.add(t.replace(/[.\-]/g, ""));
    // "gsr 18v-55" → "gsr18v55"
    if (i + 1 < raw.length && /^[a-z]{2,5}$/.test(t) && /\d/.test(raw[i + 1])) out.add((t + raw[i + 1]).replace(/[^a-z0-9]/g, ""));
  }
  return [...out];
}

export function jaccard(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const A = new Set(a);
  const B = new Set(b);
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

function trigrams(s: string): Set<string> {
  const t = `  ${s} `;
  const out = new Set<string>();
  for (let i = 0; i < t.length - 2; i++) out.add(t.slice(i, i + 3));
  return out;
}

export function trigramSimilarity(a: string, b: string): number {
  const A = trigrams(fold(a));
  const B = trigrams(fold(b));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return (2 * inter) / (A.size + B.size);
}

export function digitsOnly(s: string | null | undefined): string {
  return (s || "").replace(/\D/g, "");
}

/** GTIN/EAN geçerlilik denetimi (8, 12, 13, 14 hane, kontrol basamağı). */
export function isValidGtin(code: string | null | undefined): boolean {
  const d = digitsOnly(code);
  if (![8, 12, 13, 14].includes(d.length) || /^0+$/.test(d)) return false;
  const digits = d.split("").map(Number);
  const check = digits.pop()!;
  const sum = digits.reverse().reduce((s, n, i) => s + n * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

/** GTIN'leri karşılaştırmak için: baştaki sıfırlar atılır (UPC-12 ↔ EAN-13). */
export function normGtin(code: string | null | undefined): string | null {
  const d = digitsOnly(code);
  if (!d) return null;
  return d.replace(/^0+/, "") || null;
}

export function stripHtml(html: string | null | undefined): string {
  return (html || "")
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

export function wordCount(s: string | null | undefined): number {
  const t = stripHtml(s);
  return t ? t.split(" ").length : 0;
}

export function hostOf(u: string): string {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function normalizeDomain(input: string): string {
  let s = (input || "").trim().toLowerCase();
  s = s.replace(/^[a-z]+:\/\//, "").split("/")[0].split("?")[0].split("#")[0];
  return s.replace(/^www\./, "").replace(/\.$/, "");
}
