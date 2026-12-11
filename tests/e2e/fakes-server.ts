import { FakeIdeasoft } from "../fakes/ideasoft";
import { FakeShop } from "../fakes/shop";

(async () => {
  const f = await new FakeIdeasoft().start();
  f.seedCatalog(60);
  const s = await new FakeShop().start();
  for (const id of [1003, 1006, 1009]) {
    const p = f.products.get(id)!;
    s.add({ slug: String(p.slug), name: String(p.name), brand: String((p.brand as { name: string }).name), gtin: String(p.barcode), price: Number(p.price1) * 0.9, inStock: true });
  }
  console.log(`READY ${f.host} ${s.origin}`);
})();
