import { NextResponse, type NextRequest } from "next/server";

// 토스 앱인토스 미니앱 오리진만 API 교차 출처 호출을 허용합니다.
// - 실제 서비스: https://invite-vending-app.apps.tossmini.com
// - 콘솔 테스트(QR): https://invite-vending-app.private-apps.tossmini.com
const ALLOWED_ORIGINS = new Set([
  "https://invite-vending-app.apps.tossmini.com",
  "https://invite-vending-app.private-apps.tossmini.com",
]);

function applyCorsHeaders(response: NextResponse, origin: string) {
  response.headers.set("Access-Control-Allow-Origin", origin);
  response.headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  response.headers.set("Access-Control-Allow-Headers", "Content-Type");
  response.headers.set("Access-Control-Max-Age", "86400");
  response.headers.append("Vary", "Origin");
  return response;
}

export function middleware(req: NextRequest) {
  const origin = req.headers.get("origin");
  const isAllowedOrigin = origin !== null && ALLOWED_ORIGINS.has(origin);

  // 프리플라이트: 허용 오리진이면 CORS 헤더와 함께 바로 응답하고,
  // 아니면 헤더 없이 응답해 브라우저가 차단하게 둡니다.
  if (req.method === "OPTIONS") {
    const response = new NextResponse(null, { status: 204 });
    return isAllowedOrigin ? applyCorsHeaders(response, origin) : response;
  }

  const response = NextResponse.next();
  return isAllowedOrigin ? applyCorsHeaders(response, origin) : response;
}

export const config = {
  matcher: "/api/:path*",
};
