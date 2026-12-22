"use client";

import { useMemo, useState } from "react";
import {
  MAX_ADMIN_USES,
  MAX_BULK_DELETE,
  MAX_EXPIRY_DAYS,
  MAX_MIN_STOCK,
  SERVICES,
  serviceName,
  type AdminSettings,
  type ServiceId,
} from "@/lib/services";
import s from "./admin.module.css";

interface AdminItem {
  id: string;
  service: ServiceId;
  masked_link: string;
  owner_serial: string;
  status: "available" | "drawn";
  remaining_uses: number;
  total_uses: number;
  draw_count: number;
  created_at: string;
  last_drawn_at: string | null;
  drawn_at: string | null;
  /** 우선예약: 같은 서비스 안에서 먼저 뽑힙니다. */
  pinned: boolean;
}

interface Snapshot {
  items: AdminItem[];
  settings: AdminSettings;
  /** 목록을 읽은 서버 시각 */
  now: string;
}

type View = "live" | "expired" | "drawn" | "all";
type Sort = "oldest" | "newest";

const DAY_MS = 24 * 60 * 60 * 1000;

const timeFormat = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function formatTime(iso: string): string {
  const parts = timeFormat.formatToParts(new Date(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("month")}/${get("day")} ${get("hour")}:${get("minute")}`;
}

function formatAge(ms: number): string {
  if (ms >= DAY_MS) return `${Math.floor(ms / DAY_MS)}일 전`;
  const hours = Math.floor(ms / (60 * 60 * 1000));
  return hours >= 1 ? `${hours}시간 전` : "방금 전";
}

const isLive = (item: AdminItem) =>
  item.status === "available" && item.remaining_uses > 0;

const sumUses = (items: AdminItem[]) =>
  items.reduce((sum, item) => sum + item.remaining_uses, 0);

/** 숫자 하나를 고치는 입력칸. 값이 바뀌었을 때만 저장할 수 있습니다. */
function NumberSetting(props: {
  label: string;
  unit: string;
  value: number;
  min: number;
  max: number;
  busy: boolean;
  onSave: (value: number) => void;
}) {
  const { label, unit, value, min, max, busy, onSave } = props;
  const [draft, setDraft] = useState(String(value));
  const next = Number(draft);
  const valid = /^\d+$/.test(draft) && next >= min && next <= max;
  const changed = draft !== String(value);
  return (
    <form
      className={s.setting}
      onSubmit={(e) => {
        e.preventDefault();
        if (valid && changed && !busy) onSave(next);
      }}
    >
      <label className={s.settingLabel}>
        {label}
        <input
          type="text"
          inputMode="numeric"
          className={s.numberInput}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          aria-invalid={!valid}
        />
        {unit}
      </label>
      {changed && (
        <button type="submit" className={s.smallButton} disabled={busy || !valid}>
          저장
        </button>
      )}
      {!valid && (
        <span className={s.fieldError}>
          {min}–{max} 사이로 입력해 주세요
        </span>
      )}
    </form>
  );
}

export default function AdminPage() {
  const [password, setPassword] = useState("");
  const [data, setData] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [service, setService] = useState<ServiceId | "all">("all");
  const [view, setView] = useState<View>("live");
  const [sort, setSort] = useState<Sort>("oldest");
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  // 브라우저 confirm 창은 자동화 환경에서 취소돼 버려, 두 번 눌러 확인하는 방식으로 바꿨습니다.
  const [pendingConfirm, setPendingConfirm] = useState<string | null>(null);

  async function callAdmin(
    payload: Record<string, unknown>,
    done?: (result: { deleted?: number }) => string,
  ) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password, ...payload }),
      });
      const body = await res.json().catch(() => ({}));
      // 화면이 오래돼 실패한 경우(404·409)에도 서버가 최신 목록을 함께 보냅니다.
      if (body.items) {
        setData({ items: body.items, settings: body.settings, now: body.now });
      }
      if (!res.ok) {
        setError(body.error ?? "요청에 실패했어요.");
        if (res.status === 401) setData(null);
        return;
      }
      if (done) setNotice(done(body));
    } catch {
      setError("서버에 연결하지 못했어요. 새로고침으로 반영 여부를 확인해 주세요.");
    } finally {
      setBusy(false);
    }
  }

  const stock = useMemo(() => {
    if (!data) return null;
    const now = Date.parse(data.now);
    const age = (item: AdminItem) => Math.max(0, now - Date.parse(item.created_at));
    const isExpired = (item: AdminItem) =>
      isLive(item) && age(item) >= data.settings.expiryDays * DAY_MS;
    const live = data.items.filter(isLive);
    const services = SERVICES.map((info) => {
      const items = live.filter((item) => item.service === info.id);
      const expired = items.filter(isExpired);
      const uses = sumUses(items);
      const min = data.settings.minStock[info.id];
      return {
        info,
        count: items.length,
        uses,
        expired,
        min,
        low: uses < min,
        // 지금은 충분하지만 만료 후보를 빼면 최소 재고보다 적어지는 경우
        atRisk: uses >= min && uses - sumUses(expired) < min,
        // 서버가 오래된 순으로 보냅니다.
        oldest: items[0] ?? null,
      };
    });
    return { age, isExpired, live, services, expired: live.filter(isExpired) };
  }, [data]);

  if (!data || !stock) {
    return (
      <main className={s.page}>
        <h1 className={s.title}>초대장 자판기 관리자</h1>
        <form
          className={s.login}
          onSubmit={(e) => {
            e.preventDefault();
            void callAdmin({ action: "list" });
          }}
        >
          <label htmlFor="admin-password" className={s.muted}>
            관리자 비밀번호를 입력하면 재고를 볼 수 있어요.
          </label>
          <input
            id="admin-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="관리자 비밀번호"
            autoComplete="current-password"
            className={s.passwordInput}
          />
          <button
            type="submit"
            disabled={busy || !password}
            className={s.primaryButton}
          >
            {busy ? "확인 중…" : "로그인"}
          </button>
          {error && <p className={s.error} role="alert">{error}</p>}
        </form>
      </main>
    );
  }

  const { settings } = data;
  const inService = (item: AdminItem) =>
    service === "all" || item.service === service;
  const views: { id: View; label: string; items: AdminItem[] }[] = [
    { id: "live", label: "살아있음", items: stock.live.filter(inService) },
    { id: "expired", label: "만료 후보", items: stock.expired.filter(inService) },
    {
      id: "drawn",
      label: "소멸",
      items: data.items.filter((item) => !isLive(item) && inService(item)),
    },
    { id: "all", label: "전체", items: data.items.filter(inService) },
  ];
  const matched = views.find((v) => v.id === view)!.items;
  const ordered = sort === "oldest" ? matched : [...matched].reverse();
  // 우선예약한 초대장은 목록에서도 위쪽에 보여줍니다 (안에서는 기존 정렬 유지).
  const visible = [
    ...ordered.filter((item) => item.pinned),
    ...ordered.filter((item) => !item.pinned),
  ];
  // 필터로 가려진 항목은 선택돼 있어도 삭제 대상에 넣지 않습니다.
  const picked = visible.filter((item) => selected.has(item.id));
  const allPicked = visible.length > 0 && picked.length === visible.length;
  const expiredInService = stock.expired.filter(inService);
  const lowServices = stock.services.filter((row) => row.low);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function deleteItems(all: AdminItem[], what: string) {
    const targets = all.slice(0, MAX_BULK_DELETE);
    const lines = [`${what} ${targets.length}건을 삭제할까요? 되돌릴 수 없어요.`];
    if (all.length > targets.length) {
      lines.push(`한 번에 ${MAX_BULK_DELETE}건까지만 지울 수 있어 앞의 항목부터 지워요.`);
    }
    lines.push("");
    for (const row of stock!.services) {
      const mine = targets.filter((item) => item.service === row.info.id);
      if (mine.length === 0) continue;
      const after = row.uses - sumUses(mine.filter(isLive));
      lines.push(
        `${row.info.name} ${mine.length}건 · 남은 횟수 ${row.uses}회 → ${after}회` +
          (after < row.min ? ` (최소 ${row.min}회보다 부족)` : ""),
      );
    }
    const confirmKey = `delete:${targets.map((item) => item.id).join(",")}`;
    if (pendingConfirm !== confirmKey) {
      setPendingConfirm(confirmKey);
      setNotice(`${lines.join(" ")} 정말 삭제하려면 같은 버튼을 한 번 더 눌러 주세요.`);
      return;
    }
    setPendingConfirm(null);
    void callAdmin(
      { action: "delete", ids: targets.map((item) => item.id) },
      ({ deleted = 0 }) =>
        deleted === targets.length
          ? `${deleted}건을 삭제했어요.`
          : `${targets.length}건 중 ${deleted}건을 삭제했어요. 나머지는 이미 없거나 삭제하지 못했으니 목록을 확인해 주세요.`,
    );
  }

  function applyUses(item: AdminItem, remainingUses: number) {
    if (remainingUses === 0 && pendingConfirm !== `zero:${item.id}`) {
      setPendingConfirm(`zero:${item.id}`);
      setNotice(
        `${serviceName(item.service)} 초대장(${item.masked_link})의 남은 횟수를 0으로 바꿀까요? 더 이상 뽑히지 않아요. 정말 바꾸려면 한 번 더 눌러 주세요.`,
      );
      return;
    }
    setPendingConfirm(null);
    setEdits(({ [item.id]: _, ...rest }) => rest);
    void callAdmin(
      {
        action: "setUses",
        id: item.id,
        remainingUses,
        expected: item.remaining_uses,
      },
      () =>
        `${serviceName(item.service)} 초대장의 남은 횟수를 ${remainingUses}회로 바꿨어요.`,
    );
  }

  function togglePinned(item: AdminItem) {
    void callAdmin(
      { action: "setPinned", id: item.id, pinned: !item.pinned },
      () =>
        item.pinned
          ? `${serviceName(item.service)} 초대장 우선예약을 해제했어요.`
          : `${serviceName(item.service)} 초대장을 우선예약했어요. 같은 서비스에서 먼저 뽑혀요.`,
    );
  }

  return (
    <main className={s.page}>
      <header className={s.header}>
        <div>
          <h1 className={s.title}>초대장 재고 관리</h1>
          <p className={s.muted}>
            살아있는 초대장 {stock.live.length}장 · 남은 뽑기 {sumUses(stock.live)}회 ·{" "}
            {formatTime(data.now)} 기준
          </p>
        </div>
        <div className={s.headerButtons}>
          <button
            type="button"
            className={s.button}
            disabled={busy}
            onClick={() => void callAdmin({ action: "list" })}
          >
            {busy ? "처리 중…" : "새로고침"}
          </button>
          <button
            type="button"
            className={s.button}
            disabled={busy}
            onClick={() => {
              setData(null);
              setPassword("");
              setError(null);
              setNotice(null);
              setSelected(new Set());
              setEdits({});
            }}
          >
            로그아웃
          </button>
        </div>
      </header>

      {error && <p className={s.error} role="alert">{error}</p>}
      {notice && <p className={s.notice} role="status">{notice}</p>}

      {lowServices.length > 0 && (
        <p className={s.lowBanner}>
          <strong>⚠ 재고 부족</strong>{" "}
          {lowServices
            .map((row) => `${row.info.name} ${row.uses}/${row.min}회`)
            .join(" · ")}
        </p>
      )}

      <section className={s.summary} aria-label="서비스별 재고 요약">
        {stock.services.map((row) => (
          <article
            key={row.info.id}
            className={`${s.tile} ${row.low ? s.tileLow : ""} ${
              service === row.info.id ? s.tileActive : ""
            }`}
          >
            <button
              type="button"
              className={s.tileButton}
              aria-pressed={service === row.info.id}
              title="이 서비스만 보기"
              onClick={() =>
                setService(service === row.info.id ? "all" : row.info.id)
              }
            >
              <span className={s.tileHead}>
                <img src={row.info.icon} alt="" className={s.icon} />
                <strong>{row.info.name}</strong>
                {row.low ? (
                  <span className={`${s.badge} ${s.badgeLow}`}>
                    ⚠ {row.uses === 0 ? "품절" : "부족"}
                  </span>
                ) : row.atRisk ? (
                  <span className={`${s.badge} ${s.badgeExpired}`}>정리 시 부족</span>
                ) : null}
              </span>
              <span className={s.tileValue}>
                {row.uses}
                <small>회 남음</small>
              </span>
              <span className={s.tileMeta}>살아있는 초대장 {row.count}장</span>
              <span className={s.tileMeta}>
                {row.oldest
                  ? `가장 오래된 등록 ${formatAge(stock.age(row.oldest))} (${formatTime(row.oldest.created_at).split(" ")[0]})`
                  : "등록된 재고 없음"}
              </span>
              <span className={row.expired.length > 0 ? s.tileExpired : s.tileMeta}>
                만료 후보 {row.expired.length}장
                {row.expired.length > 0 && ` · ${sumUses(row.expired)}회`}
              </span>
            </button>
            <NumberSetting
              key={row.min}
              label="최소 유지"
              unit="회"
              value={row.min}
              min={0}
              max={MAX_MIN_STOCK}
              busy={busy}
              onSave={(value) =>
                void callAdmin(
                  { action: "setSettings", minStock: { [row.info.id]: value } },
                  () =>
                    value === 0
                      ? `${row.info.name} 재고 경고를 껐어요.`
                      : `${row.info.name} 최소 유지 재고를 ${value}회로 저장했어요.`,
                )
              }
            />
          </article>
        ))}
      </section>

      <section className={s.expiry} aria-label="만료 후보 정리">
        <div className={s.expiryText}>
          <strong>
            만료 후보 {expiredInService.length}장
            {service !== "all" && ` (${serviceName(service)})`}
          </strong>
          <p className={s.muted}>
            오래된 초대장은 다른 곳에서 이미 쓰였을 수 있어요. 자동으로 지우지 않아요.
          </p>
        </div>
        <NumberSetting
          key={settings.expiryDays}
          label="등록 후"
          unit="일 지나면 후보"
          value={settings.expiryDays}
          min={1}
          max={MAX_EXPIRY_DAYS}
          busy={busy}
          onSave={(value) =>
            void callAdmin({ action: "setSettings", expiryDays: value }, () =>
              `만료 기준을 ${value}일로 저장했어요.`,
            )
          }
        />
        {expiredInService.length > 0 && (
          <div className={s.expiryButtons}>
            <button type="button" className={s.button} onClick={() => setView("expired")}>
              목록 보기
            </button>
            <button
              type="button"
              className={s.dangerButton}
              disabled={busy}
              onClick={() =>
                deleteItems(
                  expiredInService,
                  `${service === "all" ? "" : `${serviceName(service)} `}만료 후보`,
                )
              }
            >
              한 번에 정리
            </button>
          </div>
        )}
      </section>

      <section aria-label="초대장 목록">
        <div className={s.filters}>
          <div className={s.tabs} role="group" aria-label="상태 필터">
            {views.map((v) => (
              <button
                key={v.id}
                type="button"
                aria-pressed={view === v.id}
                className={`${s.tab} ${view === v.id ? s.tabActive : ""}`}
                onClick={() => setView(v.id)}
              >
                {v.label} {v.items.length}
              </button>
            ))}
          </div>
          <select
            value={service}
            onChange={(e) => setService(e.target.value as ServiceId | "all")}
            className={s.select}
            aria-label="서비스 필터"
          >
            <option value="all">모든 서비스</option>
            {SERVICES.map((info) => (
              <option key={info.id} value={info.id}>
                {info.name}
              </option>
            ))}
          </select>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as Sort)}
            className={s.select}
            aria-label="정렬"
          >
            <option value="oldest">오래된순</option>
            <option value="newest">최근 등록순</option>
          </select>
        </div>

        {visible.length === 0 ? (
          <p className={s.empty}>조건에 맞는 초대장이 없어요.</p>
        ) : (
          <>
            <div className={s.bulkBar}>
              <label className={s.checkLabel}>
                <input
                  type="checkbox"
                  checked={allPicked}
                  ref={(el) => {
                    if (el) el.indeterminate = picked.length > 0 && !allPicked;
                  }}
                  onChange={() =>
                    setSelected(
                      allPicked ? new Set() : new Set(visible.map((item) => item.id)),
                    )
                  }
                />
                {picked.length > 0 ? `${picked.length}건 선택` : "전체 선택"}
              </label>
              <button
                type="button"
                className={s.dangerButton}
                disabled={busy || picked.length === 0}
                onClick={() => deleteItems(picked, "선택한 초대장")}
              >
                선택 삭제
              </button>
            </div>
            <ul className={s.list}>
              {visible.map((item) => {
                const name = serviceName(item.service);
                const draft = edits[item.id] ?? String(item.remaining_uses);
                const draftValid =
                  /^\d+$/.test(draft) && Number(draft) <= MAX_ADMIN_USES;
                const changed = draft !== String(item.remaining_uses);
                return (
                  <li
                    key={item.id}
                    className={`${s.row} ${selected.has(item.id) ? s.rowPicked : ""}`}
                  >
                    <label className={s.rowCheck}>
                      <input
                        type="checkbox"
                        checked={selected.has(item.id)}
                        onChange={() => toggle(item.id)}
                        aria-label={`${name} ${item.masked_link} 선택`}
                      />
                    </label>
                    <div className={s.rowMain}>
                      <div className={s.rowHead}>
                        <strong>{name}</strong>
                        <span className={s.mono}>{item.masked_link}</span>
                        {item.pinned && (
                          <span className={`${s.badge} ${s.badgePinned}`}>📌 우선예약</span>
                        )}
                        {!isLive(item) ? (
                          <span className={`${s.badge} ${s.badgeDrawn}`}>소멸</span>
                        ) : stock.isExpired(item) ? (
                          <span className={`${s.badge} ${s.badgeExpired}`}>만료 후보</span>
                        ) : null}
                      </div>
                      <div className={s.rowMeta}>
                        <span>
                          등록 {formatAge(stock.age(item))} ({formatTime(item.created_at)})
                        </span>
                        <span>뽑힘 {item.draw_count}회</span>
                        {item.last_drawn_at && (
                          <span>마지막 {formatTime(item.last_drawn_at)}</span>
                        )}
                        <span>등록자 {item.owner_serial}</span>
                      </div>
                    </div>
                    <form
                      className={s.uses}
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (changed && draftValid && !busy) applyUses(item, Number(draft));
                      }}
                    >
                      <span className={s.usesLabel}>남은 횟수</span>
                      <button
                        type="button"
                        className={s.stepButton}
                        disabled={busy || item.remaining_uses <= 0}
                        onClick={() => applyUses(item, item.remaining_uses - 1)}
                        aria-label="남은 횟수 1 줄이기"
                      >
                        −
                      </button>
                      <input
                        type="text"
                        inputMode="numeric"
                        className={s.numberInput}
                        value={draft}
                        onChange={(e) =>
                          setEdits((prev) => ({ ...prev, [item.id]: e.target.value }))
                        }
                        aria-label="남은 횟수"
                        aria-invalid={!draftValid}
                      />
                      <button
                        type="button"
                        className={s.stepButton}
                        disabled={busy || item.remaining_uses >= MAX_ADMIN_USES}
                        onClick={() => applyUses(item, item.remaining_uses + 1)}
                        aria-label="남은 횟수 1 늘리기"
                      >
                        +
                      </button>
                      {changed && (
                        <button
                          type="submit"
                          className={s.smallButton}
                          disabled={busy || !draftValid}
                        >
                          적용
                        </button>
                      )}
                    </form>
                    <button
                      type="button"
                      className={`${s.pinButton} ${item.pinned ? s.pinButtonActive : ""}`}
                      disabled={busy}
                      aria-pressed={item.pinned}
                      onClick={() => togglePinned(item)}
                    >
                      {item.pinned ? "우선예약 해제" : "우선예약"}
                    </button>
                    <button
                      type="button"
                      className={s.deleteButton}
                      disabled={busy}
                      onClick={() => deleteItems([item], `${name} 초대장(${item.masked_link})`)}
                    >
                      삭제
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
        <p className={s.muted}>
          남은 횟수를 0으로 바꾸면 기록은 남고 더 이상 뽑히지 않아요. 소멸한 초대장은 1
          이상으로 바꾸면 다시 뽑을 수 있어요. 우선예약한 초대장은 같은 서비스에서
          먼저 뽑혀요.
        </p>
      </section>
    </main>
  );
}
