"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  BENEFITS_CHECKED_ON,
  DRAW_LIMITS,
  MUSE_JOIN_URL,
  SERVICES,
  isValidSerial,
  serviceName,
  type ServiceId,
} from "@/lib/services";
import {
  analyzeInvite,
  extractMuseCode,
  inviteIssueMessage,
} from "@/lib/invite-parser";

interface StateData {
  counts: Record<ServiceId, number>;
  totalDrawn: number;
  recent: Array<{ service: ServiceId; drawn_at: string }>;
  demo: boolean;
}

interface StatusItem {
  service: ServiceId;
  status: "available" | "drawn";
  remaining_uses: number;
  total_uses: number;
  draw_count: number;
  created_at: string;
  last_drawn_at: string | null;
  drawn_at: string | null;
}

const SERIAL_KEY = "invite-vending-serial";
const DRAW_KEY = "invite-vending-draws";
const DRAWN_KEY = "invite-vending-last-drawn";
const BIRD_POPUP_KEY = "invite-vending-bird-popup-hide";
// 버드 크리스마스 이벤트 종료: 2026-12-24 23:59 KST
const BIRD_EVENT_END = Date.UTC(2026, 11, 24, 14, 59, 59);

interface DrawRecord {
  date: string;
  slots: Partial<Record<ServiceId, boolean>>;
  redraws: number;
}

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function loadDrawRecord(): DrawRecord {
  try {
    const raw = localStorage.getItem(DRAW_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DrawRecord;
      if (parsed.date === todayKey()) return parsed;
    }
  } catch {}
  return { date: todayKey(), slots: {}, redraws: 0 };
}

function saveDrawRecord(r: DrawRecord) {
  localStorage.setItem(DRAW_KEY, JSON.stringify(r));
}

interface DrawnResult {
  service: ServiceId;
  link: string;
  code?: string;
  joinUrl?: string;
  /** 뽑을 때 서버가 발급한 토큰. 이걸로 서버에서 오늘 뽑은 초대장을 다시 조회합니다. */
  token?: string;
}

interface DrawnInviteView {
  /** 코드 형태(뮤즈 6자리, BIRD-/VY- 코드 등)인지 링크 형태인지 */
  kind: "code" | "link";
  /** 화면에 보여줄 코드 또는 링크 */
  value: string;
  /** 복사 버튼이 클립보드에 넣을 값 */
  copyValue: string;
  /** '가입하러 가기' 버튼이 여는 주소 */
  joinUrl: string;
}

/** 코드만 뽑힌 경우 가입하러 갈 서비스 주소 */
const SERVICE_JOIN_URLS: Record<ServiceId, string> = {
  muse: MUSE_JOIN_URL,
  bird: "https://bird.naver.com",
  keyring: "https://keyringapp.ai",
  pickle: "https://pickle.com",
  vooy: "https://vooy.com",
};

function isHttpUrl(value: string): boolean {
  return /^https?:\/\/\S+$/i.test(value);
}

/** 스킴 없이 저장된 도메인 형태(pickle.com/i/…)도 링크로 봅니다. */
function isBareDomainLink(value: string): boolean {
  return /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/\S*)?$/i.test(value);
}

/**
 * 뽑은 초대장을 코드 형태와 링크 형태로 나눕니다.
 * - 뮤즈 6자리, BIRD-/VY- 코드처럼 코드만 있으면 '코드 복사' + 서비스 가입 주소
 * - http(s) 링크면 '링크 복사' + 그 링크 자체로 이동
 */
function getDrawnInviteView(drawn: DrawnResult): DrawnInviteView {
  if (drawn.service === "muse") {
    const code =
      extractMuseCode(drawn.code ?? drawn.link) ?? drawn.code ?? drawn.link;
    return {
      kind: "code",
      value: code,
      copyValue: code,
      joinUrl: drawn.joinUrl ?? MUSE_JOIN_URL,
    };
  }
  const raw = (drawn.code ?? drawn.link).trim();
  // 버드·부이는 코드 입력칸이 없어 초대 링크로 들어가야만 연결됩니다.
  // 코드만 저장된 기존 재고도 표시 단계에서 링크로 복원합니다 (2026-12-23).
  if (drawn.service === "bird" && /^BIRD-[A-Za-z0-9_-]+$/i.test(raw)) {
    const url = `https://bird.naver.com/invite/${raw.toUpperCase()}`;
    return { kind: "link", value: url, copyValue: url, joinUrl: url };
  }
  if (drawn.service === "vooy" && /^VY-[A-Za-z0-9-]+$/i.test(raw)) {
    const code = raw.toUpperCase();
    const url = `https://link.vooy.com/invite?invite_code=${code}&fallback_desktop=${encodeURIComponent(`https://app.vooy.com/invite/${code}`)}`;
    return { kind: "link", value: url, copyValue: url, joinUrl: url };
  }
  if (isHttpUrl(raw)) {
    return { kind: "link", value: raw, copyValue: raw, joinUrl: raw };
  }
  if (!drawn.code && isBareDomainLink(raw)) {
    const url = `https://${raw}`;
    return { kind: "link", value: raw, copyValue: url, joinUrl: url };
  }
  return {
    kind: "code",
    value: raw,
    copyValue: raw,
    joinUrl: drawn.joinUrl ?? SERVICE_JOIN_URLS[drawn.service],
  };
}

interface DrawnStore {
  date: string;
  byService: Partial<Record<ServiceId, DrawnResult>>;
  last?: ServiceId;
}

function loadDrawnStore(): DrawnStore {
  try {
    const raw = localStorage.getItem(DRAWN_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DrawnStore & { drawn?: DrawnResult };
      if (parsed.date === todayKey()) {
        // 예전 형식({ drawn })도 읽어서 슬롯별 저장으로 옮긴다.
        if (parsed.byService) return parsed;
        if (parsed.drawn?.link) {
          return {
            date: parsed.date,
            byService: { [parsed.drawn.service]: parsed.drawn },
            last: parsed.drawn.service,
          };
        }
      }
    }
  } catch {}
  return { date: todayKey(), byService: {} };
}

function saveDrawnResult(d: DrawnResult | null, service?: ServiceId) {
  try {
    const store = loadDrawnStore();
    if (d) {
      store.byService[d.service] = d;
      store.last = d.service;
    } else if (service) {
      delete store.byService[service];
      if (store.last === service) store.last = undefined;
    } else {
      localStorage.removeItem(DRAWN_KEY);
      return;
    }
    localStorage.setItem(DRAWN_KEY, JSON.stringify(store));
  } catch {}
}

function loadDrawnResult(service?: ServiceId): DrawnResult | null {
  const store = loadDrawnStore();
  if (service) return store.byService[service] ?? null;
  if (store.last) return store.byService[store.last] ?? null;
  const values = Object.values(store.byService);
  return values.length > 0 ? values[values.length - 1] : null;
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString("ko-KR", {
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** 뽑기 연출이 보이도록 기다리는 시간. 모션 줄이기를 켠 경우엔 기다리지 않습니다. */
function drawAnimationDelay(): Promise<void> {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return new Promise((resolve) => setTimeout(resolve, reduced ? 0 : 1500));
}

const CONFETTI_COLORS = ["#ffd166", "#ff5c8a", "#4cc9f0", "#7ee2a8", "#c77dff"];

/** 당첨 순간 팝업 위에서 흩날리는 색종이 */
function Confetti() {
  return (
    <div className="confetti" aria-hidden="true">
      {Array.from({ length: 36 }, (_, i) => (
        <i
          key={i}
          style={{
            left: `${(i * 37) % 100}%`,
            background: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
            animationDelay: `${(i % 9) * 70}ms`,
            animationDuration: `${1500 + (i % 5) * 220}ms`,
          }}
        />
      ))}
    </div>
  );
}

/**
 * 상단 배너 자리 (예정)
 * 나중에 배너를 넣을 때 이 컴포넌트 안에 이미지/링크를 넣으면 됩니다.
 * 예: return <a href="..."><img src="/banner.png" alt="..." /></a>;
 */
/** Rolling Numbers: 자리별 컬럼이 슬롯처럼 굴러가며 숫자가 바뀐다 (stagger 45ms) */
function RollingNumber({ value }: { value: number }) {
  const digits = String(Math.max(0, value)).split("");
  return (
    <span className="rolling-number" role="img" aria-label={String(value)}>
      {digits.map((d, i) => (
        <span key={`${digits.length}-${i}`} className="rolling-digit" aria-hidden="true">
          <span
            className="rolling-digit-strip"
            style={{
              transform: `translateY(-${Number(d)}em)`,
              transitionDelay: `${i * 45}ms`,
            }}
          >
            {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
              <span key={n}>{n}</span>
            ))}
          </span>
        </span>
      ))}
    </span>
  );
}

function BannerSlot() {
  return null;
}

export default function Home() {
  const [state, setState] = useState<StateData | null>(null);
  const [loadError, setLoadError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [openInfo, setOpenInfo] = useState<ServiceId | null>(null);
  const [drawing, setDrawing] = useState<ServiceId | null>(null);
  const [drawn, setDrawn] = useState<DrawnResult | null>(null);
  const [showDrawn, setShowDrawn] = useState(false);
  const [notice, setNotice] = useState<{ title: string; body: string } | null>(null);
  // 캡슐이 나오는 뽑기 연출 중인 서비스와, 새로 뽑은 직후의 당첨 연출 여부
  const [rolling, setRolling] = useState<ServiceId | null>(null);
  const [celebrate, setCelebrate] = useState(false);
  // Shared Element 근사: 누른 슬롯 카드 중심이 화면 중심에서 얼마나 떨어졌는지.
  // 결과 팝업이 그 지점에서 커지며 등장한다.
  const [popDelta, setPopDelta] = useState<{ x: number; y: number } | null>(null);
  // 복사한 초대장 값. 이 값과 지금 뽑은 초대장이 같을 때만
  // '가입하러 가기' 버튼이 활성화됩니다. 새 초대장을 뽑으면 자동으로 비활성화돼요.
  const [copiedInvite, setCopiedInvite] = useState<string | null>(null);
  const [copyError, setCopyError] = useState("");

  const [link, setLink] = useState("");
  const [museConfirmed, setMuseConfirmed] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [registerError, setRegisterError] = useState("");
  const [registered, setRegistered] = useState<{
    serial: string;
    isNewSerial: boolean;
    service: ServiceId;
  } | null>(null);
  const [mySerial, setMySerial] = useState("");
  const [promoCopied, setPromoCopied] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [showBirdPopup, setShowBirdPopup] = useState(false);

  const [statusSerial, setStatusSerial] = useState("");
  const [statusItems, setStatusItems] = useState<StatusItem[] | null>(null);
  const [statusError, setStatusError] = useState("");
  const [checking, setChecking] = useState(false);
  const [drawRecord, setDrawRecord] = useState<DrawRecord>({
    date: "",
    slots: {},
    redraws: 0,
  });

  const invite = link.trim() ? analyzeInvite(link, museConfirmed) : null;
  const serialInvalid = !!mySerial.trim() && !isValidSerial(mySerial);
  const canRegister = invite?.kind === "ok" && !serialInvalid && !registering;

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetch("/api/state", {
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setLoadError(
          typeof data?.error === "string" && data.error
            ? data.error
            : "재고를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.",
        );
        return;
      }
      setState(data);
      setLoadError("");
    } catch (e) {
      setLoadError(
        e instanceof Error && e.name === "TimeoutError"
          ? "재고 불러오기가 오래 걸리고 있어요. 잠시 후 다시 시도해 주세요."
          : "재고를 불러오지 못했어요. 네트워크 연결을 확인하고 다시 시도해 주세요.",
      );
    } finally {
      setRefreshing(false);
    }
  }, []);

  const [pullY, setPullY] = useState(0);
  const pullStart = useRef<number | null>(null);
  useEffect(() => {
    const onStart = (e: TouchEvent) => {
      pullStart.current = window.scrollY <= 0 ? e.touches[0].clientY : null;
    };
    const onMove = (e: TouchEvent) => {
      if (pullStart.current == null) return;
      const dy = e.touches[0].clientY - pullStart.current;
      if (dy > 0) setPullY(Math.min(dy * 0.5, 80));
    };
    const onEnd = () => {
      if (pullY > 50) refresh();
      pullStart.current = null;
      setPullY(0);
    };
    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: true });
    window.addEventListener("touchend", onEnd);
    return () => {
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
    };
  }, [pullY, refresh]);

  // 버드 크리스마스 이벤트 팝업: 이벤트 기간 중, 재고 있고, 오늘 버드를 뽑지 않았고,
  // "오늘 하루 보지 않기"를 누르지 않았을 때만 진입 초반에 한 번 띄웁니다.
  useEffect(() => {
    if (!state || Date.now() > BIRD_EVENT_END) return;
    if ((state.counts.bird ?? 0) <= 0) return;
    if (loadDrawRecord().slots.bird) return;
    try {
      if (localStorage.getItem(BIRD_POPUP_KEY) === todayKey()) return;
    } catch {}
    const t = setTimeout(() => setShowBirdPopup(true), 800);
    return () => clearTimeout(t);
  }, [state]);

  useEffect(() => {
    refresh();
    setDrawRecord(loadDrawRecord());
    const lastDrawn = loadDrawnResult();
    if (lastDrawn) setDrawn(lastDrawn);
    try {
      const saved = localStorage.getItem(SERIAL_KEY);
      if (saved) {
        setMySerial(saved);
        setStatusSerial(saved);
      }
    } catch {}
  }, [refresh]);

  async function handleDraw(service: ServiceId) {
    const record = loadDrawRecord();
    if (record.slots[service]) {
      const saved = loadDrawnResult(service);
      // 브라우저에 저장된 결과가 없어도 서버에서 오늘 뽑은 초대장을 다시 조회한다.
      // 뽑을 때 받은 토큰이 있으면 토큰으로, 없으면(토큰 도입 전 뽑은 경우)
      // 서버가 같은 IP 기록으로 찾아준다.
      setCelebrate(false);
      setDrawing(service);
      try {
        const res = await fetch("/api/drawn", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ service, token: saved?.token ?? null }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.link) {
          const result: DrawnResult = {
            service,
            link: data.link,
            code: data.code,
            joinUrl: data.joinUrl,
            token: saved?.token,
          };
          setDrawn(result);
          saveDrawnResult(result);
          setShowDrawn(true);
          return;
        }
      } catch {}
      finally {
        setDrawing(null);
      }
      if (saved) {
        setDrawn(saved);
        setShowDrawn(true);
        return;
      }
      setNotice({
        title: `${serviceName(service)} 초대장은 오늘 이미 뽑았어요`,
        body: "서버에서도 오늘 뽑은 초대장을 찾지 못했어요. 슬롯당 하루 1번만 뽑을 수 있으니, 내일 다시 뽑아 주세요.",
      });
      return;
    }
    if (!window.confirm(`${serviceName(service)} 초대장을 뽑을까요? 뽑으면 바로 사용 처리돼요.`)) return;
    setDrawing(service);
    setRolling(service);
    try {
      const [res] = await Promise.all([
        fetch("/api/draw", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ service }),
        }),
        drawAnimationDelay(),
      ]);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "뽑기에 실패했어요.");
      const result = {
        service,
        link: data.link,
        code: data.code,
        joinUrl: data.joinUrl,
        token: data.drawToken,
      };
      setDrawn(result);
      saveDrawnResult(result);
      setCelebrate(true);
      setShowDrawn(true);
      setRolling(null);
      const next = loadDrawRecord();
      next.slots[service] = true;
      saveDrawRecord(next);
      setDrawRecord(next);
      await refresh();
    } catch (e) {
      setNotice({
        title: "뽑지 못했어요",
        body: e instanceof Error ? e.message : "뽑기에 실패했어요.",
      });
      await refresh();
    } finally {
      setRolling(null);
      setDrawing(null);
    }
  }

  async function handleRedraw() {
    if (!drawn) return;
    if (loadDrawRecord().redraws >= DRAW_LIMITS.redrawPerDay) {
      setNotice({
        title: "다시 뽑기 횟수를 다 썼어요",
        body: `다시 뽑기는 하루 ${DRAW_LIMITS.redrawPerDay}번까지만 할 수 있어요. 내일 다시 시도해 주세요.`,
      });
      return;
    }
    if (
      !window.confirm(
        "이 초대장을 '등록 안 됨'으로 신고하고 다른 초대장을 뽑을까요?",
      )
    )
      return;
    setDrawing(drawn.service);
    setRolling(drawn.service);
    try {
      const [res] = await Promise.all([
        fetch("/api/draw", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            service: drawn.service,
            redrawLink: drawn.link,
            redrawToken: drawn.token,
          }),
        }),
        drawAnimationDelay(),
      ]);
      const data = await res.json();
      if (!res.ok) {
        // 서버가 실제로 폐기한 경우에만 저장된 초대장을 지운다.
        if (data.discarded === true) {
          saveDrawnResult(null, drawn.service);
          setDrawn(null);
          setShowDrawn(false);
          // 쓸 수 있는 초대장을 받지 못했으니 재고가 생기면 오늘 다시 뽑을 수 있게 한다.
          const record = loadDrawRecord();
          delete record.slots[drawn.service];
          saveDrawRecord(record);
          setDrawRecord(record);
        }
        throw new Error(data.error ?? "다시 뽑기에 실패했어요.");
      }
      const result = {
        service: drawn.service,
        link: data.link,
        code: data.code,
        joinUrl: data.joinUrl,
        token: data.drawToken,
      };
      setDrawn(result);
      saveDrawnResult(result);
      setCelebrate(true);
      setShowDrawn(true);
      setRolling(null);
      const next = loadDrawRecord();
      next.redraws += 1;
      saveDrawRecord(next);
      setDrawRecord(next);
      await refresh();
    } catch (e) {
      const message =
        e instanceof Error ? e.message : "다시 뽑기에 실패했어요.";
      setNotice({ title: "다시 뽑지 못했어요", body: message });
      await refresh();
    } finally {
      setRolling(null);
      setDrawing(null);
    }
  }

  async function handleCopyInvite(value: string) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        throw new Error("clipboard unavailable");
      }
    } catch {
      // 클립보드 API가 막힌 브라우저에서는 임시 입력칸으로 복사합니다.
      try {
        const textarea = document.createElement("textarea");
        textarea.value = value;
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(textarea);
        if (!ok) throw new Error("copy failed");
      } catch {
        setCopyError("복사에 실패했어요. 코드나 링크를 직접 선택해 복사해 주세요.");
        return;
      }
    }
    setCopyError("");
    setCopiedInvite(value);
  }

  async function handleRegister() {
    setRegistering(true);
    setRegisterError("");
    setRegistered(null);
    try {
      const res = await fetch("/api/invites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          link: link.trim(),
          service: invite?.kind === "ok" ? invite.service : null,
          serial: mySerial.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "등록에 실패했어요.");
      try {
        localStorage.setItem(SERIAL_KEY, data.serial);
      } catch {}
      setMySerial(data.serial);
      setStatusSerial(data.serial);
      setRegistered(data);
      setLink("");
      setMuseConfirmed(false);
      await refresh();
    } catch (e) {
      setRegisterError(e instanceof Error ? e.message : "등록에 실패했어요.");
    } finally {
      setRegistering(false);
    }
  }

  async function handleStatus() {
    setChecking(true);
    setStatusError("");
    setStatusItems(null);
    try {
      const res = await fetch("/api/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ serial: statusSerial }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "조회에 실패했어요.");
      setStatusItems(data.items);
    } catch (e) {
      setStatusError(e instanceof Error ? e.message : "조회에 실패했어요.");
    } finally {
      setChecking(false);
    }
  }

  const infoService = SERVICES.find((s) => s.id === openInfo);
  const waiting = statusItems?.filter((i) => i.status === "available").length ?? 0;
  const waitingUses =
    statusItems
      ?.filter((i) => i.status === "available")
      .reduce((sum, i) => sum + i.remaining_uses, 0) ?? 0;
  const used = statusItems?.filter((i) => i.status === "drawn").length ?? 0;

  // 첫 재고 조회가 끝나기 전. 이때는 품절로 보이지 않게 스켈레톤을 보여줍니다.
  const loading = state === null && !loadError;

  const drawnView = drawn ? getDrawnInviteView(drawn) : null;
  const inviteCopied =
    drawnView !== null && copiedInvite === drawnView.copyValue;

  function renderCopyButton(style: React.CSSProperties) {
    if (!drawnView) return null;
    return (
      <button style={style} onClick={() => handleCopyInvite(drawnView.copyValue)}>
        {drawnView.kind === "code" ? "코드 복사" : "링크 복사"}
      </button>
    );
  }

  function renderJoinButton() {
    if (!drawnView) return null;
    return (
      <button
        style={{
          ...styles.joinButton,
          ...(inviteCopied ? styles.joinButtonActive : styles.joinButtonDisabled),
        }}
        disabled={!inviteCopied}
        aria-disabled={!inviteCopied}
        onClick={() =>
          window.open(drawnView.joinUrl, "_blank", "noopener,noreferrer")
        }
      >
        가입하러 가기
      </button>
    );
  }

  function renderCopyHint() {
    if (!drawnView) return null;
    if (copyError) return <p style={styles.error}>{copyError}</p>;
    return (
      <p style={styles.muted}>
        {inviteCopied
          ? "복사됐어요. 이제 가입하러 가기를 눌러 주세요."
          : drawnView.kind === "code"
            ? "먼저 코드를 복사하면 가입하러 가기가 활성화돼요."
            : "먼저 링크를 복사하면 가입하러 가기가 활성화돼요."}
      </p>
    );
  }

  return (
    <main style={styles.main}>
      {pullY > 0 && (
        <div style={{ textAlign: "center", height: pullY, overflow: "hidden", fontSize: 13, opacity: 0.8 }}>
          {pullY > 50 ? "놓으면 새로고침" : "아래로 당겨 새로고침"}
        </div>
      )}
      {refreshing && pullY === 0 && (
        <div style={{ textAlign: "center", fontSize: 13, opacity: 0.8 }}>새로고침 중…</div>
      )}
      {/* ===== 상단 배너 영역 (나중에 배너 삽입 예정) ===== */}
      <BannerSlot />

      <header style={styles.header}>
        <h1 style={styles.title}>AI비서 초대장 품앗이 자판기</h1>
        {state && state.recent.length > 0 && (() => {
          const items = state.recent
            .filter((r) => Date.now() - new Date(r.drawn_at).getTime() <= 7 * 24 * 3600 * 1000)
            .slice(0, 5)
            .map((r) => {
              const mins = Math.floor((Date.now() - new Date(r.drawn_at).getTime()) / 60000);
              const when = mins < 1 ? "방금" : mins < 60 ? `${mins}분 전` : mins < 1440 ? `${Math.floor(mins / 60)}시간 전` : `${Math.floor(mins / 1440)}일 전`;
              return `${when} ${serviceName(r.service)} 초대장 1개가 뽑혔어요`;
            });
          if (items.length === 0) return null;
          const line = (hidden: boolean) => (
            <span className={hidden ? "activity-copy activity-copy-dup" : "activity-copy"} aria-hidden={hidden || undefined}>
              {items.map((t, i) => (
                <span key={i} className="activity-item">
                  <span style={{ color: "#4ade80" }}>●</span> {t}
                </span>
              ))}
            </span>
          );
          return (
            <p className="activity-marquee" style={{ fontSize: 13, opacity: 0.85, margin: "4px 0 0" }}>
              <span
                className="activity-track"
                style={{ animationDuration: `${Math.max(20, items.length * 10)}s` }}
              >
                {line(false)}
                {line(true)}
              </span>
            </p>
          );
        })()}
        <p style={styles.subtitle}>
          남는 초대장은 넣고, 필요한 건 하루 한 번씩 뽑아가세요.
          {loading && <span className="counter-skeleton" aria-hidden="true" />}
          {state && state.totalDrawn > 0 && (
            <strong style={styles.counter}> 지금까지 <RollingNumber value={state.totalDrawn} />장!</strong>
          )}
        </p>
        {state?.demo && (
          <p style={styles.demoNotice}>
            데모 모드예요. 데이터베이스가 연결되지 않아 서버가 재시작되면
            초기화돼요.
          </p>
        )}
        {loadError && (
          <>
            <p style={styles.error}>{loadError}</p>
            <button
              style={{
                ...styles.chip,
                opacity: refreshing ? 0.6 : 1,
                cursor: refreshing ? "wait" : "pointer",
              }}
              disabled={refreshing}
              aria-disabled={refreshing}
              onClick={refresh}
            >
              {refreshing ? "불러오는 중…" : "다시 불러오기"}
            </button>
          </>
        )}
      </header>

      <section style={styles.vending} aria-busy={loading}>
        {loading && (
          <p className="sr-only" role="status">
            재고를 불러오는 중이에요.
          </p>
        )}
        <div style={styles.bulbs} aria-hidden="true">
          {["#ffd166", "#ff5c8a", "#4cc9f0", "#7ee2a8", "#c77dff", "#ffb347", "#ff8fab", "#90e0a8", "#ffd166", "#4cc9f0"].map(
            (c, i) => (
              <span
                key={i}
                className={rolling || loading ? "bulb-blink" : undefined}
                style={{
                  ...styles.bulb,
                  background: c,
                  boxShadow: `0 0 10px ${c}`,
                  animationDelay: `${(i % 2) * 150}ms`,
                }}
              />
            ),
          )}
        </div>
        <div className="vending-grid">
        {SERVICES.map((s) => {
          const count = state?.counts[s.id] ?? 0;
          const drawnToday = !!drawRecord.slots[s.id];
          const soldOut = state !== null && count === 0 && !drawnToday;
          return (
            <article key={s.id} className="slot-card" style={styles.card}>
              <div className={`vending-thumb${loading ? " thumb-loading" : ""}`} style={{ ...styles.thumb, background: s.id === "muse" ? "#ffffff" : s.gradient }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={s.icon} alt={`${s.name} 앱 아이콘`} style={styles.thumbIcon} />
                <button
                  style={styles.infoButton}
                  aria-label={`${s.name} 설명 보기`}
                  onClick={() => setOpenInfo(s.id)}
                >
                  ?
                </button>
                {s.id === "bird" && Date.now() <= BIRD_EVENT_END && (
                  <span style={styles.eventSticker}>EVENT 🎄 +2,000P</span>
                )}
              </div>
              <div style={styles.nameRow}>
                <h2 style={styles.cardName}>{s.name}</h2>
                {loading ? (
                  <span className="skeleton badge-loading" aria-hidden="true" />
                ) : (
                  <span style={styles.badge}>
                    {state === null ? "…" : count > 0 ? <>뽑기 <RollingNumber value={count} />회 남음</> : "품절"}
                  </span>
                )}
              </div>
              <button
                className={`draw-button${loading ? " button-loading" : ""}${drawing === s.id ? " button-morphing" : ""}`}
                style={
                  state === null || soldOut
                    ? undefined // 로딩·불러오기 실패·품절은 globals.css의 회색 기본 모양
                    : ({
                        "--bg": DRAW_COLORS[s.id].bg,
                        "--fg": DRAW_COLORS[s.id].fg,
                        "--edge": DRAW_COLORS[s.id].edge,
                      } as React.CSSProperties)
                }
                disabled={state === null || soldOut || drawing !== null}
                aria-disabled={state === null || soldOut || drawing !== null}
                onClick={(e) => {
                  const r = e.currentTarget.closest("article")?.getBoundingClientRect();
                  if (r) {
                    setPopDelta({
                      x: r.left + r.width / 2 - window.innerWidth / 2,
                      y: r.top + r.height / 2 - window.innerHeight / 2,
                    });
                  }
                  handleDraw(s.id);
                }}
              >
                {loading ? (
                  <>
                    불러오는 중
                    <span className="loading-dots" aria-hidden="true">
                      <i>.</i>
                      <i>.</i>
                      <i>.</i>
                    </span>
                  </>
                ) : state === null ? (
                  "불러오기 실패"
                ) : drawing === s.id ? (
                  <>
                    <span className="sr-only">뽑는 중</span>
                    <span className="loading-dots" aria-hidden="true">
                      <i>.</i>
                      <i>.</i>
                      <i>.</i>
                    </span>
                  </>
                ) : drawnToday ? (
                  "뽑은 초대장 보기"
                ) : soldOut ? (
                  "품절"
                ) : (
                  "뽑기"
                )}
              </button>
            </article>
          );
        })}
          <a href="#register" style={styles.insertCard}>
            <span style={styles.insertPlus}>+</span>
            <span style={styles.insertText}>초대장 넣기</span>
            <span style={styles.insertSub}>남는 초대장 나누기</span>
          </a>
        </div>
      </section>

      <section style={styles.panel}>
        <h2 style={styles.sectionTitle}>📣 자판기 홍보하기</h2>
        <p style={styles.muted}>
          내 초대장을 한 번에 홍보하세요! 아래 문구를 복사해서 스레드·카톡·커뮤니티에 붙여넣으면 돼요.
        </p>
        <p style={styles.promoText}>
          {`AI 초대장 뽑아 쓰는 자판기 만들었어! ${SERVICES.filter(
            (s) => (state?.counts[s.id] ?? 0) > 0,
          )
            .map((s) => s.name)
            .join("·")} 초대장 넣어뒀으니까 필요하면 뽑아가고, 남는 초대장 있으면 넣어줘 🎰${
            Date.now() <= BIRD_EVENT_END
              ? " 버드는 24일까지 친구 초대하면 양쪽 다 Npay 2,000포인트 준대!"
              : ""
          } https://invite-vending-public.vercel.app`}
        </p>
        <button
          style={styles.primaryButton}
          onClick={async () => {
            const inStock = SERVICES.filter(
              (s) => (state?.counts[s.id] ?? 0) > 0,
            )
              .map((s) => s.name)
              .join("·");
            const text = `AI 초대장 뽑아 쓰는 자판기 만들었어! ${inStock} 초대장 넣어뒀으니까 필요하면 뽑아가고, 남는 초대장 있으면 넣어줘 🎰${
              Date.now() <= BIRD_EVENT_END
                ? " 버드는 24일까지 친구 초대하면 양쪽 다 Npay 2,000포인트 준대!"
                : ""
            } https://invite-vending-public.vercel.app`;
            try {
              await navigator.clipboard.writeText(text);
              setPromoCopied(true);
              setTimeout(() => setPromoCopied(false), 2000);
            } catch {
              setPromoCopied(false);
            }
          }}
        >
          {promoCopied ? "복사됐어요! ✓" : "홍보 문구 복사하기"}
        </button>
      </section>

      {drawn && drawnView && (
        <section style={styles.drawnBox}>
          <h2 style={styles.sectionTitle}>
            오늘 뽑은 {serviceName(drawn.service)} 초대장
          </h2>
          {drawnView.kind === "code" ? (
            <>
              <p style={styles.serial}>{drawnView.value}</p>
              {drawn.service === "muse" && (
                <p style={styles.muted}>
                  먼저 가입한 뒤 <strong>48시간 안에</strong> 코드를 입력해
                  주세요.
                </p>
              )}
            </>
          ) : (
            <p style={styles.drawnLink}>{drawnView.value}</p>
          )}
          {renderCopyButton(styles.secondaryButton)}
          {renderJoinButton()}
          {renderCopyHint()}
          <button
            style={styles.secondaryButton}
            disabled={drawing !== null}
            onClick={handleRedraw}
          >
            {drawing !== null ? "다시 뽑는 중…" : "등록이 안 돼요, 다시 뽑기"}
          </button>
          <p style={{ ...styles.muted, marginTop: 8 }}>
            마감됐거나 등록이 안 될 때만 눌러 주세요. 신고가 쌓인 초대장은
            자판기에서 빠져요.
          </p>
        </section>
      )}

      <section style={styles.panel} id="register">
        <h2 style={styles.sectionTitle}>초대장 넣기</h2>
        <p style={styles.muted}>
          받은 초대 문구나 링크를 그대로 붙여넣으세요. 종류는 알아서 찾아드려요.
        </p>
        <textarea
          aria-label="초대 문구나 링크"
          style={{ ...styles.input, resize: "vertical" }}
          rows={3}
          placeholder="초대 문구, 링크, 코드 모두 괜찮아요"
          value={link}
          onChange={(e) => {
            setLink(e.target.value);
            setMuseConfirmed(false);
          }}
        />
        {invite?.kind === "ok" && (
          <p style={styles.classified}>
            {serviceName(invite.service)} 초대장이네요!
          </p>
        )}
        {invite?.kind === "maybe-muse" && (
          <div>
            <p style={styles.muted}>{inviteIssueMessage(invite)}</p>
            <button style={styles.chip} onClick={() => setMuseConfirmed(true)}>
              뮤즈 코드가 맞아요
            </button>
          </div>
        )}
        {invite && invite.kind !== "ok" && invite.kind !== "maybe-muse" && (
          <p style={styles.error}>{inviteIssueMessage(invite)}</p>
        )}
        <label style={styles.fieldLabel} htmlFor="my-serial">
          내 일련번호 <span style={styles.optional}>(선택)</span>
        </label>
        <input
          id="my-serial"
          style={styles.input}
          placeholder="처음이면 비워 두세요. 새로 만들어 드려요"
          value={mySerial}
          aria-invalid={serialInvalid}
          aria-describedby="my-serial-help"
          onChange={(e) => setMySerial(e.target.value.toUpperCase())}
        />
        <p
          id="my-serial-help"
          style={serialInvalid ? styles.error : styles.muted}
        >
          {serialInvalid
            ? "일련번호 형식이 달라요. ABCD-EFGH처럼 8자리로 입력하거나 비워 두세요."
            : "이 번호로 내 초대장이 뽑혔는지 확인할 수 있어요."}
        </p>
        <button
          style={{
            ...styles.primaryButton,
            opacity: canRegister ? 1 : 0.45,
          }}
          disabled={!canRegister}
          onClick={handleRegister}
        >
          {registering ? "등록 중…" : "등록하기"}
        </button>
        {registerError && <p style={styles.error}>{registerError}</p>}
        {registered && (
          <div style={styles.successBox}>
            <p>
              {serviceName(registered.service)} 초대장이 등록됐어요.
              {registered.isNewSerial
                ? " 일련번호가 새로 부여됐어요."
                : " 같은 일련번호로 등록됐어요."}
            </p>
            <p style={styles.serial}>{registered.serial}</p>
            <p style={styles.muted}>
              이 일련번호를 기억해 두면 사용현황을 확인할 수 있어요.
            </p>
            <button
              style={styles.secondaryButton}
              onClick={() => navigator.clipboard?.writeText(registered.serial)}
            >
              일련번호 복사
            </button>
            <button
              style={{ ...styles.primaryButton, width: "100%", marginTop: 8 }}
              onClick={async () => {
                const url = "https://invite-vending-public.vercel.app";
                const text = `AI 초대장 뽑아 쓰는 자판기에 ${serviceName(registered.service)} 초대장을 넣어뒀어요! 필요하면 뽑아가고, 남는 초대장 있으면 넣어줘 🎰`;
                if (navigator.share) {
                  try {
                    await navigator.share({ title: "AI비서 초대장 품앗이 자판기", text, url });
                    return;
                  } catch {}
                }
                try {
                  await navigator.clipboard?.writeText(`${text} ${url}`);
                  setShareCopied(true);
                  setTimeout(() => setShareCopied(false), 2000);
                } catch {}
              }}
            >
              {shareCopied ? "공유 문구가 복사됐어요!" : "친구에게 공유하기"}
            </button>
            <p style={styles.muted}>
              공유하면 내 초대장이 더 빨리 뽑혀요.
            </p>
          </div>
        )}
      </section>

      <section style={styles.panel}>
        <h2 style={styles.sectionTitle}>내 초대장 사용현황</h2>
        <p style={styles.muted}>일련번호를 입력하면 내가 등록한 초대장이 뽑혔는지 확인할 수 있어요.</p>
        <div style={styles.row}>
          <input
            style={{ ...styles.input, flex: 1 }}
            placeholder="예: ABCD-EFGH"
            value={statusSerial}
            onChange={(e) => setStatusSerial(e.target.value.toUpperCase())}
          />
          <button
            style={styles.primaryButtonInline}
            disabled={!statusSerial.trim() || checking}
            onClick={handleStatus}
          >
            {checking ? "조회 중…" : "조회"}
          </button>
        </div>
        {statusError && <p style={styles.error}>{statusError}</p>}
        {statusItems !== null &&
          (statusItems.length === 0 ? (
            <p style={styles.muted}>이 일련번호로 등록된 초대장이 없어요.</p>
          ) : (
            <div>
              <p style={styles.muted}>
                대기 중 {waiting}장 (남은 {waitingUses}회) · 소멸 {used}장
              </p>
              <ul style={styles.list}>
                {statusItems.map((item, i) => (
                  <li key={i} style={styles.listItem}>
                    <span>{serviceName(item.service)} 초대장</span>
                    <span>
                      {item.status === "drawn"
                        ? `다 뽑혔어요 (${item.draw_count}회 사용)`
                        : item.draw_count > 0
                          ? `${item.draw_count}회 뽑힘 · ${item.remaining_uses}회 남음`
                          : `대기 중 (${item.remaining_uses}회)`}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
      </section>

      <section style={styles.panel}>
        <h2 style={styles.sectionTitle}>최근 뽑힌 초대장</h2>
        {loading ? (
          <div aria-hidden="true">
            <div className="recent-skeleton-row" />
            <div className="recent-skeleton-row" />
            <div className="recent-skeleton-row" />
          </div>
        ) : state && state.recent.length > 0 ? (
          <ul style={styles.list}>
            {state.recent.map((r, i) => (
              <li key={i} style={styles.listItem}>
                <span>{serviceName(r.service)} 초대장</span>
                <span style={styles.muted}>{formatTime(r.drawn_at)}</span>
              </li>
            ))}
          </ul>
        ) : state ? (
          <p style={styles.muted}>아직 뽑힌 초대장이 없어요.</p>
        ) : null}
      </section>

      {showBirdPopup && !rolling && !showDrawn && (
        <div
          style={{ ...styles.overlay, alignItems: "center", zIndex: 65 }}
          onClick={() => setShowBirdPopup(false)}
        >
          <div
            className="prize-pop"
            style={{ ...styles.sheet, borderRadius: 20, margin: 16, textAlign: "center" }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="버드 크리스마스 이벤트"
          >
            <p style={{ fontSize: 40, margin: "4px 0" }} aria-hidden="true">🎄</p>
            <h2 style={{ margin: "0 0 8px", fontSize: 22 }}>
              버드 뽑고 네이버페이 2,000P 받자!
            </h2>
            <p style={{ margin: "0 0 6px", lineHeight: 1.55 }}>
              버드 초대 링크로 가입하고 프로필까지 저장하면
              <br />
              나도, 초대한 사람도 각각 네이버페이 2,000P 지급! 🎁
            </p>
            <p style={{ ...styles.muted, margin: "0 0 14px" }}>
              12월 24일까지 · 12월 25일 오전 일괄 지급 · 재원 소진 시 조기 종료
              <br />
              버드 주최 이벤트예요. 자판기는 초대 링크를 연결만 해요.
            </p>
            <button
              style={{ ...styles.primaryButton, width: "100%" }}
              onClick={() => {
                setShowBirdPopup(false);
                handleDraw("bird");
              }}
            >
              버드 초대장 뽑기
            </button>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                marginTop: 12,
              }}
            >
              <button
                style={{ background: "none", border: "none", color: "#9aa3b8", fontSize: 14, cursor: "pointer", padding: 4 }}
                onClick={() => {
                  try {
                    localStorage.setItem(BIRD_POPUP_KEY, todayKey());
                  } catch {}
                  setShowBirdPopup(false);
                }}
              >
                오늘 하루 보지 않기
              </button>
              <button
                style={{ background: "none", border: "none", color: "#9aa3b8", fontSize: 14, cursor: "pointer", padding: 4 }}
                onClick={() => setShowBirdPopup(false)}
              >
                다음에 받을게요
              </button>
            </div>
          </div>
        </div>
      )}

      {rolling && (
        <div style={{ ...styles.overlay, alignItems: "center", zIndex: 70 }} role="status">
          <div className="capsule-stage">
            <div
              className="capsule"
              style={{ "--capsule": DRAW_COLORS[rolling].bg } as React.CSSProperties}
              aria-hidden="true"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={SERVICES.find((s) => s.id === rolling)?.icon} alt="" />
            </div>
            <p className="capsule-text">{serviceName(rolling)} 초대장 뽑는 중…</p>
          </div>
        </div>
      )}

      {drawn && drawnView && showDrawn && !rolling && (
        <div style={{ ...styles.overlay, alignItems: "center", zIndex: 60 }} onClick={() => setShowDrawn(false)}>
          {celebrate && <Confetti />}
          <div
            className={celebrate ? "prize-pop" : undefined}
            style={{
              ...styles.sheet,
              borderRadius: 20,
              margin: 16,
              wordBreak: "break-all",
              borderTop: `4px solid ${DRAW_COLORS[drawn.service].bg}`,
              ...(celebrate && popDelta
                ? ({
                    "--pop-origin": `calc(50% + ${popDelta.x}px) calc(50% + ${popDelta.y}px)`,
                  } as React.CSSProperties)
                : {}),
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h2 style={styles.sectionTitle}>
              {celebrate ? "🎉 " : ""}
              {serviceName(drawn.service)} 초대장을 뽑았어요!
            </h2>
            {drawnView.kind === "code" ? (
              <>
                <p style={styles.muted}>
                  이 코드를 바로 사용해 주세요.
                  {drawn.service === "muse" &&
                    " 먼저 가입한 뒤 가입 후 48시간 안에 코드를 입력해야 해요."}{" "}
                  닫아도 오늘 안에는 다시 볼 수 있어요.
                </p>
                <p style={styles.serial}>{drawnView.value}</p>
              </>
            ) : (
              <>
                <p style={styles.muted}>
                  이 링크를 바로 사용해 주세요. 닫아도 오늘 안에는 다시 볼 수
                  있어요.
                </p>
                <p style={styles.drawnLink}>{drawnView.value}</p>
              </>
            )}
            {renderCopyButton(styles.primaryButton)}
            {renderJoinButton()}
            {renderCopyHint()}
            <button style={{ ...styles.secondaryButton, width: "100%" }} disabled={drawing !== null} onClick={handleRedraw}>{drawing !== null ? "다시 뽑는 중…" : "등록이 안 돼요, 다시 뽑기"}</button>
            <button style={{ ...styles.secondaryButton, width: "100%" }} onClick={() => setShowDrawn(false)}>닫기</button>
          </div>
        </div>
      )}

      {notice && (
        <div style={{ ...styles.overlay, alignItems: "center", zIndex: 60 }} onClick={() => setNotice(null)}>
          <div style={{ ...styles.sheet, borderRadius: 20, margin: 16 }} onClick={(e) => e.stopPropagation()}>
            <h2 style={styles.sectionTitle}>{notice.title}</h2>
            <p style={styles.muted}>{notice.body}</p>
            <button style={styles.primaryButton} onClick={() => setNotice(null)}>
              닫기
            </button>
          </div>
        </div>
      )}

      {infoService && (
        <div style={styles.overlay} onClick={() => setOpenInfo(null)}>
          <div style={{ ...styles.sheet, maxHeight: "92vh", overflowY: "auto" }} onClick={(e) => e.stopPropagation()}>
            <div style={{ ...styles.thumb, ...styles.infoThumb, background: infoService.id === "muse" ? "#ffffff" : infoService.gradient }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={infoService.icon} alt={`${infoService.name} 앱 아이콘`} style={{ ...styles.thumbIcon, position: "absolute", inset: 0 }} />
            </div>
            <h2 style={{ ...styles.cardName, marginTop: 14 }}>{infoService.name}</h2>
            <p style={styles.muted}>{infoService.description}</p>
            {infoService.benefits && (
              <div style={styles.benefitBox}>
                <h3 style={styles.benefitTitle}>초대 베네핏</h3>
                <ul style={styles.benefitList}>
                  {infoService.benefits.map((benefit) => (
                    <li key={benefit}>{benefit}</li>
                  ))}
                </ul>
                <p style={styles.benefitDate}>{BENEFITS_CHECKED_ON} 확인 기준</p>
              </div>
            )}
            <button style={styles.primaryButton} onClick={() => setOpenInfo(null)}>
              닫기
            </button>
          </div>
        </div>
      )}
    </main>
  );
}

/** 글자 대비 4.5:1 이상을 유지하는 버튼 색. edge는 버튼 아래쪽 두께 색입니다. */
const DRAW_COLORS: Record<ServiceId, { bg: string; fg: string; edge: string }> = {
  muse: { bg: "#1d4ed8", fg: "#ffffff", edge: "#172f7a" },
  bird: { bg: "#0f766e", fg: "#ffffff", edge: "#0a4a45" },
  keyring: { bg: "#be185d", fg: "#ffffff", edge: "#7a0f3c" },
  pickle: { bg: "#15803d", fg: "#ffffff", edge: "#0d5227" },
  vooy: { bg: "#facc15", fg: "#422006", edge: "#b08a00" },
};

const styles: Record<string, React.CSSProperties> = {
  main: { maxWidth: 820, margin: "0 auto", padding: "14px 12px 56px" },
  header: { textAlign: "center", marginBottom: 12 },
  title: { fontSize: 26, fontWeight: 800, letterSpacing: -0.5 },
  subtitle: { marginTop: 4, color: "#b9c0d4", lineHeight: 1.5, fontSize: 15 },
  counter: { color: "#ffd166", whiteSpace: "nowrap" },
  demoNotice: { marginTop: 6, color: "#ffb347", fontSize: 13 },
  vending: {
    background: "linear-gradient(180deg,#1b2a52,#131f3d)",
    border: "2px solid #2c3f73",
    borderRadius: 24,
    padding: "16px 14px 18px",
    marginBottom: 20,
    boxShadow: "0 16px 40px rgba(0,0,0,0.35)",
  },
  bulbs: {
    display: "flex",
    justifyContent: "space-between",
    padding: "2px 6px 14px",
  },
  bulb: { width: 10, height: 10, borderRadius: "50%", display: "block" },
  nameRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    margin: "8px 0",
    flexWrap: "wrap",
  },
  badge: {
    padding: "2px 10px",
    borderRadius: 999,
    background: "#ffd166",
    color: "#1a1400",
    fontSize: 13,
    fontWeight: 800,
    whiteSpace: "nowrap",
  },
  insertCard: {
    border: "2px dashed #4a5f9e",
    borderRadius: 16,
    padding: 12,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    color: "#cdd8ff",
    textDecoration: "none",
  },
  insertPlus: { fontSize: 44, fontWeight: 300, lineHeight: 1 },
  insertText: { fontSize: 18, fontWeight: 800 },
  insertSub: { fontSize: 13, color: "#93a5d8" },
  card: {
    background: "#f7f8fc",
    color: "#141a2e",
    border: "1px solid #dfe4f2",
    borderRadius: 16,
    padding: 12,
    textAlign: "center",
  },
  thumb: {
    position: "relative",
    borderRadius: 12,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  eventSticker: {
    position: "absolute",
    top: 8,
    left: 8,
    transform: "rotate(-6deg)",
    background: "#ff5c8a",
    color: "#fff",
    fontSize: 11,
    fontWeight: 900,
    letterSpacing: 0.3,
    padding: "3px 8px",
    borderRadius: 999,
    border: "2px solid #fff",
    boxShadow: "0 2px 6px rgba(0,0,0,0.25)",
    whiteSpace: "nowrap",
    zIndex: 2,
  },
  thumbIcon: {
    width: "100%",
    height: "100%",
    objectFit: "cover",
    borderRadius: 12,
    display: "block",
  },
  /** 설명 팝업용 큰 썸네일. 낮은 화면에서는 글과 버튼이 보이도록 높이를 제한합니다. */
  infoThumb: { width: "100%", aspectRatio: "4 / 3", maxHeight: "42vh" },
  benefitBox: {
    margin: "4px 0 10px",
    padding: 14,
    borderRadius: 12,
    background: "#10131c",
    border: "1px solid #333d5c",
  },
  benefitTitle: { color: "#ffd166", fontSize: 15, fontWeight: 800, marginBottom: 6 },
  benefitList: { paddingLeft: 18, fontSize: 15, lineHeight: 1.6 },
  benefitDate: { marginTop: 8, color: "#93a5d8", fontSize: 13 },
  thumbInitial: {
    fontSize: 40,
    fontWeight: 900,
    color: "rgba(255,255,255,0.92)",
    textShadow: "0 2px 10px rgba(0,0,0,0.25)",
  },
  infoButton: {
    position: "absolute",
    top: 6,
    right: 6,
    width: 24,
    height: 24,
    borderRadius: "50%",
    border: "none",
    background: "rgba(0,0,0,0.35)",
    color: "#fff",
    fontWeight: 800,
  },
  cardName: { fontSize: 19, fontWeight: 800 },
  optional: { color: "#93a5d8", fontWeight: 400, fontSize: 14 },
  panel: {
    background: "#171c2b",
    border: "1px solid #262e45",
    borderRadius: 16,
    padding: 18,
    marginBottom: 16,
  },
  sectionTitle: { fontSize: 20, fontWeight: 800, marginBottom: 8 },
  muted: { color: "#b9c0d4", lineHeight: 1.6, fontSize: 15, marginBottom: 8 },
  promoText: {
    background: "#0e1220",
    border: "1px dashed #4a5f9e",
    borderRadius: 12,
    padding: 14,
    lineHeight: 1.7,
    fontSize: 15,
    color: "#eef1f8",
    marginBottom: 10,
    wordBreak: "break-all",
  },
  fieldLabel: { display: "block", fontWeight: 700, fontSize: 15, marginTop: 8 },
  input: {
    width: "100%",
    padding: "12px 14px",
    borderRadius: 10,
    border: "1px solid #333d5c",
    background: "#10131c",
    color: "#f2f4fa",
    fontSize: 16,
    margin: "8px 0",
  },
  classified: { color: "#7ee2a8", fontWeight: 700, marginBottom: 8 },
  chip: {
    padding: "8px 14px",
    borderRadius: 999,
    border: "1px solid #333d5c",
    background: "#10131c",
    color: "#f2f4fa",
    fontWeight: 700,
  },
  primaryButton: {
    width: "100%",
    padding: "13px 0",
    borderRadius: 10,
    border: "none",
    background: "#ffd166",
    color: "#1a1400",
    fontSize: 16,
    fontWeight: 800,
    marginTop: 6,
  },
  primaryButtonInline: {
    padding: "0 20px",
    borderRadius: 10,
    border: "none",
    background: "#ffd166",
    color: "#1a1400",
    fontSize: 16,
    fontWeight: 800,
  },
  secondaryButton: {
    padding: "9px 16px",
    borderRadius: 10,
    border: "1px solid #333d5c",
    background: "transparent",
    color: "#f2f4fa",
    fontWeight: 700,
    marginTop: 8,
  },
  joinButton: {
    width: "100%",
    padding: "13px 0",
    borderRadius: 10,
    border: "none",
    fontSize: 16,
    fontWeight: 800,
    marginTop: 6,
  },
  joinButtonActive: {
    background: "#3b82f6",
    color: "#ffffff",
    cursor: "pointer",
  },
  joinButtonDisabled: {
    background: "#262e45",
    color: "#8b95b5",
    cursor: "not-allowed",
  },
  row: { display: "flex", gap: 8, alignItems: "stretch" },
  error: { color: "#ff8a8a", margin: "10px 0", lineHeight: 1.5 },
  successBox: {
    marginTop: 14,
    padding: 14,
    borderRadius: 12,
    background: "#12251a",
    border: "1px solid #1f4d33",
    lineHeight: 1.6,
  },
  serial: { fontSize: 28, fontWeight: 900, letterSpacing: 2, margin: "6px 0" },
  drawnBox: {
    background: "#12251a",
    border: "1px solid #1f4d33",
    borderRadius: 16,
    padding: 18,
    marginBottom: 16,
    wordBreak: "break-all",
  },
  drawnLink: { fontSize: 17, fontWeight: 700, lineHeight: 1.6, margin: "8px 0" },
  list: { listStyle: "none" },
  listItem: {
    display: "flex",
    justifyContent: "space-between",
    gap: 12,
    padding: "9px 0",
    borderBottom: "1px solid #232a40",
    fontSize: 15,
  },
  overlay: {
    position: "fixed",
    inset: 0,
    background: "rgba(0,0,0,0.6)",
    display: "flex",
    alignItems: "flex-end",
    justifyContent: "center",
    zIndex: 50,
  },
  sheet: {
    background: "#171c2b",
    borderRadius: "20px 20px 0 0",
    padding: 20,
    width: "100%",
    maxWidth: 480,
  },
};
