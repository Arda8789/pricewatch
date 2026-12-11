/**
 * Hazır rakip platformları. Her platform için veri erişim yöntemi ayrı değerlendirilmiştir ve dürüstçe belirtilir:
 * Pazaryerlerinin resmi API'leri (Trendyol, Hepsiburada, n11, Amazon SP-API, Çiçeksepeti, Pazarama) yalnızca satıcının
 * KENDİ ürünleri içindir; başka satıcıların fiyatlarını veren resmi bir API yoktur. Bu nedenle PriceWatch bu platformlarda
 * yalnızca kullanıcının eklediği tekil ürün sayfalarını, sitenin robots.txt izin verdiği ve sayfada yapılandırılmış veri
 * (schema.org) bulunduğu ölçüde okur. Bot koruması, CAPTCHA ya da kullanım şartları engeli aşılmaz; engel kullanıcıya gösterilir.
 * Platform-geneli otomatik katalog taraması yapılmaz.
 */
export type CompetitorPreset = {
  key: string;
  name: string;
  website: string;
  kind: "marketplace" | "price_comparison" | "store";
  multiSeller: boolean;
  accessNote: string;
};

const MARKETPLACE_NOTE =
  "Resmi API yalnızca satıcının kendi ürünleri içindir. PriceWatch bu platformda yalnızca sizin eklediğiniz ürün sayfalarını, robots.txt izin verdiği ve sayfa yapılandırılmış veri sunduğu sürece okur. Platform bot koruması uygularsa takip yapılamaz ve bu size bildirilir.";

export const PRESETS: CompetitorPreset[] = [
  { key: "amazon_tr", name: "Amazon Türkiye", website: "https://www.amazon.com.tr", kind: "marketplace", multiSeller: true, accessNote: MARKETPLACE_NOTE },
  { key: "trendyol", name: "Trendyol", website: "https://www.trendyol.com", kind: "marketplace", multiSeller: true, accessNote: MARKETPLACE_NOTE },
  { key: "hepsiburada", name: "Hepsiburada", website: "https://www.hepsiburada.com", kind: "marketplace", multiSeller: true, accessNote: MARKETPLACE_NOTE },
  { key: "n11", name: "n11", website: "https://www.n11.com", kind: "marketplace", multiSeller: true, accessNote: MARKETPLACE_NOTE },
  { key: "ciceksepeti", name: "ÇiçekSepeti", website: "https://www.ciceksepeti.com", kind: "marketplace", multiSeller: true, accessNote: MARKETPLACE_NOTE },
  { key: "pazarama", name: "Pazarama", website: "https://www.pazarama.com", kind: "marketplace", multiSeller: true, accessNote: MARKETPLACE_NOTE },
  {
    key: "akakce",
    name: "Akakçe",
    website: "https://www.akakce.com",
    kind: "price_comparison",
    multiSeller: true,
    accessNote:
      "Fiyat karşılaştırma sitesi; herkese açık bir veri API'si yoktur. Yalnızca eklediğiniz ürün sayfaları, robots.txt ve sitenin erişim kurallarına uygun olduğu ölçüde okunur.",
  },
  {
    key: "cimri",
    name: "Cimri",
    website: "https://www.cimri.com",
    kind: "price_comparison",
    multiSeller: true,
    accessNote:
      "Fiyat karşılaştırma sitesi; herkese açık bir veri API'si yoktur. Yalnızca eklediğiniz ürün sayfaları, robots.txt ve sitenin erişim kurallarına uygun olduğu ölçüde okunur.",
  },
];

export function presetByKey(k: string) {
  return PRESETS.find((p) => p.key === k) ?? null;
}
