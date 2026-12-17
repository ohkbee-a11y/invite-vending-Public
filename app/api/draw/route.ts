import { NextResponse } from "next/server";
import {
  drawInvite,
  InvalidDrawError,
  RateLimitError,
  reportAndRedraw,
} from "@/lib/store";
import { extractMuseCode } from "@/lib/invite-parser";
import { clientIpHash } from "@/lib/request";
import { MUSE_JOIN_URL, SERVICES, type ServiceId } from "@/lib/services";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const service = body.service as ServiceId | undefined;
    if (!service || !SERVICES.some((s) => s.id === service)) {
      return NextResponse.json({ error: "잘못된 요청이에요." }, { status: 400 });
    }
    // redrawToken(이전 버전 화면은 redrawLink만)이 있으면 '등록이 안 돼요' 신고로
    // 기록하고 다른 초대장을 뽑습니다.
    const redrawLink =
      typeof body.redrawLink === "string" ? body.redrawLink.trim() : "";
    const redrawToken =
      typeof body.redrawToken === "string" ? body.redrawToken.trim() : "";
    const isRedraw = !!(redrawLink || redrawToken);
    const ipHash = clientIpHash(req);

    const { result, discarded } = isRedraw
      ? await reportAndRedraw({
          service,
          token: redrawToken || null,
          link: redrawLink,
          ipHash,
        })
      : { result: await drawInvite(service, { ipHash }), discarded: false };

    if (!result) {
      const error = !isRedraw
        ? "재고가 없어요. 다른 초대장을 뽑아 보세요."
        : discarded
          ? "신고가 쌓여 이 초대장은 폐기했어요. 지금은 다음 초대장이 없어요."
          : "신고는 접수했어요. 지금은 다른 초대장이 없어서 뽑은 초대장은 그대로 뒀어요.";
      return NextResponse.json({ error, discarded }, { status: 409 });
    }
    return NextResponse.json({
      ...result,
      service,
      discarded,
      // 뮤즈는 문구 전체가 저장돼 있어도 6자리 코드만 꺼내 안내합니다.
      ...(service === "muse"
        ? { code: extractMuseCode(result.link) ?? result.link, joinUrl: MUSE_JOIN_URL }
        : {}),
    });
  } catch (e) {
    if (e instanceof RateLimitError) {
      return NextResponse.json(
        { error: e.message, discarded: false },
        { status: 429 },
      );
    }
    if (e instanceof InvalidDrawError) {
      return NextResponse.json(
        { error: e.message, discarded: false },
        { status: 403 },
      );
    }
    console.error(e);
    return NextResponse.json(
      { error: "뽑기에 실패했어요. 잠시 후 다시 시도해 주세요." },
      { status: 500 },
    );
  }
}
