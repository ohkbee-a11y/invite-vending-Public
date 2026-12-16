import { NextResponse } from "next/server";
import { createHash } from "crypto";
import { discardAndDraw, drawInvite, RateLimitError } from "@/lib/store";
import {
  extractMuseCode,
  MUSE_JOIN_URL,
  SERVICES,
  type ServiceId,
} from "@/lib/services";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const service = body.service as ServiceId | undefined;
    if (!service || !SERVICES.some((s) => s.id === service)) {
      return NextResponse.json({ error: "잘못된 요청이에요." }, { status: 400 });
    }
    // redrawLink가 있으면 그 초대장은 폐기하고 다음 초대장을 뽑습니다.
    const redrawLink =
      typeof body.redrawLink === "string" ? body.redrawLink.trim() : "";
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "";
    const ipHash = ip
      ? createHash("sha256").update(ip).digest("hex")
      : null;
    const result = redrawLink
      ? await discardAndDraw(service, redrawLink, { ipHash })
      : await drawInvite(service, { ipHash });
    if (!result) {
      return NextResponse.json(
        { error: redrawLink ? "폐기했어요. 그런데 다음 초대장이 없어요." : "재고가 없어요. 다른 초대장을 뽑아 보세요." },
        { status: 409 },
      );
    }
    return NextResponse.json({
      ...result,
      service,
      // 뮤즈는 문구 전체가 저장돼 있어도 6자리 코드만 꺼내 안내합니다.
      ...(service === "muse"
        ? { code: extractMuseCode(result.link) ?? result.link, joinUrl: MUSE_JOIN_URL }
        : {}),
    });
  } catch (e) {
    if (e instanceof RateLimitError) {
      return NextResponse.json({ error: e.message }, { status: 429 });
    }
    console.error(e);
    return NextResponse.json(
      { error: "뽑기에 실패했어요. 잠시 후 다시 시도해 주세요." },
      { status: 500 },
    );
  }
}
