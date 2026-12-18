import { createHash, timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import {
  clearAttempts,
  deleteInvites,
  getAdminSettings,
  listAllInvites,
  PinnedColumnMissingError,
  reserveAttempt,
  setPinned,
  setRemainingUses,
  SettingsTableMissingError,
  updateAdminSettings,
  type AdminInviteItem,
} from "@/lib/store";
import { clientIpHash } from "@/lib/request";
import {
  ADMIN_LOGIN_LIMITS,
  MAX_ADMIN_USES,
  MAX_BULK_DELETE,
  MAX_EXPIRY_DAYS,
  MAX_MIN_STOCK,
  SERVICES,
  type ServiceId,
} from "@/lib/services";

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

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function isIntBetween(value: unknown, min: number, max: number): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
  );
}

function fail(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

/** 화면에 필요한 재고·설정 전체. 경과 일수를 서버 시각으로 계산하도록 now도 보냅니다. */
async function snapshot() {
  const [rows, settings] = await Promise.all([
    listAllInvites(),
    getAdminSettings(),
  ]);
  return { items: rows.map(toAdminItem), settings, now: new Date().toISOString() };
}

/** 화면이 오래돼서 실패한 경우, 오류와 함께 최신 목록을 돌려줍니다. */
async function failStale(error: string, status: 404 | 409) {
  return NextResponse.json({ error, ...(await snapshot()) }, { status });
}

/** 설정 변경 요청을 검증합니다. 잘못된 값이 있으면 오류 문구를 돌려줍니다. */
function parseSettings(body: Record<string, unknown>) {
  const patch: {
    expiryDays?: number;
    minStock?: Partial<Record<ServiceId, number>>;
  } = {};
  if (body.expiryDays !== undefined) {
    if (!isIntBetween(body.expiryDays, 1, MAX_EXPIRY_DAYS)) {
      return `만료 기준은 1–${MAX_EXPIRY_DAYS}일 사이의 정수로 입력해 주세요.`;
    }
    patch.expiryDays = body.expiryDays;
  }
  if (body.minStock !== undefined) {
    const input = (body.minStock ?? {}) as Record<string, unknown>;
    patch.minStock = {};
    for (const { id } of SERVICES) {
      const min = input[id];
      if (min === undefined) continue;
      if (!isIntBetween(min, 0, MAX_MIN_STOCK)) {
        return `최소 유지 재고는 0–${MAX_MIN_STOCK} 사이의 정수로 입력해 주세요.`;
      }
      patch.minStock[id] = min;
    }
  }
  return patch;
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const auth = checkPassword(body.password);
    if (auth === "unset") {
      return fail(
        "관리자 비밀번호가 설정되지 않았어요. 서버 환경변수 ADMIN_PASSWORD를 설정해 주세요.",
        503,
      );
    }
    // 잠긴 동안에는 맞는 비밀번호도 막아, 응답으로 정답을 알아낼 수 없게 합니다.
    const ipHash = clientIpHash(req);
    if (!(await reserveAttempt("admin-login", ipHash, ADMIN_LOGIN_LIMITS))) {
      return fail("비밀번호를 여러 번 틀렸어요. 15분 뒤에 다시 시도해 주세요.", 429);
    }
    if (auth !== "ok") return fail("비밀번호가 올바르지 않아요.", 401);
    await clearAttempts("admin-login", ipHash);

    const action = typeof body.action === "string" ? body.action : "list";
    let deleted: number | undefined;

    if (action === "delete") {
      // 관리자가 화면에서 확인한 항목만 지웁니다. '오래된 것 전부' 같은 조건 삭제는 받지 않습니다.
      const ids: unknown = body.ids;
      if (
        !Array.isArray(ids) ||
        ids.length === 0 ||
        ids.length > MAX_BULK_DELETE ||
        !ids.every((id) => typeof id === "string" && UUID.test(id))
      ) {
        return fail(`삭제할 항목을 1–${MAX_BULK_DELETE}건 사이로 선택해 주세요.`, 400);
      }
      deleted = await deleteInvites([...new Set(ids as string[])]);
      if (deleted === 0) {
        return failStale(
          "이미 삭제됐거나 없는 항목이에요. 목록을 새로 불러왔어요.",
          404,
        );
      }
    } else if (action === "setUses") {
      const id = typeof body.id === "string" ? body.id : "";
      // 빈 값·null을 Number()로 바꾸면 0이 되어 초대장이 소멸하므로 숫자만 받습니다.
      const remainingUses: unknown = body.remainingUses;
      const expected: unknown = body.expected;
      if (
        !UUID.test(id) ||
        !isIntBetween(remainingUses, 0, MAX_ADMIN_USES) ||
        typeof expected !== "number"
      ) {
        return fail(`남은 횟수는 0–${MAX_ADMIN_USES} 사이의 정수로 입력해 주세요.`, 400);
      }
      const result = await setRemainingUses(id, remainingUses, expected);
      if (result === "missing") {
        return failStale(
          "이미 삭제됐거나 없는 항목이에요. 목록을 새로 불러왔어요.",
          404,
        );
      }
      if (result === "conflict") {
        return failStale(
          "그사이 남은 횟수가 바뀌어 적용하지 않았어요. 최신 값을 확인하고 다시 조정해 주세요.",
          409,
        );
      }
    } else if (action === "setPinned") {
      const id = typeof body.id === "string" ? body.id : "";
      if (!UUID.test(id) || typeof body.pinned !== "boolean") {
        return fail("고정할 항목을 다시 선택해 주세요.", 400);
      }
      const result = await setPinned(id, body.pinned);
      if (result === "missing") {
        return failStale(
          "이미 삭제됐거나 없는 항목이에요. 목록을 새로 불러왔어요.",
          404,
        );
      }
    } else if (action === "setSettings") {
      const patch = parseSettings(body);
      if (typeof patch === "string") return fail(patch, 400);
      await updateAdminSettings(patch);
    } else if (action !== "list") {
      return fail("알 수 없는 요청이에요.", 400);
    }

    return NextResponse.json({ ...(await snapshot()), deleted });
  } catch (e) {
    if (e instanceof PinnedColumnMissingError) {
      return fail(
        "고정 기능을 저장할 컬럼이 아직 없어요. Supabase SQL Editor에서 supabase/schema.sql을 다시 실행해 주세요.",
        503,
      );
    }
    if (e instanceof SettingsTableMissingError) {
      return fail(
        "설정을 저장할 테이블이 아직 없어요. Supabase SQL Editor에서 supabase/schema.sql을 다시 실행해 주세요.",
        503,
      );
    }
    console.error(e);
    return fail(
      "관리자 요청 처리에 실패했어요. 잠시 후 다시 시도해 주세요.",
      500,
    );
  }
}
