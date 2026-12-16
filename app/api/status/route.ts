import { NextResponse } from "next/server";
import { getStatusBySerial } from "@/lib/store";
import { isValidSerial, normalizeSerial } from "@/lib/services";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const serial = typeof body.serial === "string" ? body.serial : "";
    if (!isValidSerial(serial)) {
      return NextResponse.json(
        { error: "일련번호 형식이 올바르지 않아요. (예: ABCD-EFGH)" },
        { status: 400 },
      );
    }
    const items = await getStatusBySerial(normalizeSerial(serial));
    return NextResponse.json({ items });
  } catch (e) {
    console.error(e);
    return NextResponse.json(
      { error: "조회에 실패했어요. 잠시 후 다시 시도해 주세요." },
      { status: 500 },
    );
  }
}
