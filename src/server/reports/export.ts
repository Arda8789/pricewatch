/** Rapor dışa aktarma: Excel (exceljs) ve PDF (pdfkit, Türkçe karakterler için DejaVu Sans). */
import path from "node:path";
import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import type { ReportPayload } from "./generate";

const FONT_DIR = path.join(process.cwd(), "assets", "fonts");

const trDate = (iso: string) => new Date(iso).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", dateStyle: "medium", timeStyle: "short" });

export async function toXlsx(p: ReportPayload): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "PriceWatch";
  wb.created = new Date(p.generatedAt);
  const info = wb.addWorksheet("Özet");
  info.columns = [{ width: 32 }, { width: 90 }];
  info.addRow([p.title]).font = { bold: true, size: 14 };
  info.addRow(["Mağaza", p.storeName]);
  info.addRow(["Dönem", `${trDate(p.periodStart)} – ${trDate(p.periodEnd)}`]);
  info.addRow(["Oluşturulma", trDate(p.generatedAt)]);
  info.addRow(["Not", p.dataNote]);
  info.addRow([]);
  const used = new Set<string>();
  for (const s of p.sections) {
    if (s.kind === "text") {
      info.addRow([s.title]).font = { bold: true };
      info.addRow(["", s.text]).alignment = { wrapText: true };
    } else if (s.kind === "kv") {
      info.addRow([s.title]).font = { bold: true };
      for (const i of s.items) info.addRow([i.label, i.value]);
    } else {
      let name = s.title.replace(/[\\/?*[\]:]/g, " ").slice(0, 28) || "Tablo";
      let n = 2;
      while (used.has(name)) name = `${name.slice(0, 25)} ${n++}`;
      used.add(name);
      const ws = wb.addWorksheet(name);
      ws.addRow(s.columns).font = { bold: true };
      for (const r of s.rows) ws.addRow(r.map((v) => (v === null ? "" : v)));
      ws.columns.forEach((c, i) => {
        const max = Math.max(s.columns[i]?.length ?? 8, ...s.rows.slice(0, 200).map((r) => String(r[i] ?? "").length));
        c.width = Math.min(60, Math.max(10, max + 2));
      });
      ws.views = [{ state: "frozen", ySplit: 1 }];
      ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: s.columns.length } };
    }
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function toPdf(p: ReportPayload): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 42, bufferPages: true, info: { Title: p.title, Author: "PriceWatch" } });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.registerFont("R", path.join(FONT_DIR, "DejaVuSans.ttf"));
    doc.registerFont("B", path.join(FONT_DIR, "DejaVuSans-Bold.ttf"));
    const ink = "#1b1f3a";
    const muted = "#5b6280";
    const accent = "#6d5df6";
    doc.rect(0, 0, doc.page.width, 92).fill("#12142b");
    doc.fill("#ffffff").font("B").fontSize(18).text("PriceWatch", 42, 26);
    doc.font("R").fontSize(10).fill("#c9c6ff").text("Rekabet istihbaratı raporu", 42, 50);
    doc.moveDown(3);
    doc.fill(ink).font("B").fontSize(16).text(p.title, 42, 112);
    doc.font("R").fontSize(9).fill(muted).text(`${p.storeName} · ${trDate(p.periodStart)} – ${trDate(p.periodEnd)} · Oluşturulma: ${trDate(p.generatedAt)}`);
    doc.moveDown(0.5).fontSize(8).text(p.dataNote);
    const W = doc.page.width - 84;
    for (const s of p.sections) {
      doc.moveDown(1.2);
      if (doc.y > doc.page.height - 120) doc.addPage();
      doc.fill(accent).font("B").fontSize(12).text(s.title, 42);
      doc.moveDown(0.3).fill(ink).font("R").fontSize(9);
      if (s.kind === "text") doc.text(s.text, { width: W });
      else if (s.kind === "kv") for (const i of s.items) doc.font("B").text(`${i.label}: `, { continued: true, width: W }).font("R").text(i.value);
      else {
        const cols = s.columns.slice(0, 7); // PDF'te okunabilirlik için en çok 7 sütun; tamamı Excel'de
        const colW = W / cols.length;
        const drawHeader = () => {
          const y = doc.y;
          doc.rect(42, y - 2, W, 16).fill("#eeecff");
          doc.fill(ink).font("B").fontSize(7.5);
          cols.forEach((c, i) => doc.text(c, 44 + i * colW, y + 2, { width: colW - 4, ellipsis: true, lineBreak: false }));
          doc.y = y + 18;
        };
        drawHeader();
        doc.font("R").fontSize(7.5);
        for (const [ri, r] of s.rows.slice(0, 400).entries()) {
          if (doc.y > doc.page.height - 60) {
            doc.addPage();
            drawHeader();
            doc.font("R").fontSize(7.5);
          }
          const y = doc.y;
          if (ri % 2) doc.rect(42, y - 2, W, 14).fill("#f7f7fb");
          doc.fill(ink);
          cols.forEach((_, i) => doc.text(r[i] === null || r[i] === undefined ? "—" : String(r[i]), 44 + i * colW, y, { width: colW - 4, ellipsis: true, lineBreak: false }));
          doc.y = y + 14;
        }
        if (s.rows.length > 400 || s.columns.length > 7) doc.moveDown(0.3).fill(muted).fontSize(7).text("Tablonun tamamı Excel çıktısındadır.", 42);
        if (!s.rows.length) doc.fill(muted).text("Bu dönemde kayıt yok.", 42);
      }
    }
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc.font("R").fontSize(7).fill(muted).text(`PriceWatch · ${i + 1} / ${range.count}`, 42, doc.page.height - 30, { width: W, align: "right", lineBreak: false });
    }
    doc.end();
  });
}
