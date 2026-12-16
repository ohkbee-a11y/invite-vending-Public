import { NextResponse } from "next/server";
import { registerInvite } from "@/lib/store";
import {
  classifyInvite,
  extractInvite,
  extractMuseCode,
  isMuseJoinLinkOnly,
  isValidInviteLink,
  isValidSerial,
  normalizeSerial,
  SERVICES,
  type ServiceId,
} from "@/lib/services";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const rawLink = typeof body.link === "string" ? body.link.trim() : "";
    if (!isValidInviteLink(rawLink)) {
      return NextResponse.json(
        { error: "초대 링크나 코드를 올바르게 입력해 주세요." },
        { status: 400 },
      );
    }

    // 뮤즈는 muse.ai/join 공통 주소만으로는 누구 코드인지 알 수 없어요.
    if (isMuseJoinLinkOnly(rawLink)) {
      return NextResponse.json(
        {
          error:
            "뮤즈는 공통 가입 주소만으로는 등록할 수 없어요. 코드가 들어 있는 초대 문구나 링크를 그대로 붙여넣어 주세요.",
          needMuseCode: true,
        },
        { status: 400 },
      );
    }

    let service = classifyInvite(rawLink);
    if (!service) {
      const chosen = body.service as ServiceId | undefined;
      if (!chosen || !SERVICES.some((s) => s.id === chosen)) {
        return NextResponse.json(
          { error: "어떤 초대장인지 알아볼 수 없어요. 종류를 직접 골라 주세요.", needService: true },
          { status: 400 },
        );
      }
      service = chosen;
    }

    // 초대 문구 전체를 붙여넣었으면 추출한 링크/코드만 저장합니다.
    // 뮤즈는 링크가 아니라 6자리 코드만 저장합니다.
    let link = extractInvite(rawLink)?.link ?? rawLink;
    if (service === "muse") {
      const code = extractMuseCode(rawLink);
      if (!code) {
        return NextResponse.json(
          {
            error: "뮤즈 초대 코드를 찾을 수 없어요. 코드가 들어 있는 초대 문구나 링크를 그대로 붙여넣어 주세요.",
            needMuseCode: true,
          },
          { status: 400 },
        );
      }
      link = code;
    }

    const serial =
      typeof body.serial === "string" && isValidSerial(body.serial)
        ? normalizeSerial(body.serial)
        : null;

    const result = await registerInvite({ service, link, serial });
    return NextResponse.json({ ...result, service });
  } catch (e) {
    const message = e instanceof Error ? e.message : "등록에 실패했어요.";
    const status = message.includes("이미 등록") ? 409 : 500;
    if (status === 500) console.error(e);
    return NextResponse.json({ error: message }, { status });
  }
}
