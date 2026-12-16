import { NextResponse } from "next/server";
import { createHash } from "crypto";
import { getDrawnInvite } from "@/lib/store";
import {
  extractMuseCode,
  MUSE_JOIN_URL,
  SERVICES,
  type ServiceId,
} from "@/lib/services";

export const dynamic = "force-dynamic";

/**
 * 오늘 뽑은 초대장을 다시 보여줍니다.
 * 뽑을 때 발급한 토큰(브라우저 저장)이 있어야 하며,
 * 토큰 도입 전에 뽑힌 기록은 같은 IP 해시로만 찾을 수 있습니다.
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const service = body.service as ServiceId | undefined;
    if (!service || !SERVICES.some((s) => s.id === service)) {
      return NextResponse.json({ error: "잘못된 요청이에요." }, { status: 400 });
    }
    const token =
      typeof body.token === "string" && body.token.trim()
        ? body.token.trim()
        : null;
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "";
    const ipHash = ip
      ? createHash("sha256").update(ip).digest("hex")
      : null;
    const result = await getDrawnInvite({ service, token, ipHash });
    if (!result) {
      return NextResponse.json(
        { error: "오늘 뽑은 초대장을 찾지 못했어요." },
        { status: 404 },
      );
    }
    return NextResponse.json({
      service,
      link: result.link,
      drawnAt: result.drawnAt,
      ...(service === "muse"
        ? { code: extractMuseCode(result.link) ?? result.link, joinUrl: MUSE_JOIN_URL }
        : {}),
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json(
      { error: "조회에 실패했어요. 잠시 후 다시 시도해 주세요." },
      { status: 500 },
    );
  }
}
