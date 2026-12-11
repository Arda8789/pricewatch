/**
 * Claude API istemcisi (resmi @anthropic-ai/sdk). Yapılandırma docs/AI_SYSTEM.md'de.
 * - Model: AI_MODEL (varsayılan claude-opus-5-5), uyarlamalı düşünme, effort "medium".
 * - Sunucu tarafı yedek model (server-side fallback, "default"): güvenlik sınıflandırıcısı reddederse API aynı isteği
 *   uygun bir modelde yeniden çalıştırır.
 * - Adres her zaman açıkça verilir (AI_BASE_URL yoksa resmi API); ortamdaki başka ANTHROPIC_BASE_URL değerleri devralınmaz.
 * - API anahtarı yalnızca sunucuda; istemciye hiçbir zaman gönderilmez.
 */
import Anthropic from "@anthropic-ai/sdk";
import { env } from "../env";

export class AiNotConfiguredError extends Error {
  constructor() {
    super("AI servisi yapılandırılmamış. Sunucu ortamına ANTHROPIC_API_KEY eklenmeli (bkz. docs/ENVIRONMENT_SETUP.md).");
  }
}

let cached: { key: string; client: Anthropic } | null = null;

export function aiClient(): Anthropic {
  const key = env().ANTHROPIC_API_KEY;
  if (!key) throw new AiNotConfiguredError();
  const cacheKey = `${key.slice(-6)}|${env().AI_BASE_URL ?? ""}`;
  if (!cached || cached.key !== cacheKey) {
    cached = {
      key: cacheKey,
      client: new Anthropic({ apiKey: key, baseURL: env().AI_BASE_URL || "https://api.anthropic.com", maxRetries: 2, timeout: 120_000 }),
    };
  }
  return cached.client;
}

export function aiModel() {
  return env().AI_MODEL;
}

export function isAiConfigured() {
  return Boolean(env().ANTHROPIC_API_KEY);
}

/** Bütün çağrılarda ortak parametreler. */
export function baseParams() {
  return {
    model: aiModel(),
    thinking: { type: "adaptive" as const },
    output_config: { effort: (process.env.AI_EFFORT as "low" | "medium" | "high" | undefined) ?? "medium" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default" as const,
  };
}

export function textOf(content: Anthropic.Beta.BetaContentBlock[]): string {
  return content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
}

/** AI hatasını kullanıcıya gösterilebilir Türkçe mesaja çevirir (gizli bilgi içermez). */
export function aiErrorMessage(e: unknown): string {
  if (e instanceof AiNotConfiguredError) return e.message;
  if (e instanceof Anthropic.AuthenticationError) return "AI servisi anahtarı geçersiz.";
  if (e instanceof Anthropic.PermissionDeniedError) return "AI servisi bu işlem için yetki vermedi.";
  if (e instanceof Anthropic.RateLimitError) return "AI servisi şu an yoğun (hız sınırı). Biraz sonra tekrar deneyin.";
  if (e instanceof Anthropic.BadRequestError) return "AI isteği reddedildi (geçersiz istek).";
  if (e instanceof Anthropic.APIConnectionError) return "AI servisine ulaşılamadı.";
  if (e instanceof Anthropic.APIError) return `AI servisi hatası (${e.status ?? "bilinmiyor"}).`;
  return "AI analizi tamamlanamadı.";
}
