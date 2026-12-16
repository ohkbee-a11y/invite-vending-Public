import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createHash, randomBytes } from "crypto";
import { DEFAULT_USES, DRAW_LIMITS, type ServiceId } from "./services";

export interface InviteRow {
  id: string;
  service: ServiceId;
  /** 초대 링크. 뮤즈는 6자리 코드가 들어갑니다. */
  link: string;
  owner_serial: string;
  status: "available" | "drawn";
  /** 남은 뽑기 횟수. 뽑힐 때마다 1씩 차감되고 0이 되면 status가 drawn(소멸)이 됩니다. */
  remaining_uses: number;
  total_uses: number;
  draw_count: number;
  created_at: string;
  /** 마지막으로 뽑힌 시각 */
  last_drawn_at: string | null;
  /** 횟수가 다 닳아 소멸한 시각 */
  drawn_at: string | null;
}

export interface RecentDraw {
  service: ServiceId;
  drawn_at: string;
  ip_hash?: string | null;
  kind?: "draw" | "redraw";
  /** 뽑은 초대장 id (다시 보기 조회용) */
  invite_id?: string | null;
  /** 뽑기 토큰의 해시 (원본 토큰은 뽑은 브라우저에만 저장) */
  token_hash?: string | null;
}

export class RateLimitError extends Error {}

const supabaseUrl = process.env.SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

/** Supabase 환경변수가 없으면 메모리 데모 모드로 동작합니다 (서버 재시작 시 초기화). */
export const isDemoMode = !supabaseUrl || !serviceRoleKey;

let client: SupabaseClient | null = null;
function db(): SupabaseClient {
  if (!client) {
    client = createClient(supabaseUrl!, serviceRoleKey!, {
      auth: { persistSession: false },
    });
  }
  return client;
}

// ---- 메모리 데모 저장소 ----
const globalStore = globalThis as unknown as {
  __inviteDemo?: InviteRow[];
  __inviteDemoDraws?: RecentDraw[];
};
function memory(): InviteRow[] {
  if (!globalStore.__inviteDemo) globalStore.__inviteDemo = [];
  return globalStore.__inviteDemo;
}
function memoryDraws(): RecentDraw[] {
  if (!globalStore.__inviteDemoDraws) globalStore.__inviteDemoDraws = [];
  return globalStore.__inviteDemoDraws;
}

function generateSerial(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 헷갈리는 0/O, 1/I 제외
  const pick = () =>
    Array.from({ length: 4 }, () =>
      chars[Math.floor(Math.random() * chars.length)],
    ).join("");
  return `${pick()}-${pick()}`;
}

/** 뽑은 사람만 다시 볼 수 있게 발급하는 토큰. 서버에는 해시만 저장합니다. */
function generateDrawToken(): string {
  return randomBytes(32).toString("base64url");
}
function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
/** 오늘(Asia/Seoul) 0시를 UTC ISO 문자열로 반환합니다. */
function kstTodayStartIso(): string {
  const now = new Date();
  const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const startUtc = Date.UTC(
    kst.getUTCFullYear(),
    kst.getUTCMonth(),
    kst.getUTCDate(),
  ) - 9 * 60 * 60 * 1000;
  return new Date(startUtc).toISOString();
}
function isMissingTokenColumn(error: { message?: string } | null): boolean {
  return !!error?.message?.includes("token_hash");
}

async function checkIpLimit(ipHash: string | null, kind: "draw" | "redraw") {
  if (!ipHash) return;
  const now = Date.now();
  const dayAgo = new Date(now - 24 * 60 * 60 * 1000).toISOString();
  const tenMinAgo = new Date(now - 10 * 60 * 1000).toISOString();
  let dayCount = 0;
  let tenMinCount = 0;
  let redrawDayCount = 0;
  if (isDemoMode) {
    for (const d of memoryDraws()) {
      if (d.ip_hash !== ipHash) continue;
      if (d.drawn_at >= dayAgo) {
        dayCount++;
        if (d.kind === "redraw") redrawDayCount++;
      }
      if (d.drawn_at >= tenMinAgo) tenMinCount++;
    }
  } else {
    const { data, error } = await db()
      .from("invite_draws")
      .select("drawn_at, kind")
      .eq("ip_hash", ipHash)
      .gte("drawn_at", dayAgo);
    if (error) throw error;
    for (const d of data ?? []) {
      dayCount++;
      if (d.kind === "redraw") redrawDayCount++;
      if (d.drawn_at >= tenMinAgo) tenMinCount++;
    }
  }
  if (kind === "redraw" && redrawDayCount >= DRAW_LIMITS.redrawPerDay) {
    throw new RateLimitError(
      `다시 뽑기는 하루 ${DRAW_LIMITS.redrawPerDay}번까지만 할 수 있어요. 내일 다시 시도해 주세요.`,
    );
  }
  if (tenMinCount >= DRAW_LIMITS.perIpPer10Min) {
    throw new RateLimitError(
      "짧은 시간에 너무 많이 뽑았어요. 잠시 후 다시 시도해 주세요.",
    );
  }
  if (dayCount >= DRAW_LIMITS.perIpPerDay) {
    throw new RateLimitError(
      "오늘 뽑기 횟수를 다 썼어요. 내일 다시 시도해 주세요.",
    );
  }
}

export async function getState(): Promise<{
  /** 서비스별 남은 뽑기 횟수 합계 */
  counts: Record<ServiceId, number>;
  totalDrawn: number;
  recent: RecentDraw[];
  demo: boolean;
}> {
  const counts = { muse: 0, bird: 0, keyring: 0, pickle: 0, vooy: 0 } as Record<
    ServiceId,
    number
  >;
  if (isDemoMode) {
    for (const r of memory()) {
      if (r.status === "available") counts[r.service] += r.remaining_uses;
    }
    const draws = [...memoryDraws()].sort((a, b) =>
      b.drawn_at.localeCompare(a.drawn_at),
    );
    return {
      counts,
      totalDrawn: draws.length,
      recent: draws.slice(0, 10).map(({ service, drawn_at }) => ({ service, drawn_at })),
      demo: true,
    };
  }

  const { data: available, error } = await db()
    .from("invites")
    .select("service, remaining_uses")
    .eq("status", "available")
    .gt("remaining_uses", 0);
  if (error) throw error;
  for (const r of available ?? []) {
    counts[r.service as ServiceId] += r.remaining_uses ?? 0;
  }

  const { count: totalDrawn, error: countError } = await db()
    .from("invite_draws")
    .select("*", { count: "exact", head: true });
  if (countError) throw countError;

  const { data: recent, error: recentError } = await db()
    .from("invite_draws")
    .select("service, drawn_at")
    .order("drawn_at", { ascending: false })
    .limit(10);
  if (recentError) throw recentError;

  return {
    counts,
    totalDrawn: totalDrawn ?? 0,
    recent: (recent ?? []) as RecentDraw[],
    demo: false,
  };
}

export async function registerInvite(input: {
  service: ServiceId;
  link: string;
  serial?: string | null;
}): Promise<{ serial: string; isNewSerial: boolean; totalUses: number }> {
  const link = input.link.trim();
  const totalUses = DEFAULT_USES[input.service];

  if (isDemoMode) {
    const rows = memory();
    if (rows.some((r) => r.link === link)) {
      throw new Error("이미 등록된 초대장이에요.");
    }
    const isNewSerial = !input.serial;
    const serial = input.serial ?? generateSerial();
    rows.push({
      id: crypto.randomUUID(),
      service: input.service,
      link,
      owner_serial: serial,
      status: "available",
      remaining_uses: totalUses,
      total_uses: totalUses,
      draw_count: 0,
      created_at: new Date().toISOString(),
      last_drawn_at: null,
      drawn_at: null,
    });
    return { serial, isNewSerial, totalUses };
  }

  const { data: dup, error: dupError } = await db()
    .from("invites")
    .select("id")
    .eq("link", link)
    .limit(1);
  if (dupError) throw dupError;
  if (dup && dup.length > 0) throw new Error("이미 등록된 초대장이에요.");

  const isNewSerial = !input.serial;
  const serial = input.serial ?? generateSerial();
  const { error } = await db().from("invites").insert({
    service: input.service,
    link,
    owner_serial: serial,
    status: "available",
    remaining_uses: totalUses,
    total_uses: totalUses,
    draw_count: 0,
  });
  if (error) throw error;
  return { serial, isNewSerial, totalUses };
}

/**
 * 가장 오래된 초대장을 뽑아 남은 횟수를 1 차감하고 링크(뮤즈는 코드)를 반환합니다.
 * 횟수가 0이 되면 소멸(status=drawn)합니다. 재고가 없으면 null.
 */
export async function drawInvite(
  service: ServiceId,
  opts: { ipHash?: string | null; kind?: "draw" | "redraw" } = {},
): Promise<{ link: string; remainingUses: number; drawToken: string } | null> {
  const kind = opts.kind ?? "draw";
  await checkIpLimit(opts.ipHash ?? null, kind);
  if (isDemoMode) {
    const target = memory()
      .filter(
        (r) =>
          r.service === service &&
          r.status === "available" &&
          r.remaining_uses > 0,
      )
      .sort((a, b) => a.created_at.localeCompare(b.created_at))[0];
    if (!target) return null;
    const now = new Date().toISOString();
    target.remaining_uses -= 1;
    target.draw_count += 1;
    target.last_drawn_at = now;
    if (target.remaining_uses <= 0) {
      target.remaining_uses = 0;
      target.status = "drawn";
      target.drawn_at = now;
    }
    const drawToken = generateDrawToken();
    memoryDraws().push({
      service,
      drawn_at: now,
      ip_hash: opts.ipHash ?? null,
      kind,
      invite_id: target.id,
      token_hash: hashToken(drawToken),
    });
    return { link: target.link, remainingUses: target.remaining_uses, drawToken };
  }

  // 동시에 뽑는 경우를 대비해, 읽은 remaining_uses 그대로일 때만 차감하고 실패하면 재시도
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data: candidates, error } = await db()
      .from("invites")
      .select("id, link, remaining_uses, draw_count")
      .eq("service", service)
      .eq("status", "available")
      .gt("remaining_uses", 0)
      .order("created_at", { ascending: true })
      .limit(1);
    if (error) throw error;
    const target = candidates?.[0];
    if (!target) return null;

    const now = new Date().toISOString();
    const remaining = target.remaining_uses - 1;
    const { data: updated, error: updateError } = await db()
      .from("invites")
      .update({
        remaining_uses: remaining,
        draw_count: (target.draw_count ?? 0) + 1,
        last_drawn_at: now,
        status: remaining <= 0 ? "drawn" : "available",
        drawn_at: remaining <= 0 ? now : null,
      })
      .eq("id", target.id)
      .eq("status", "available")
      .eq("remaining_uses", target.remaining_uses)
      .select("id");
    if (updateError) throw updateError;
    if (updated && updated.length > 0) {
      const drawToken = generateDrawToken();
      const drawRow = {
        invite_id: target.id,
        service,
        drawn_at: now,
        ip_hash: opts.ipHash ?? null,
        kind,
      };
      let { error: drawError } = await db()
        .from("invite_draws")
        .insert({ ...drawRow, token_hash: hashToken(drawToken) });
      // schema.sql을 다시 실행하기 전(token_hash 컬럼 없음)이어도 뽑기는 되게 합니다.
      // 이 경우 토큰 조회 대신 같은 IP 해시로 오늘 뽑은 기록을 찾는 경로가 동작합니다.
      if (isMissingTokenColumn(drawError)) {
        ({ error: drawError } = await db().from("invite_draws").insert(drawRow));
      }
      if (drawError) throw drawError;
      return { link: target.link, remainingUses: remaining, drawToken };
    }
    // 다른 사람이 먼저 뽑았으면 다음 후보로 재시도
  }
  return null;
}

export interface StatusItem {
  service: ServiceId;
  status: "available" | "drawn";
  remaining_uses: number;
  total_uses: number;
  draw_count: number;
  created_at: string;
  last_drawn_at: string | null;
  drawn_at: string | null;
}

export async function getStatusBySerial(
  serial: string,
): Promise<StatusItem[]> {
  if (isDemoMode) {
    return memory()
      .filter((r) => r.owner_serial === serial)
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map(
        ({
          service,
          status,
          remaining_uses,
          total_uses,
          draw_count,
          created_at,
          last_drawn_at,
          drawn_at,
        }) => ({
          service,
          status,
          remaining_uses,
          total_uses,
          draw_count,
          created_at,
          last_drawn_at,
          drawn_at,
        }),
      );
  }
  const { data, error } = await db()
    .from("invites")
    .select(
      "service, status, remaining_uses, total_uses, draw_count, created_at, last_drawn_at, drawn_at",
    )
    .eq("owner_serial", serial)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as StatusItem[];
}

/**
 * 뽑은 초대장이 등록이 안 될 때(링크 마감 등) 그 초대장을 폐기(소진 처리)하고
 * 같은 슬롯에서 다음 초대장을 바로 뽑아 반환합니다. 다음 재고가 없으면 null.
 */
export async function discardAndDraw(
  service: ServiceId,
  link: string,
  opts: { ipHash?: string | null } = {},
): Promise<{ link: string; remainingUses: number; drawToken: string } | null> {
  // 제한에 걸리면 폐기하지 않고 먼저 막습니다.
  await checkIpLimit(opts.ipHash ?? null, "redraw");
  const targetLink = link.trim();
  if (isDemoMode) {
    const bad = memory().find(
      (r) => r.service === service && r.link === targetLink,
    );
    if (bad && bad.status === "available") {
      bad.remaining_uses = 0;
      bad.status = "drawn";
      bad.drawn_at = new Date().toISOString();
    }
    return drawInvite(service, { ipHash: opts.ipHash, kind: "redraw" });
  }

  const now = new Date().toISOString();
  const { error } = await db()
    .from("invites")
    .update({ remaining_uses: 0, status: "drawn", drawn_at: now })
    .eq("service", service)
    .eq("link", targetLink)
    .eq("status", "available");
  if (error) throw error;
  return drawInvite(service, { ipHash: opts.ipHash, kind: "redraw" });
}


export interface DrawnInvite {
  service: ServiceId;
  link: string;
  drawnAt: string;
}

/**
 * 오늘 뽑은 초대장을 서버에서 다시 조회합니다.
 * - 토큰이 있으면 토큰 해시가 일치하는 기록만 돌려줍니다 (남의 초대장 노출 방지).
 * - 토큰이 없으면, 토큰 도입 전에 뽑힌 기록(token_hash 없음)에 한해
 *   같은 IP 해시의 오늘 기록 중 가장 최근 것을 돌려줍니다.
 *   (저장 기능이 생기기 전에 뽑아 다시 못 보던 경우를 위한 경로)
 */
export async function getDrawnInvite(input: {
  service: ServiceId;
  token?: string | null;
  ipHash?: string | null;
}): Promise<DrawnInvite | null> {
  const since = kstTodayStartIso();
  const token = input.token?.trim() || null;

  if (isDemoMode) {
    const draws = [...memoryDraws()]
      .filter((d) => d.service === input.service && d.drawn_at >= since)
      .sort((a, b) => b.drawn_at.localeCompare(a.drawn_at));
    const match = token
      ? draws.find((d) => d.token_hash === hashToken(token))
      : input.ipHash
        ? draws.find((d) => !d.token_hash && d.ip_hash === input.ipHash)
        : undefined;
    if (!match?.invite_id) return null;
    const invite = memory().find((r) => r.id === match.invite_id);
    if (!invite) return null;
    return { service: input.service, link: invite.link, drawnAt: match.drawn_at };
  }

  let query = db()
    .from("invite_draws")
    .select("invite_id, drawn_at")
    .eq("service", input.service)
    .gte("drawn_at", since)
    .order("drawn_at", { ascending: false })
    .limit(1);
  if (token) {
    query = query.eq("token_hash", hashToken(token));
  } else if (input.ipHash) {
    query = query.eq("ip_hash", input.ipHash).is("token_hash", null);
  } else {
    return null;
  }
  let { data, error } = await query;
  if (isMissingTokenColumn(error)) {
    // token_hash 컬럼이 아직 없으면 토큰 조회는 불가능하고,
    // 같은 IP 해시의 오늘 기록으로만 찾습니다.
    if (!input.ipHash) return null;
    ({ data, error } = await db()
      .from("invite_draws")
      .select("invite_id, drawn_at")
      .eq("service", input.service)
      .eq("ip_hash", input.ipHash)
      .gte("drawn_at", since)
      .order("drawn_at", { ascending: false })
      .limit(1));
  }
  if (error) throw error;
  const draw = data?.[0];
  if (!draw?.invite_id) return null;
  const { data: invites, error: inviteError } = await db()
    .from("invites")
    .select("link")
    .eq("id", draw.invite_id)
    .limit(1);
  if (inviteError) throw inviteError;
  const invite = invites?.[0];
  if (!invite) return null;
  return { service: input.service, link: invite.link, drawnAt: draw.drawn_at };
}

// ---- 관리자 ----

export interface AdminInviteItem {
  id: string;
  service: ServiceId;
  link: string;
  owner_serial: string;
  status: "available" | "drawn";
  remaining_uses: number;
  total_uses: number;
  draw_count: number;
  created_at: string;
  last_drawn_at: string | null;
  drawn_at: string | null;
}

/** 관리자용 전체 재고 목록 (소멸한 항목 포함, 오래된 순). */
export async function listAllInvites(): Promise<AdminInviteItem[]> {
  if (isDemoMode) {
    return [...memory()]
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((r) => ({ ...r }));
  }
  const { data, error } = await db()
    .from("invites")
    .select(
      "id, service, link, owner_serial, status, remaining_uses, total_uses, draw_count, created_at, last_drawn_at, drawn_at",
    )
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as AdminInviteItem[];
}

/** 관리자용 항목 삭제. 삭제된 항목이 있으면 true. */
export async function deleteInvite(id: string): Promise<boolean> {
  if (isDemoMode) {
    const rows = memory();
    const idx = rows.findIndex((r) => r.id === id);
    if (idx < 0) return false;
    rows.splice(idx, 1);
    return true;
  }
  const { data, error } = await db()
    .from("invites")
    .delete()
    .eq("id", id)
    .select("id");
  if (error) throw error;
  return !!data && data.length > 0;
}

/**
 * 관리자용 남은 횟수 조정. 0으로 만들면 소멸(drawn) 처리되고,
 * 1 이상으로 만들면 다시 뽑을 수 있는 상태(available)가 됩니다.
 */
export async function setRemainingUses(
  id: string,
  remainingUses: number,
): Promise<boolean> {
  const remaining = Math.max(0, Math.floor(remainingUses));
  const now = new Date().toISOString();
  if (isDemoMode) {
    const row = memory().find((r) => r.id === id);
    if (!row) return false;
    row.remaining_uses = remaining;
    row.total_uses = Math.max(row.total_uses, remaining);
    row.status = remaining > 0 ? "available" : "drawn";
    row.drawn_at = remaining > 0 ? null : now;
    return true;
  }
  const { data: current, error: readError } = await db()
    .from("invites")
    .select("total_uses")
    .eq("id", id)
    .limit(1);
  if (readError) throw readError;
  if (!current || current.length === 0) return false;
  const { data, error } = await db()
    .from("invites")
    .update({
      remaining_uses: remaining,
      total_uses: Math.max(current[0].total_uses ?? 1, remaining, 1),
      status: remaining > 0 ? "available" : "drawn",
      drawn_at: remaining > 0 ? null : now,
    })
    .eq("id", id)
    .select("id");
  if (error) throw error;
  return !!data && data.length > 0;
}
