/** docs/*.md belgelerini sistem bilgi hafızasına (knowledge_entries) yükler: npm run knowledge:sync */
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { closeDb, db } from "../src/server/db";
import { knowledgeEntries } from "../src/server/db/schema";

const KIND: Record<string, string> = { ARCHITECTURE: "decision", IDEASOFT_INTEGRATION: "integration", API_INTEGRATIONS: "integration", TESTING: "test_result", DEVELOPMENT_PROGRESS: "release", KNOWN_LIMITATIONS: "error" };

async function main() {
  const dir = path.join(process.cwd(), "docs");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".md"))) {
    const name = f.replace(/\.md$/, "");
    const content = fs.readFileSync(path.join(dir, f), "utf8");
    await db().delete(knowledgeEntries).where(eq(knowledgeEntries.title, name));
    await db().insert(knowledgeEntries).values({ kind: KIND[name] ?? "module", title: name, content, tags: ["docs"] });
    console.log("yüklendi:", name);
  }
  await closeDb();
}
main();
