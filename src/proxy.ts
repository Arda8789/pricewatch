import { NextResponse, type NextRequest } from "next/server";

// Oturum çerezi olmayan istekleri giriş sayfasına yönlendirir (asıl doğrulama API'de yapılır).
export function proxy(req: NextRequest) {
  if (!req.cookies.get("pw_session")) {
    const url = new URL("/login", req.url);
    if (req.nextUrl.pathname !== "/") url.searchParams.set("next", req.nextUrl.pathname);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/", "/overview/:path*", "/assistant/:path*", "/notifications/:path*", "/competitors/:path*", "/products/:path*", "/market/:path*", "/opportunities/:path*", "/actions/:path*", "/reports/:path*", "/settings/:path*", "/setup/:path*"],
};
