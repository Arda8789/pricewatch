/**
 * Tarayıcıda uçtan uca test (Playwright): kayıt → mağaza → IdeaSoft OAuth (sahte) → canlı senkron ilerlemesi →
 * rakip ekleme → Genel Bakış → tema değişimi → çıkış. Çalıştırma: npm run test:e2e
 * Uygulamayı test veritabanı ve sahte servislerle ayrı bir portta kendisi başlatır.
 */
const { spawn, execSync } = require("node:child_process");
const path = require("node:path");
const { chromium } = require("playwright");

const ROOT = path.resolve(__dirname, "../..");
const PORT = 3999;
const BASE = `http://localhost:${PORT}`;
const DB = process.env.TEST_DATABASE_URL || "postgres://pricewatch:pricewatch_dev@localhost:5432/pricewatch_test";

async function main() {
  // Sahte IdeaSoft ve rakip site (tsx ile ayrı süreçte)
  const fakes = spawn("npx", ["tsx", "tests/e2e/fakes-server.ts"], { cwd: ROOT, stdio: ["ignore", "pipe", "inherit"] });
  const fakeInfo = await new Promise((res) => fakes.stdout.on("data", (d) => { const m = String(d).match(/READY (\S+) (\S+)/); if (m) res({ ideasoft: m[1], shop: m[2] }); }));
  execSync(`psql ${DB} -c "truncate users, stores, jobs, host_states, system_logs restart identity cascade"`, { stdio: "ignore" });
  const env = { ...process.env, DATABASE_URL: DB, APP_URL: BASE, ALLOW_PRIVATE_HOSTS: "1", IDEASOFT_SCHEME: "http", RUN_WORKER_INLINE: "1", CRAWL_MIN_DELAY_MS: "0", ENCRYPTION_KEY: "1".repeat(64), ANTHROPIC_API_KEY: "", NODE_ENV: "development", NEXT_DIST_DIR: ".next-e2e" };
  const app = spawn("npx", ["next", "dev", "-p", String(PORT)], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  app.stdout.on("data", (d) => (log += d));
  app.stderr.on("data", (d) => (log += d));
  console.log("Uygulama başlatılıyor…");
  for (let i = 0; i < 90; i++) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const step = (s) => console.log("✓", s);
  try {
    await page.goto(`${BASE}/register`);
    await page.fill("#name", "E2E Kullanıcı");
    await page.fill("#email", `e2e${Date.now()}@test.local`);
    await page.fill("#password", "uzun-parola-123");
    await page.click("button[type=submit]");
    await page.waitForURL("**/setup**");
    step("kayıt ve kurulum ekranı");
    await page.fill("#sn", "E2E Mağaza");
    await page.fill("#sd", "e2e-magaza.test");
    await page.click("text=Devam et");
    await page.waitForSelector("#host");
    await page.fill("#host", fakeInfo.ideasoft);
    await page.fill("#cid", "cid_test");
    await page.fill("#cs", "secret_test");
    step("mağaza oluşturuldu, IdeaSoft bilgileri girildi");
    await page.click("text=IdeaSoft'ta izin ver");
    await page.waitForURL("**/setup?**job=**", { timeout: 30000 });
    step("OAuth yönlendirmesi ve token değişimi");
    await page.waitForSelector("text=Tamamlandı", { timeout: 90000 });
    const steps = await page.locator("li").allInnerTexts();
    if (!steps.some((t) => t.includes("Ürün bilgileri aktarılıyor"))) throw new Error("ilerleme adımları görünmedi");
    step("canlı senkron ilerlemesi tamamlandı");
    await page.click("text=Devam et");
    await page.fill("input[placeholder='https://rakip-magaza.com']", fakeInfo.shop);
    await page.click("text=Rakip ekle");
    await page.waitForSelector("text=Rakip eklendi");
    step("rakip eklendi");
    await page.click("text=Kurulumu tamamla");
    await page.waitForURL("**/overview");
    await page.waitForSelector("text=Rekabet Skoru");
    await page.waitForSelector("text=Otomasyonlar");
    step("Genel Bakış açıldı");
    // Arka plan işleri: analiz → keşif → tarama → eşleştirme
    let tracked = 0;
    for (let i = 0; i < 40 && !tracked; i++) {
      await page.waitForTimeout(2000);
      const r = await page.evaluate(async () => {
        const me = await (await fetch("/api/auth/me")).json();
        const c = await (await fetch(`/api/stores/${me.stores[0].id}/competitors`)).json();
        return c[0]?.trackedProducts ?? 0;
      });
      tracked = r;
    }
    if (!tracked) throw new Error("rakip ürünleri takibe alınmadı");
    step(`rakip analizi + keşif çalıştı (${tracked} ürün)`);
    await page.goto(`${BASE}/competitors`);
    await page.waitForSelector("text=Takipte");
    await page.goto(`${BASE}/products`);
    await page.waitForSelector("text=Ürünlerim");
    await page.waitForSelector("table tbody tr");
    step("ürün listesi");
    await page.goto(`${BASE}/settings?tab=appearance`);
    await page.click("main button:has-text(\"Koyu\")");
    const theme = await page.evaluate(() => document.documentElement.dataset.theme);
    if (theme !== "dark") throw new Error("tema değişmedi");
    await page.reload();
    await page.waitForSelector("text=Görünüm");
    if ((await page.evaluate(() => document.documentElement.dataset.theme)) !== "dark") throw new Error("tema kalıcı değil");
    step("koyu tema seçildi ve kalıcı");
    await page.click("button[aria-label='Hesap']");
    await page.click("text=Çıkış yap");
    await page.waitForURL("**/login");
    step("çıkış");
    if (errors.length) throw new Error("Sayfa hataları: " + errors.join(" | "));
    console.log("\nE2E: BAŞARILI");
  } catch (e) {
    console.error("\nE2E: BAŞARISIZ —", e.message);
    await page.screenshot({ path: path.join(ROOT, "e2e-failure.png"), fullPage: true });
    console.error(log.split("\n").slice(-30).join("\n"));
    process.exitCode = 1;
  } finally {
    await browser.close();
    app.kill();
    fakes.kill();
  }
}
main();
