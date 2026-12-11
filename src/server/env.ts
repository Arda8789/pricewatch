/**
 * Sunucu ayarları. Gizli bilgiler yalnızca ortam değişkenlerinden okunur ve hiçbir zaman istemciye gönderilmez.
 * Ayrıntı: docs/ENVIRONMENT_SETUP.md
 */
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  DATABASE_URL: z.string().min(1).default("postgres://pricewatch:pricewatch_dev@localhost:5432/pricewatch"),
  APP_URL: z.string().url().default("http://localhost:3000"),
  // 32 baytlık anahtar (64 karakter hex). Mağaza erişim anahtarlarını şifreler; kaybolursa mağazalar yeniden bağlanmalıdır.
  ENCRYPTION_KEY: z.string().optional(),
  // İsteğe bağlı: IdeaSoft App Store uygulamasının ortak anahtarları. Boşsa her mağaza kendi API kaydını girer.
  IDEASOFT_CLIENT_ID: z.string().optional(),
  IDEASOFT_CLIENT_SECRET: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  AI_MODEL: z.string().default("claude-opus-5-5"),
  // Yalnızca test / vekil için: AI istekleri bu adrese gider. Boşsa resmi API adresi kullanılır.
  AI_BASE_URL: z.string().url().optional(),
  CRAWLER_USER_AGENT: z.string().default("PriceWatchBot/1.0 (+https://pricewatch.app/bot)"),
  // Arka plan işçisini web sunucusuyla aynı süreçte çalıştır (yerel geliştirme). Üretimde ayrı süreç önerilir.
  RUN_WORKER_INLINE: z.enum(["0", "1"]).default("0"),
  // Yalnızca testlerde: yerel ağ adreslerine (127.0.0.1) dış istek izni. Üretimde SSRF koruması için kapalı kalmalı.
  ALLOW_PRIVATE_HOSTS: z.enum(["0", "1"]).default("0"),
  // Yalnızca testlerde: IdeaSoft isteklerinin şeması (sahte sunucu http ile çalışır).
  IDEASOFT_SCHEME: z.enum(["https", "http"]).default("https"),
  // Sunucusuz kurulum (Vercel): /api/cron/tick uç noktasını koruyan gizli anahtar.
  CRON_SECRET: z.string().optional(),
  // Sunucusuz kurulumda her API isteğinden sonra kuyruktaki birkaç işi işle (Vercel'de kendiliğinden açık).
  DRAIN_AFTER_REQUEST: z.enum(["0", "1"]).optional(),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

export function env(): Env {
  if (!cached) {
    // Boş bırakılmış değişkenler tanımsız sayılır (".env" dosyalarında "ANAHTAR=" yaygındır).
    const clean = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== ""));
    cached = schema.parse(clean);
  }
  return cached;
}

/** Testlerde ortam değişkenleri değiştirildikten sonra çağrılır. */
export function resetEnvCache() {
  cached = null;
}

export function aiConfigured(): boolean {
  return Boolean(env().ANTHROPIC_API_KEY);
}
