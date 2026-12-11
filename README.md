# PriceWatch

Yapay zekâ destekli rekabet istihbaratı ve e-ticaret büyüme platformu. İlk sürüm IdeaSoft mağazaları içindir
(ilk test mağazası: UstaPazar.com). Rakiplerin ne yaptığını göstermekle kalmaz; mağazaya etkisini değerlendirir ve
kârlılığı gözeten, onay bekleyen öneriler üretir.

## Hızlı başlangıç (yerel)

```bash
npm install
cp .env.example .env.local          # değerleri doldurun (ENCRYPTION_KEY zorunlu)
npm run db:migrate
npm run dev                         # http://localhost:3000
npm run worker                      # ayrı terminalde: arka plan işleri ve zamanlayıcı
```

Tek süreçte çalıştırmak için `.env.local` içine `RUN_WORKER_INLINE=1` ekleyin.

Örnek veriyle arayüzü görmek için (sahte IdeaSoft ve sahte rakip siteleriyle gerçek veri akışını çalıştırır):
`npm run demo:seed` → giriş: `demo@pricewatch.local` / `demo-parola-123`. Mağaza adı “Demo Hırdavat (örnek veri)”.

## Komutlar

| Komut | Açıklama |
|---|---|
| `npm run dev` / `build` / `start` | Next.js uygulaması |
| `npm run worker` | Arka plan işçisi + zamanlayıcı |
| `npm run db:migrate` / `db:generate` | Veritabanı göçleri (Drizzle) |
| `npm test` | Birim + entegrasyon testleri (Vitest, test veritabanı) |
| `npm run test:e2e` | Tarayıcıda uçtan uca test (Playwright) |
| `npm run typecheck` / `lint` | Tip ve kod denetimi |
| `npm run demo:seed` | Örnek veri |
| `npm run knowledge:sync` | `docs/` belgelerini sistem bilgi hafızasına (knowledge_entries) yükler |

## Belgeler

- [ARCHITECTURE](docs/ARCHITECTURE.md) · [DATABASE_SCHEMA](docs/DATABASE_SCHEMA.md) · [API_INTEGRATIONS](docs/API_INTEGRATIONS.md)
- [IDEASOFT_INTEGRATION](docs/IDEASOFT_INTEGRATION.md) · [AI_SYSTEM](docs/AI_SYSTEM.md) · [DESIGN_SYSTEM](docs/DESIGN_SYSTEM.md)
- [ENVIRONMENT_SETUP](docs/ENVIRONMENT_SETUP.md) · [TESTING](docs/TESTING.md) · [DEVELOPMENT_PROGRESS](docs/DEVELOPMENT_PROGRESS.md) · [KNOWN_LIMITATIONS](docs/KNOWN_LIMITATIONS.md)

IdeaSoft resmi dokümantasyonu: [Store API](https://ideasoft.dev/tr/store-api) · [Admin API](https://ideasoft.dev/tr/admin-api) · [OAuth](https://ideasoft.dev/tr/oauth)

> GitHub ve Railway aşaması kullanıcı isteyene kadar yapılmayacak.
