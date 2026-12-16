import { createHash, timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import {
  deleteInvite,
  listAllInvites,
  setRemainingUses,
  type AdminInviteItem,
} from "@/lib/store";

export const dynamic = "force-dynamic";

/** 링크/코드를 일부 가려서 반환합니다. 전체 값은 관리자 화면에도 보내지 않습니다. */
function maskLink(link: string): string {
  const value = link.trim();
  try {
    const url = new URL(value);
    const tail = `${url.pathname}${url.search}`;
    const last = tail.slice(-4);
    return `${url.origin}/…${last}`;
  } catch {
    // 뮤즈 6자리 코드 등 URL이 아닌 값
    if (value.length <= 2) return "••";
    return `${value.slice(0, 2)}${"•".repeat(Math.min(value.length - 2, 6))}`;
  }
}

function toAdminItem(row: AdminInviteItem) {
  const { link, ...rest } = row;
  return { ...rest, masked_link: maskLink(link) };
}

/**
 * 서버에서 ADMIN_PASSWORD 환경변수와 비교합니다.
 * 환경변수가 없으면 관리자 기능을 아예 열지 않습니다.
 */
function checkPassword(password: unknown): "ok" | "wrong" | "unset" {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected) return "unset";
  if (typeof password !== "string" || password.length === 0) return "wrong";
  const a = createHash("sha256").update(password).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b) ? "ok" : "wrong";
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const auth = checkPassword(body.password);
    if (auth === "unset") {
      return NextResponse.json(
        {
          error:
            "관리자 비밀번호가 설정되지 않았어요. 서버 환경변수 ADMIN_PASSWORD를 설정해 주세요.",
        },
        { status: 503 },
      );
    }
    if (auth !== "ok") {
      return NextResponse.json(
        { error: "비밀번호가 올바르지 않아요." },
        { status: 401 },
      );
    }

    const action = typeof body.action === "string" ? body.action : "list";

    if (action === "delete") {
      const id = typeof body.id === "string" ? body.id : "";
      if (!id) {
        return NextResponse.json(
          { error: "삭제할 항목이 지정되지 않았어요." },
          { status: 400 },
        );
      }
      const deleted = await deleteInvite(id);
      if (!deleted) {
        return NextResponse.json(
          { error: "이미 삭제됐거나 없는 항목이에요." },
          { status: 404 },
        );
      }
    } else if (action === "setUses") {
      const id = typeof body.id === "string" ? body.id : "";
      const remainingUses = Number(body.remainingUses);
      if (!id || !Number.isFinite(remainingUses) || remainingUses < 0) {
        return NextResponse.json(
          { error: "남은 횟수는 0 이상의 숫자로 입력해 주세요." },
          { status: 400 },
        );
      }
      const updated = await setRemainingUses(id, remainingUses);
      if (!updated) {
        return NextResponse.json(
          { error: "이미 삭제됐거나 없는 항목이에요." },
          { status: 404 },
        );
      }
    } else if (action !== "list") {
      return NextResponse.json(
        { error: "알 수 없는 요청이에요." },
        { status: 400 },
      );
    }

    const items = (await listAllInvites()).map(toAdminItem);
    return NextResponse.json({ items });
  } catch (e) {
    console.error(e);
    return NextResponse.json(
      { error: "관리자 요청 처리에 실패했어요. 잠시 후 다시 시도해 주세요." },
      { status: 500 },
    );
  }
}
