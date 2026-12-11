/** IdeaSoft panel adresi yardımcıları (istemci ve sunucu ortak). */
export function cleanHost(v: string) {
  return v.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").split("/")[0] || "magaza.myideasoft.com";
}

/**
 * Yetkilendirme için varsayılan adres: magaza.myideasoft.com. Mağazanın kendi alan adına (www.magaza.com) gönderilince
 * oturum o alan adında olmadığından IdeaSoft giriş ekranı açılır ve girişten sonra yetki parametrelerini kaybeder.
 */
export function defaultPanelHost(domain: string) {
  const d = cleanHost(domain);
  if (d.endsWith(".myideasoft.com")) return d;
  const label = d.replace(/^www\./, "").split(".")[0];
  return label ? `${label}.myideasoft.com` : d;
}
