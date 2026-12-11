const tz = "Europe/Istanbul";

export function money(n: number | null | undefined, currency = "TRY") {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  try {
    return new Intl.NumberFormat("tr-TR", { style: "currency", currency: currency === "TL" ? "TRY" : currency, maximumFractionDigits: n >= 1000 ? 0 : 2 }).format(n);
  } catch {
    return `${n.toLocaleString("tr-TR")} ${currency}`;
  }
}

export function num(n: number | null | undefined, digits = 0) {
  if (n === null || n === undefined) return "—";
  return n.toLocaleString("tr-TR", { maximumFractionDigits: digits });
}

export function pct(n: number | null | undefined, signed = true) {
  if (n === null || n === undefined) return "—";
  return `${signed && n > 0 ? "+" : ""}%${Math.abs(n) < 10 ? n.toFixed(1).replace(".", ",") : Math.round(n)}`.replace("%-", "−%");
}

export function dateTime(d: string | Date | null | undefined) {
  if (!d) return "—";
  return new Date(d).toLocaleString("tr-TR", { timeZone: tz, day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function dateOnly(d: string | Date | null | undefined) {
  if (!d) return "—";
  return new Date(d).toLocaleDateString("tr-TR", { timeZone: tz, day: "2-digit", month: "short", year: "numeric" });
}

export function relTime(d: string | Date | null | undefined) {
  if (!d) return "—";
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 45) return "az önce";
  if (s < 3600) return `${Math.round(s / 60)} dk önce`;
  if (s < 86400) return `${Math.round(s / 3600)} sa önce`;
  if (s < 86400 * 7) return `${Math.round(s / 86400)} gün önce`;
  return dateOnly(d);
}

export function greeting() {
  const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", hour12: false }).format(new Date()));
  return h < 6 ? "İyi geceler" : h < 12 ? "Günaydın" : h < 18 ? "İyi günler" : "İyi akşamlar";
}
