export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = "error",
    public details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (m: string, details?: unknown) => new HttpError(400, m, "bad_request", details);
export const unauthorized = (m = "Oturum açmanız gerekiyor.") => new HttpError(401, m, "unauthorized");
export const forbidden = (m = "Bu işlem için yetkiniz yok.") => new HttpError(403, m, "forbidden");
export const notFound = (m = "Kayıt bulunamadı.") => new HttpError(404, m, "not_found");
export const conflict = (m: string) => new HttpError(409, m, "conflict");
export const tooMany = (m = "Çok fazla istek gönderildi. Biraz sonra tekrar deneyin.") => new HttpError(429, m, "rate_limited");
