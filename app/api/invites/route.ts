import { NextResponse } from "next/server";
import {
  DuplicateInviteError,
  registerInvite,
  reserveAttempt,
} from "@/lib/store";
import { analyzeInvite, inviteIssueMessage } from "@/lib/invite-parser";
import { clientIpHash } from "@/lib/request";
import { isValidSerial, normalizeSerial, REGISTER_LIMITS } from "@/lib/services";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const rawLink = typeof body.link === "string" ? body.link : "";

    // 허용 도메인의 링크나 알려진 코드만 통과합니다.
    // 초대 문구 전체를 붙여넣어도 추출한 링크/코드만 저장합니다.
    const invite = analyzeInvite(rawLink, body.service === "muse");
    if (invite.kind !== "ok") {
      return NextResponse.json(
        {
          error: inviteIssueMessage(invite),
          needMuseCode: invite.kind === "muse-no-code",
          needService: invite.kind === "maybe-muse",
        },
        { status: 400 },
      );
    }

    // 잘못 적은 일련번호를 무시하고 새 번호를 만들면 등록이 나뉘므로 알려 줍니다.
    const rawSerial = typeof body.serial === "string" ? body.serial.trim() : "";
    if (rawSerial && !isValidSerial(rawSerial)) {
      return NextResponse.json(
        {
          error:
            "일련번호 형식이 올바르지 않아요. ABCD-EFGH처럼 8자리로 입력하거나, 비워 두면 새로 만들어 드려요.",
        },
        { status: 400 },
      );
    }

    const release = await reserveAttempt(
      "register",
      clientIpHash(req),
      REGISTER_LIMITS,
    );
    if (!release) {
      return NextResponse.json(
        { error: "초대장을 너무 많이 등록했어요. 잠시 후 다시 시도해 주세요." },
        { status: 429 },
      );
    }

    const { service, link } = invite;
    try {
      const result = await registerInvite({
        service,
        link,
        serial: rawSerial ? normalizeSerial(rawSerial) : null,
      });
      return NextResponse.json({ ...result, service });
    } catch (e) {
      await release(); // 실제로 등록된 것만 횟수에 셉니다.
      throw e;
    }
  } catch (e) {
    if (e instanceof DuplicateInviteError) {
      return NextResponse.json({ error: e.message }, { status: 409 });
    }
    console.error(e);
    return NextResponse.json(
      { error: "등록에 실패했어요. 잠시 후 다시 시도해 주세요." },
      { status: 500 },
    );
  }
}
