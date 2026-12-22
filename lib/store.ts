import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createHash, randomBytes } from "crypto";
import {
  DEFAULT_ADMIN_SETTINGS,
  DEFAULT_USES,
  DRAW_LIMITS,
  REPORTS_TO_DISCARD,
  SERVICES,
  type AdminSettings,
  type AttemptWindow,
  type ServiceId,
} from "./services";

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
  /** 관리자 고정: true면 같은 서비스 안에서 먼저 뽑힙니다. */
  pinned?: boolean;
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
  /** '등록이 안 돼요' 신고 시각 */
  reported_at?: string | null;
}

export class RateLimitError extends Error {}
export class DuplicateInviteError extends Error {}
/** 본인이 뽑은 초대장임을 확인할 수 없는 다시 뽑기 요청 */
export class InvalidDrawError extends Error {}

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
  __inviteAttempts?: AttemptEvent[];
  __inviteSettings?: AdminSettings;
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
/** schema.sql을 다시 실행하기 전이라 신고 컬럼이 없는 경우 */
function isMissingReportColumn(error: { message?: string } | null): boolean {
  return !!error?.message?.includes("reported_at");
}
/** schema.sql을 다시 실행하기 전이라 고정(pinned) 컬럼이 없는 경우 */
function isMissingPinnedColumn(error: { message?: string } | null): boolean {
  return !!error?.message?.includes("pinned");
}
export class PinnedColumnMissingError extends Error {}

// ---- 시도 횟수 제한 (등록, 관리자 로그인) ----

type AttemptBucket = "register" | "admin-login";
interface AttemptEvent {
  id: string;
  bucket: AttemptBucket;
  key_hash: string;
  created_at: string;
}

function memoryAttempts(): AttemptEvent[] {
  if (!globalStore.__inviteAttempts) globalStore.__inviteAttempts = [];
  return globalStore.__inviteAttempts;
}
function isMissingAttemptTable(error: { message?: string } | null): boolean {
  return !!error?.message?.includes("rate_events");
}
function exceeds(times: string[], windows: readonly AttemptWindow[]): boolean {
  const now = Date.now();
  return windows.some(
    (w) => times.filter((t) => now - Date.parse(t) < w.ms).length > w.max,
  );
}

/**
 * 시도를 먼저 기록한 뒤 세어, 동시에 여러 번 요청해도 제한을 넘지 못하게 합니다.
 * 제한을 넘으면 null, 아니면 이 시도를 횟수에서 빼는 함수를 돌려줍니다.
 * rate_events 테이블이 아직 없으면 서버 메모리로 셉니다(서버 인스턴스별로 따로 집계).
 */
export async function reserveAttempt(
  bucket: AttemptBucket,
  ipHash: string | null,
  windows: readonly AttemptWindow[],
): Promise<(() => Promise<void>) | null> {
  const key_hash = ipHash ?? "unknown";
  const oldest = new Date(
    Date.now() - Math.max(...windows.map((w) => w.ms)),
  ).toISOString();
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  if (!isDemoMode) {
    const { data: inserted, error } = await db()
      .from("rate_events")
      .insert({ bucket, key_hash })
      .select("id")
      .single();
    if (error && !isMissingAttemptTable(error)) throw error;
    if (inserted) {
      const release = async () => {
        const { error: deleteError } = await db()
          .from("rate_events")
          .delete()
          .eq("id", inserted.id);
        if (deleteError) console.error(deleteError);
      };
      const { data, error: readError } = await db()
        .from("rate_events")
        .select("created_at")
        .eq("bucket", bucket)
        .eq("key_hash", key_hash)
        .gte("created_at", oldest);
      if (readError) throw readError;
      if (exceeds((data ?? []).map((r) => r.created_at as string), windows)) {
        await release();
        return null;
      }
      // 하루 지난 기록은 더 쓰지 않으므로 정리합니다.
      const { error: cleanupError } = await db()
        .from("rate_events")
        .delete()
        .lt("created_at", dayAgo);
      if (cleanupError) console.error(cleanupError);
      return release;
    }
    console.warn("rate_events 테이블이 없어요. supabase/schema.sql을 다시 실행해 주세요.");
  }

  const events = memoryAttempts().filter((e) => e.created_at >= dayAgo);
  globalStore.__inviteAttempts = events;
  const event: AttemptEvent = {
    id: crypto.randomUUID(),
    bucket,
    key_hash,
    created_at: new Date().toISOString(),
  };
  events.push(event);
  const release = async () => {
    globalStore.__inviteAttempts = memoryAttempts().filter(
      (e) => e.id !== event.id,
    );
  };
  const times = events
    .filter((e) => e.bucket === bucket && e.key_hash === key_hash)
    .map((e) => e.created_at);
  if (exceeds(times, windows)) {
    await release();
    return null;
  }
  return release;
}

/** 로그인에 성공하면 그 IP의 실패 기록을 지웁니다. */
export async function clearAttempts(
  bucket: AttemptBucket,
  ipHash: string | null,
): Promise<void> {
  const key_hash = ipHash ?? "unknown";
  globalStore.__inviteAttempts = memoryAttempts().filter(
    (e) => e.bucket !== bucket || e.key_hash !== key_hash,
  );
  if (isDemoMode) return;
  const { error } = await db()
    .from("rate_events")
    .delete()
    .eq("bucket", bucket)
    .eq("key_hash", key_hash);
  if (error && !isMissingAttemptTable(error)) console.error(error);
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

/**
 * 같은 초대장이 코드 형태(BIRD-…)와 링크 형태로 따로 등록되지 않도록
 * 중복 확인에 쓸 값들을 만듭니다. 기존 재고는 코드 형태로 저장돼 있습니다.
 */
function inviteLinkVariants(link: string): string[] {
  const variants = new Set([link]);
  const m = link.match(/(?<![A-Za-z0-9_-])(BIRD|VY)[-_]([A-Za-z0-9][A-Za-z0-9_-]*)/i);
  if (m) {
    const code = `${m[1].toUpperCase()}-${m[2].toUpperCase()}`;
    variants.add(code);
    variants.add(
      m[1].toUpperCase() === "VY"
        ? `https://link.vooy.com/invite?invite_code=${code}&fallback_desktop=${encodeURIComponent(`https://app.vooy.com/invite/${code}`)}`
        : `https://bird.naver.com/invite/${code}`,
    );
  }
  return [...variants];
}

export async function registerInvite(input: {
  service: ServiceId;
  link: string;
  serial?: string | null;
}): Promise<{ serial: string; isNewSerial: boolean; totalUses: number }> {
  const link = input.link.trim();
  const totalUses = DEFAULT_USES[input.service];
  const variants = inviteLinkVariants(link);

  if (isDemoMode) {
    const rows = memory();
    const existing = rows.find((r) => variants.includes(r.link));
    if (existing) {
      if ((existing.remaining_uses ?? 0) > 0) {
        throw new DuplicateInviteError("이미 등록된 초대장이에요.");
      }
      existing.link = link;
      existing.remaining_uses = totalUses;
      existing.total_uses = totalUses;
      existing.status = "available";
      return { serial: existing.owner_serial ?? input.serial ?? generateSerial(), isNewSerial: false, totalUses };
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
      pinned: false,
    });
    return { serial, isNewSerial, totalUses };
  }

  const { data: dup, error: dupError } = await db()
    .from("invites")
    .select("id, remaining_uses, owner_serial")
    .in("link", variants)
    .limit(1);
  if (dupError) throw dupError;
  if (dup && dup.length > 0) {
    const existing = dup[0];
    if ((existing.remaining_uses ?? 0) > 0) {
      throw new DuplicateInviteError("이미 등록된 초대장이에요.");
    }
    const { error: rechargeError } = await db()
      .from("invites")
      .update({ link, remaining_uses: totalUses, total_uses: totalUses, status: "available" })
      .eq("id", existing.id);
    if (rechargeError) throw rechargeError;
    return { serial: existing.owner_serial ?? input.serial ?? generateSerial(), isNewSerial: false, totalUses };
  }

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

export interface DrawResult {
  link: string;
  remainingUses: number;
  drawToken: string;
}

/**
 * 관리자가 고정한 초대장을 먼저, 그다음 오래된 순으로 뽑아 남은 횟수를 1 차감하고
 * 링크(뮤즈는 코드)를 반환합니다.
 * 횟수가 0이 되면 소멸(status=drawn)합니다. 재고가 없으면 null.
 */
export async function drawInvite(
  service: ServiceId,
  opts: {
    ipHash?: string | null;
    kind?: "draw" | "redraw";
    /** 다시 뽑기에서 또 나오면 안 되는 초대장 id */
    excludeIds?: string[];
  } = {},
): Promise<DrawResult | null> {
  const kind = opts.kind ?? "draw";
  const excludeIds = opts.excludeIds ?? [];
  await checkIpLimit(opts.ipHash ?? null, kind);
  if (isDemoMode) {
    const target = memory()
      .filter(
        (r) =>
          r.service === service &&
          r.status === "available" &&
          r.remaining_uses > 0 &&
          !excludeIds.includes(r.id),
      )
      .sort(
        (a, b) =>
          Number(b.pinned ?? false) - Number(a.pinned ?? false) ||
          a.created_at.localeCompare(b.created_at),
      )[0];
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
    const pick = async (withPinned: boolean) => {
      let query = db()
        .from("invites")
        .select("id, link, remaining_uses, draw_count")
        .eq("service", service)
        .eq("status", "available")
        .gt("remaining_uses", 0);
      if (excludeIds.length > 0) {
        query = query.not("id", "in", `(${excludeIds.join(",")})`);
      }
      // 관리자가 고정한 초대장이 같은 서비스 안에서 먼저 뽑힙니다.
      if (withPinned) query = query.order("pinned", { ascending: false });
      return query.order("created_at", { ascending: true }).limit(1);
    };
    let { data: candidates, error } = await pick(true);
    // schema.sql을 다시 실행하기 전(pinned 컬럼 없음)이어도 뽑기는 되게 합니다.
    if (isMissingPinnedColumn(error)) {
      console.warn("pinned 컬럼이 없어요. supabase/schema.sql을 다시 실행해 주세요.");
      ({ data: candidates, error } = await pick(false));
    }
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

interface RedrawInput {
  service: ServiceId;
  /** 뽑을 때 발급한 토큰 */
  token: string | null;
  /** 뽑은 초대장 값. 토큰이 없는 이전 버전 화면의 요청을 확인할 때만 씁니다. */
  link: string;
  ipHash: string | null;
}

/**
 * 다시 뽑기를 요청한 사람이 최근 24시간 안에 실제로 뽑은 기록을 찾습니다.
 * 토큰이 있으면 토큰으로만 확인합니다. 토큰이 없으면(이전 버전 화면)
 * 같은 IP가 그 초대장을 뽑은 기록이 있을 때만 인정합니다.
 */
async function findOwnDraw(
  input: RedrawInput,
): Promise<{ id: string | null; invite_id: string; row?: RecentDraw } | null> {
  const { service, token, link, ipHash } = input;
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  if (isDemoMode) {
    const row = memoryDraws().find((d) => {
      if (d.service !== service || d.drawn_at < since) return false;
      if (token) return d.token_hash === hashToken(token);
      return (
        !!ipHash &&
        d.ip_hash === ipHash &&
        memory().some((r) => r.id === d.invite_id && r.link === link)
      );
    });
    return row?.invite_id ? { id: null, invite_id: row.invite_id, row } : null;
  }

  if (token) {
    const { data, error } = await db()
      .from("invite_draws")
      .select("id, invite_id")
      .eq("service", service)
      .eq("token_hash", hashToken(token))
      .gte("drawn_at", since)
      .limit(1);
    if (!isMissingTokenColumn(error)) {
      if (error) throw error;
      const draw = data?.[0];
      return draw?.invite_id ? { id: draw.id, invite_id: draw.invite_id } : null;
    }
    // token_hash 컬럼이 아직 없으면 아래 IP 기록으로 확인합니다.
  }
  if (!ipHash || !link) return null;
  const { data: invites, error: inviteError } = await db()
    .from("invites")
    .select("id")
    .eq("service", service)
    .eq("link", link)
    .limit(1);
  if (inviteError) throw inviteError;
  const inviteId = invites?.[0]?.id;
  if (!inviteId) return null;
  const { data, error } = await db()
    .from("invite_draws")
    .select("id")
    .eq("invite_id", inviteId)
    .eq("ip_hash", ipHash)
    .gte("drawn_at", since)
    .order("drawn_at", { ascending: false })
    .limit(1);
  if (error) throw error;
  return data?.[0] ? { id: data[0].id, invite_id: inviteId } : null;
}

const countReporters = (rows: { ip_hash?: string | null }[]) =>
  new Set(rows.map((r) => r.ip_hash ?? "unknown")).size;

/**
 * '등록이 안 돼요' 신고를 기록합니다. 서로 다른 IP의 신고가
 * REPORTS_TO_DISCARD개 모였을 때만 폐기하고 true를 돌려줍니다.
 */
async function reportInvite(
  draw: NonNullable<Awaited<ReturnType<typeof findOwnDraw>>>,
): Promise<boolean> {
  const now = new Date().toISOString();
  if (isDemoMode) {
    if (draw.row) draw.row.reported_at ??= now;
    const reporters = countReporters(
      memoryDraws().filter((d) => d.invite_id === draw.invite_id && d.reported_at),
    );
    const invite = memory().find((r) => r.id === draw.invite_id);
    if (reporters < REPORTS_TO_DISCARD || invite?.status !== "available") {
      return false;
    }
    invite.remaining_uses = 0;
    invite.status = "drawn";
    invite.drawn_at = now;
    return true;
  }

  const { error: reportError } = await db()
    .from("invite_draws")
    .update({ reported_at: now })
    .eq("id", draw.id!) // DB 모드에서는 항상 있습니다 (null은 데모 모드뿐)
    .is("reported_at", null);
  if (isMissingReportColumn(reportError)) {
    console.warn("reported_at 컬럼이 없어요. supabase/schema.sql을 다시 실행해 주세요.");
    return false;
  }
  if (reportError) throw reportError;

  const { data: reports, error: countError } = await db()
    .from("invite_draws")
    .select("ip_hash")
    .eq("invite_id", draw.invite_id)
    .not("reported_at", "is", null);
  if (countError) throw countError;
  if (countReporters(reports ?? []) < REPORTS_TO_DISCARD) return false;

  const { data: discarded, error } = await db()
    .from("invites")
    .update({ remaining_uses: 0, status: "drawn", drawn_at: now })
    .eq("id", draw.invite_id)
    .eq("status", "available")
    .select("id");
  if (error) throw error;
  return !!discarded && discarded.length > 0;
}

/** 같은 IP가 최근 24시간 안에 신고한 초대장. 다시 뽑기에서 또 나오지 않게 합니다. */
async function recentlyReportedIds(
  service: ServiceId,
  ipHash: string | null,
): Promise<string[]> {
  if (!ipHash) return [];
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  let rows: { invite_id?: string | null }[];
  if (isDemoMode) {
    rows = memoryDraws().filter(
      (d) =>
        d.service === service &&
        d.ip_hash === ipHash &&
        d.reported_at &&
        d.drawn_at >= since,
    );
  } else {
    const { data, error } = await db()
      .from("invite_draws")
      .select("invite_id")
      .eq("service", service)
      .eq("ip_hash", ipHash)
      .gte("drawn_at", since)
      .not("reported_at", "is", null);
    if (isMissingReportColumn(error)) return [];
    if (error) throw error;
    rows = data ?? [];
  }
  return rows.map((r) => r.invite_id).filter((id): id is string => !!id);
}

/**
 * 뽑은 초대장이 등록되지 않을 때 신고로 기록하고, 같은 슬롯의 다른 초대장을 뽑습니다.
 * 신고 한 번으로는 남은 횟수가 줄지 않습니다. 다른 재고가 없으면 result가 null입니다.
 */
export async function reportAndRedraw(
  input: RedrawInput,
): Promise<{ result: DrawResult | null; discarded: boolean }> {
  const draw = await findOwnDraw(input);
  if (!draw) {
    throw new InvalidDrawError(
      "최근에 뽑은 초대장인지 확인할 수 없어 다시 뽑지 못했어요.",
    );
  }
  // 제한에 걸리면 신고도 기록하지 않습니다.
  await checkIpLimit(input.ipHash, "redraw");
  const discarded = await reportInvite(draw);
  const reportedIds = await recentlyReportedIds(input.service, input.ipHash);
  const result = await drawInvite(input.service, {
    ipHash: input.ipHash,
    kind: "redraw",
    excludeIds: [...new Set([draw.invite_id, ...reportedIds])],
  });
  return { result, discarded };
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
  /** 관리자 고정 여부. pinned 컬럼이 아직 없으면 false로 읽습니다. */
  pinned: boolean;
}

/** 관리자용 전체 재고 목록 (소멸한 항목 포함, 오래된 순). */
export async function listAllInvites(): Promise<AdminInviteItem[]> {
  if (isDemoMode) {
    return [...memory()]
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((r) => ({ ...r, pinned: r.pinned ?? false }));
  }
  // Supabase는 한 번에 최대 1,000건만 돌려주므로 끝까지 이어서 읽습니다.
  // 행이 중간에 삭제돼도 건너뛰지 않도록 위치가 아니라 마지막 id 다음부터 읽습니다.
  const rows: AdminInviteItem[] = [];
  let lastId: string | null = null;
  // schema.sql을 다시 실행하기 전(pinned 컬럼 없음)이면 고정 없이 읽습니다.
  let withPinned = true;
  for (;;) {
    const columns =
      "id, service, link, owner_serial, status, remaining_uses, total_uses, draw_count, created_at, last_drawn_at, drawn_at" +
      (withPinned ? ", pinned" : "");
    let query = db().from("invites").select(columns);
    if (lastId) query = query.gt("id", lastId);
    const { data, error } = await query
      .order("id", { ascending: true })
      .limit(1000);
    if (isMissingPinnedColumn(error)) {
      console.warn("pinned 컬럼이 없어요. supabase/schema.sql을 다시 실행해 주세요.");
      withPinned = false;
      continue;
    }
    if (error) throw error;
    const page = ((data ?? []) as unknown as Partial<AdminInviteItem>[]).map(
      (r) => ({ pinned: false, ...r }) as AdminInviteItem,
    );
    if (page.length === 0) break;
    rows.push(...page);
    lastId = page[page.length - 1].id;
  }
  return rows.sort(
    (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
  );
}

/**
 * 관리자용 삭제(한 건·여러 건 공통). 실제로 삭제된 건수를 돌려줍니다.
 * 일부를 지운 뒤 오류가 나면 거기서 멈추고 그때까지 지운 건수를 돌려줍니다.
 */
export async function deleteInvites(ids: string[]): Promise<number> {
  if (isDemoMode) {
    const targets = new Set(ids);
    const before = memory().length;
    globalStore.__inviteDemo = memory().filter((r) => !targets.has(r.id));
    return before - globalStore.__inviteDemo.length;
  }
  let deleted = 0;
  // id가 요청 주소에 들어가므로 주소가 너무 길어지지 않게 나눠 지웁니다.
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await db()
      .from("invites")
      .delete()
      .in("id", ids.slice(i, i + 100))
      .select("id");
    if (error) {
      if (deleted === 0) throw error;
      console.error(error);
      break;
    }
    deleted += data?.length ?? 0;
  }
  return deleted;
}

/** schema.sql을 다시 실행하기 전이라 app_settings 테이블이 없는 경우 */
function isMissingSettingsTable(error: { code?: string } | null): boolean {
  return error?.code === "PGRST205" || error?.code === "42P01";
}
export class SettingsTableMissingError extends Error {}

/** 저장된 값에 빠지거나 잘못된 항목이 있으면 기본값으로 채웁니다. */
function normalizeSettings(value: unknown): AdminSettings {
  const raw = (value ?? {}) as Partial<AdminSettings>;
  const settings: AdminSettings = {
    expiryDays: Number.isInteger(raw.expiryDays)
      ? raw.expiryDays!
      : DEFAULT_ADMIN_SETTINGS.expiryDays,
    minStock: { ...DEFAULT_ADMIN_SETTINGS.minStock },
  };
  for (const { id } of SERVICES) {
    const min = raw.minStock?.[id];
    if (Number.isInteger(min)) settings.minStock[id] = min!;
  }
  return settings;
}

/** 관리자 설정. 저장된 적이 없거나 테이블이 없으면 기본값입니다. */
export async function getAdminSettings(): Promise<AdminSettings> {
  if (isDemoMode) return normalizeSettings(globalStore.__inviteSettings);
  const { data, error } = await db()
    .from("app_settings")
    .select("value")
    .eq("key", "admin")
    .maybeSingle();
  if (isMissingSettingsTable(error)) {
    console.warn("app_settings 테이블이 없어요. supabase/schema.sql을 다시 실행해 주세요.");
    return normalizeSettings(null);
  }
  if (error) throw error;
  return normalizeSettings(data?.value);
}

/** 바꿀 항목만 받아 기존 설정에 합쳐 저장합니다. */
export async function updateAdminSettings(patch: {
  expiryDays?: number;
  minStock?: Partial<Record<ServiceId, number>>;
}): Promise<void> {
  const current = await getAdminSettings();
  const value: AdminSettings = {
    expiryDays: patch.expiryDays ?? current.expiryDays,
    minStock: { ...current.minStock, ...patch.minStock },
  };
  if (isDemoMode) {
    globalStore.__inviteSettings = value;
    return;
  }
  const { error } = await db()
    .from("app_settings")
    .upsert({ key: "admin", value, updated_at: new Date().toISOString() });
  if (isMissingSettingsTable(error)) throw new SettingsTableMissingError();
  if (error) throw error;
}

/**
 * 관리자용 남은 횟수 조정. 0으로 만들면 소멸(drawn) 처리되고,
 * 1 이상으로 만들면 다시 뽑을 수 있는 상태(available)가 됩니다.
 * 관리자가 보던 횟수(expected)와 지금 횟수가 다르면 바꾸지 않고 "conflict"를
 * 돌려줍니다. 그사이 뽑힌 횟수를 되돌려 버리는 일을 막기 위해서입니다.
 */
export async function setRemainingUses(
  id: string,
  remainingUses: number,
  expected: number,
): Promise<"ok" | "missing" | "conflict"> {
  const remaining = Math.max(0, Math.floor(remainingUses));
  const now = new Date().toISOString();
  if (isDemoMode) {
    const row = memory().find((r) => r.id === id);
    if (!row) return "missing";
    if (row.remaining_uses !== expected) return "conflict";
    if (row.status === "drawn" && remaining > 0) {
      for (const d of memoryDraws()) {
        if (d.invite_id === id) d.reported_at = null;
      }
    }
    row.remaining_uses = remaining;
    row.total_uses = Math.max(row.total_uses, remaining);
    row.status = remaining > 0 ? "available" : "drawn";
    row.drawn_at = remaining > 0 ? null : now;
    return "ok";
  }
  const { data: current, error: readError } = await db()
    .from("invites")
    .select("total_uses, status, remaining_uses")
    .eq("id", id)
    .limit(1);
  if (readError) throw readError;
  if (!current || current.length === 0) return "missing";
  if (current[0].remaining_uses !== expected) return "conflict";
  // 소멸한 초대장을 되살리면 이전 신고를 지웁니다. 남겨 두면 신고 한 번에 다시 폐기됩니다.
  if (current[0].status === "drawn" && remaining > 0) {
    const { error: resetError } = await db()
      .from("invite_draws")
      .update({ reported_at: null })
      .eq("invite_id", id);
    if (resetError && !isMissingReportColumn(resetError)) throw resetError;
  }
  const { data, error } = await db()
    .from("invites")
    .update({
      remaining_uses: remaining,
      total_uses: Math.max(current[0].total_uses ?? 1, remaining, 1),
      status: remaining > 0 ? "available" : "drawn",
      drawn_at: remaining > 0 ? null : now,
    })
    .eq("id", id)
    .eq("remaining_uses", expected)
    .select("id");
  if (error) throw error;
  return data && data.length > 0 ? "ok" : "conflict";
}

/**
 * 관리자용 '우선예약' 토글. 우선예약된 초대장은 같은 서비스 안에서 먼저 뽑히고,
 * 우선예약된 게 여러 장이면 그 안에서는 등록순(오래된 순)을 유지합니다.
 * pinned 컬럼이 아직 없으면 PinnedColumnMissingError를 던집니다.
 */
export async function setPinned(
  id: string,
  pinned: boolean,
): Promise<"ok" | "missing"> {
  if (isDemoMode) {
    const row = memory().find((r) => r.id === id);
    if (!row) return "missing";
    row.pinned = pinned;
    return "ok";
  }
  const { data, error } = await db()
    .from("invites")
    .update({ pinned })
    .eq("id", id)
    .select("id");
  if (isMissingPinnedColumn(error)) throw new PinnedColumnMissingError();
  if (error) throw error;
  return data && data.length > 0 ? "ok" : "missing";
}
