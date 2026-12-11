/**
 * Gizli bilgilerin şifrelenmesi (AES-256-GCM) ve güvenli rastgele değerler.
 * Şifreli metin biçimi: "v1:<iv b64>:<tag b64>:<veri b64>".
 */
import crypto from "node:crypto";
import { env } from "../env";

let devKeyWarned = false;

function key(): Buffer {
  const raw = env().ENCRYPTION_KEY;
  if (raw) {
    const buf = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
    if (buf.length !== 32) throw new Error("ENCRYPTION_KEY 32 bayt olmalı (64 karakter hex).");
    return buf;
  }
  if (env().NODE_ENV === "production") throw new Error("ENCRYPTION_KEY üretimde zorunludur.");
  if (!devKeyWarned) {
    devKeyWarned = true;
    console.warn("[crypto] ENCRYPTION_KEY tanımlı değil; geliştirme anahtarı kullanılıyor (üretimde kullanmayın).");
  }
  return crypto.createHash("sha256").update("pricewatch-dev-only-key").digest();
}

export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), data.toString("base64")].join(":");
}

export function decrypt(enc: string | null | undefined): string | null {
  if (!enc) return null;
  const [v, iv, tag, data] = enc.split(":");
  if (v !== "v1" || !iv || !tag || !data) throw new Error("Şifreli veri biçimi tanınmadı.");
  const d = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(data, "base64")), d.final()]).toString("utf8");
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function sha256(s: string): string {
  return crypto.createHash("sha256").update(s).digest("hex");
}

export function hmacSha256Base64(body: string | Buffer, secret: string): string {
  return crypto.createHmac("sha256", secret).update(body).digest("base64");
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}
