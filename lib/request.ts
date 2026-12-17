import { createHash } from "crypto";

/** 요청 IP의 해시. 원본 IP는 어디에도 저장하지 않습니다. IP를 모르면 null. */
export function clientIpHash(req: Request): string | null {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "";
  return ip ? createHash("sha256").update(ip).digest("hex") : null;
}
