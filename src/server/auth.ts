/**
 * Kullanıcı kaydı, giriş ve oturumlar.
 * - Parola: bcrypt (maliyet 12).
 * - Oturum: çerezde rastgele 32 baytlık anahtar (httpOnly, SameSite=Lax, üretimde Secure);
 *   veritabanında yalnızca SHA-256 özeti tutulur. 30 gün geçerlidir.
 * - CSRF: oturuma bağlı rastgele bir değer; değiştiren her istekte "x-csrf-token" başlığıyla gönderilir.
 */
import bcrypt from "bcryptjs";
import { and, eq, gt } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db";
import { memberships, organizations, sessions, userPreferences, users } from "./db/schema";
import { env } from "./env";
import { randomToken, sha256 } from "./lib/crypto";
import { badRequest, conflict, unauthorized } from "./lib/errors";

export const SESSION_COOKIE = "pw_session";
const SESSION_DAYS = 30;

export const registerSchema = z.object({
  name: z.string().trim().min(2, "Ad en az 2 karakter olmalı.").max(80),
  email: z.string().trim().toLowerCase().email("Geçerli bir e-posta girin.").max(200),
  password: z.string().min(10, "Parola en az 10 karakter olmalı.").max(200),
  organization: z.string().trim().max(120).optional(),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(200),
});

let _dummy: string | null = null;
function dummyHash() {
  return (_dummy ??= bcrypt.hashSync("pricewatch-timing-guard", 12));
}

export type SessionUser = { id: string; email: string; name: string };
export type Session = { id: string; csrfToken: string; user: SessionUser; orgIds: string[] };

export async function registerUser(input: z.infer<typeof registerSchema>) {
  const exists = await db().query.users.findFirst({ where: eq(users.email, input.email) });
  if (exists) throw conflict("Bu e-posta ile kayıtlı bir hesap var.");
  const passwordHash = await bcrypt.hash(input.password, 12);
  return db().transaction(async (tx) => {
    const [u] = await tx.insert(users).values({ email: input.email, name: input.name, passwordHash }).returning();
    const [o] = await tx.insert(organizations).values({ name: input.organization || `${input.name} çalışma alanı` }).returning();
    await tx.insert(memberships).values({ orgId: o.id, userId: u.id, role: "owner" });
    await tx.insert(userPreferences).values({ userId: u.id });
    return u;
  });
}

export async function verifyCredentials(email: string, password: string) {
  const u = await db().query.users.findFirst({ where: eq(users.email, email.toLowerCase()) });
  // Kullanıcı yoksa da karşılaştırma yapılır: zamanlama farkıyla e-posta tahmini zorlaşır.
  const ok = await bcrypt.compare(password, u?.passwordHash ?? dummyHash());
  if (!u || !ok) throw unauthorized("E-posta veya parola hatalı.");
  await db().update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, u.id));
  return u;
}

export async function createSession(userId: string, userAgent?: string | null) {
  const token = randomToken(32);
  const csrfToken = randomToken(24);
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400_000);
  await db().insert(sessions).values({ id: sha256(token), userId, csrfToken, expiresAt, userAgent: userAgent?.slice(0, 300) ?? null });
  return { token, csrfToken, expiresAt };
}

export async function getSession(token: string | undefined | null): Promise<Session | null> {
  if (!token || token.length > 200) return null;
  const row = await db()
    .select({ s: sessions, u: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, sha256(token)), gt(sessions.expiresAt, new Date())))
    .limit(1);
  if (!row.length) return null;
  const { s, u } = row[0];
  const orgs = await db().select({ orgId: memberships.orgId }).from(memberships).where(eq(memberships.userId, u.id));
  return { id: s.id, csrfToken: s.csrfToken, user: { id: u.id, email: u.email, name: u.name }, orgIds: orgs.map((o) => o.orgId) };
}

export async function destroySession(token: string | undefined | null) {
  if (token) await db().delete(sessions).where(eq(sessions.id, sha256(token)));
}

export function sessionCookie(token: string, expiresAt: Date): string {
  const secure = env().APP_URL.startsWith("https://") ? "; Secure" : "";
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Expires=${expiresAt.toUTCString()}${secure}`;
}

export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

export function assertPassword(p: string) {
  if (p.length < 10) throw badRequest("Parola en az 10 karakter olmalı.");
}
