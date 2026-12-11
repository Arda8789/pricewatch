# Ortam kurulumu

## Gereksinimler
Node.js 22+, PostgreSQL 16+. (Redis gerekmez.)

## Yerel
```bash
createdb pricewatch && createdb pricewatch_test     # kullanıcı: pricewatch
cp .env.example .env.local                           # ENCRYPTION_KEY üretin
npm install && npm run db:migrate
npm run dev        # ve ayrı terminalde: npm run worker
```

## Ortam değişkenleri
`.env.example` içinde açıklamalı. Zorunlu: `DATABASE_URL`, `APP_URL`, `ENCRYPTION_KEY` (üretimde zorunlu; kaybı mağazaların yeniden bağlanmasını gerektirir).
AI için `ANTHROPIC_API_KEY`. IdeaSoft App Store ortak uygulaması onaylanınca `IDEASOFT_CLIENT_ID/SECRET`.
`ALLOW_PRIVATE_HOSTS=1` ve `IDEASOFT_SCHEME=http` yalnızca testlerdir; üretimde kullanılmamalıdır.

## IdeaSoft (UstaPazar) bağlantısı için gerekenler
1. UstaPazar panelinde API kaydı: Redirect URL = `<APP_URL>/api/integrations/ideasoft/callback` (yerelde `http://localhost:3000/...`; IdeaSoft http yönlendirmeye izin vermezse yayın adresi gerekir).
2. İzinler: Ürün, Kategori, Marka okuma (+ Yorum okuma).
3. Client ID/Secret'ı kurulum ekranına girin.
4. Webhook isteniyorsa IdeaSoft'ta adres: `<APP_URL>/api/webhooks/ideasoft`.

## Üretim (GitHub/Railway aşamasında)
İki servis önerilir: web (`npm run build && npm start`) ve işçi (`npm run worker`), aynı Postgres. `RUN_WORKER_INLINE=0`. Göç: `npm run db:migrate` yayından önce.
Bu aşama kullanıcı isteyene kadar yapılmadı.

## Vercel'e yayınlama
1. Vercel → Add New Project → GitHub deposunu içe aktar (Framework: Next.js; derleme komutu `vercel.json` içinde: `npm run vercel-build`, önce veritabanı göçlerini uygular).
2. Storage → Neon (Postgres) ekle; `DATABASE_URL` kendiliğinden tanımlanır.
3. Environment Variables: `APP_URL` (ör. https://pricewatch.vercel.app), `ENCRYPTION_KEY` (64 karakter hex: `openssl rand -hex 32`), `CRON_SECRET` (rastgele uzun metin), isteğe bağlı `ANTHROPIC_API_KEY`, `IDEASOFT_CLIENT_ID`, `IDEASOFT_CLIENT_SECRET`.
4. Arka plan işleri: Vercel'de sürekli işçi yoktur. İşler her API isteğinden sonra (`after`) ve `/api/cron/tick` çağrısıyla işlenir. Hobby planında cron günde bir kez çalışır; daha sık tarama için Pro planda `vercel.json` cron sıklığını artırın ya da harici bir zamanlayıcıyla `Authorization: Bearer <CRON_SECRET>` başlığıyla 5 dakikada bir çağırın.
5. Bilinen sınır: tek bir iş en fazla 300 sn sürebilir; süreyi aşan bir iş (ör. çok büyük katalogda ilk senkron) 30 dk sonra yeniden kuyruğa alınır; böyle kataloglar için ayrı bir işçi sunucusu (`npm run worker`) önerilir.
