import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * Protects the dashboard at "/" with HTTP Basic auth. Secure by default: with no DASHBOARD_USER and
 * DASHBOARD_PASSWORD set, the dashboard does not exist (404). The webhook route is never touched.
 */
export function proxy(req: NextRequest): NextResponse {
  const user = process.env.DASHBOARD_USER;
  const pass = process.env.DASHBOARD_PASSWORD;
  if (!user || !pass) return new NextResponse("Not found", { status: 404 });

  const header = req.headers.get("authorization") ?? "";
  if (header.startsWith("Basic ")) {
    const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
    const i = decoded.indexOf(":");
    if (i >= 0 && same(decoded.slice(0, i), user) && same(decoded.slice(i + 1), pass)) {
      return NextResponse.next();
    }
  }
  return new NextResponse("Authentication required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="GHL sync dashboard", charset="UTF-8"' },
  });
}

export const config = { matcher: ["/"] };
