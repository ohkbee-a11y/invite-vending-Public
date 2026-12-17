"use client";

import { useMemo, useState } from "react";
import { MAX_ADMIN_USES, SERVICES, type ServiceId } from "@/lib/services";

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
}

function serviceName(id: ServiceId): string {
  return SERVICES.find((s) => s.id === id)?.name ?? id;
}

function formatTime(iso: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const parts = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const get = (type: string) =>
    parts.find((p) => p.type === type)?.value ?? "";
  return `${get("month")}/${get("day")} ${get("hour")}:${get("minute")}`;
}

export default function AdminPage() {
  const [password, setPassword] = useState("");
  const [items, setItems] = useState<AdminItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<ServiceId | "all">("all");
  const [edits, setEdits] = useState<Record<string, string>>({});

  async function callAdmin(payload: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password, ...payload }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "요청에 실패했어요.");
        if (res.status === 401) setItems(null);
        return false;
      }
      setItems(data.items ?? []);
      setEdits({});
      return true;
    } catch {
      setError("서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  function applyUses(item: AdminItem, remainingUses: number) {
    if (
      remainingUses === 0 &&
      !window.confirm(
        `${serviceName(item.service)} 초대장(${item.masked_link})의 남은 횟수를 0으로 바꿀까요? 더 이상 뽑히지 않아요.`,
      )
    )
      return;
    void callAdmin({ action: "setUses", id: item.id, remainingUses });
  }

  const summary = useMemo(() => {
    const counts = new Map<ServiceId, { rows: number; remaining: number }>();
    for (const s of SERVICES) counts.set(s.id, { rows: 0, remaining: 0 });
    for (const item of items ?? []) {
      const c = counts.get(item.service);
      if (!c) continue;
      c.rows += 1;
      if (item.status === "available") c.remaining += item.remaining_uses;
    }
    return counts;
  }, [items]);

  const visible = (items ?? []).filter(
    (item) => filter === "all" || item.service === filter,
  );

  return (
    <main style={styles.page}>
      <h1 style={styles.title}>초대장 자판기 관리자</h1>

      {items === null ? (
        <form
          style={styles.loginCard}
          onSubmit={(e) => {
            e.preventDefault();
            void callAdmin({ action: "list" });
          }}
        >
          <p style={styles.muted}>
            관리자 비밀번호를 입력하면 실제 재고 목록을 볼 수 있어요.
          </p>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="관리자 비밀번호"
            autoComplete="current-password"
            style={styles.input}
          />
          <button type="submit" disabled={busy || !password} style={styles.primaryButton}>
            {busy ? "확인 중…" : "로그인"}
          </button>
          {error && <p style={styles.error}>{error}</p>}
        </form>
      ) : (
        <>
          <div style={styles.toolbar}>
            <div style={styles.summaryRow}>
              {SERVICES.map((s) => {
                const c = summary.get(s.id);
                return (
                  <span key={s.id} style={styles.summaryChip}>
                    {s.name} 남은 {c?.remaining ?? 0}회 · {c?.rows ?? 0}건
                  </span>
                );
              })}
            </div>
            <div style={styles.toolbarButtons}>
              <select
                value={filter}
                onChange={(e) => setFilter(e.target.value as ServiceId | "all")}
                style={styles.select}
                aria-label="서비스 필터"
              >
                <option value="all">전체</option>
                {SERVICES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busy}
                onClick={() => void callAdmin({ action: "list" })}
                style={styles.button}
              >
                새로고침
              </button>
              <button
                type="button"
                onClick={() => {
                  setItems(null);
                  setPassword("");
                  setError(null);
                }}
                style={styles.button}
              >
                로그아웃
              </button>
            </div>
          </div>

          {error && <p style={styles.error}>{error}</p>}

          {visible.length === 0 ? (
            <p style={styles.muted}>등록된 초대장이 없어요.</p>
          ) : (
            <div style={styles.cardList}>
              {visible.map((item) => {
                const editValue = edits[item.id] ?? String(item.remaining_uses);
                const editValid =
                  /^\d+$/.test(editValue) && Number(editValue) <= MAX_ADMIN_USES;
                return (
                  <article key={item.id} style={styles.card}>
                    <div style={styles.cardHead}>
                      <strong style={styles.serviceName}>{serviceName(item.service)}</strong>
                      <span style={item.status === "available" ? styles.statusOn : styles.statusOff}>
                        {item.status === "available" ? "대기 중" : "소멸"}
                      </span>
                      <span style={styles.subText}>
                        뽑힌 {item.draw_count}/{item.total_uses}회
                      </span>
                    </div>
                    <div style={{ ...styles.mono, ...styles.linkText }}>{item.masked_link}</div>
                    <div style={styles.metaRow}>
                      <span style={styles.mono}>{item.owner_serial}</span>
                      <span>등록 {formatTime(item.created_at)}</span>
                      {item.last_drawn_at && <span>뽑힘 {formatTime(item.last_drawn_at)}</span>}
                    </div>
                    <div style={styles.cardActions}>
                      <span style={styles.usesLabel}>남은 횟수</span>
                      <div style={styles.usesRow}>
                        <button type="button" disabled={busy || item.remaining_uses <= 0} onClick={() => applyUses(item, item.remaining_uses - 1)} style={styles.smallButton} aria-label="남은 횟수 1 줄이기">−</button>
                        <input type="number" min={0} max={MAX_ADMIN_USES} step={1} value={editValue} onChange={(e) => setEdits((prev) => ({ ...prev, [item.id]: e.target.value }))} style={styles.usesInput} aria-label="남은 횟수" />
                        <button type="button" disabled={busy} onClick={() => applyUses(item, item.remaining_uses + 1)} style={styles.smallButton} aria-label="남은 횟수 1 늘리기">+</button>
                        <button type="button" disabled={busy || !editValid || Number(editValue) === item.remaining_uses} onClick={() => applyUses(item, Number(editValue))} style={styles.smallButton}>적용</button>
                      </div>
                      <button type="button" disabled={busy} onClick={() => { if (window.confirm(`${serviceName(item.service)} 초대장(${item.masked_link})을 삭제할까요? 되돌릴 수 없어요.`)) { void callAdmin({ action: "delete", id: item.id }); } }} style={styles.deleteButton}>삭제</button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
          <p style={styles.muted}>
            남은 횟수를 0으로 만들면 소멸 처리되고, 1 이상으로 만들면 다시
            뽑을 수 있는 상태가 돼요.
          </p>
        </>
      )}
    </main>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: {
    maxWidth: 1100,
    margin: "0 auto",
    padding: "20px 12px 40px",
  },
  title: { fontSize: 22, fontWeight: 800, margin: "0 0 12px", lineHeight: 1.25 },
  muted: { color: "#b9c0d4", lineHeight: 1.45, fontSize: 14, marginTop: 10 },
  error: { color: "#ff8a8a", lineHeight: 1.45, fontSize: 14, marginTop: 8 },
  loginCard: {
    maxWidth: 380,
    display: "flex",
    flexDirection: "column",
    gap: 12,
    background: "#171c2b",
    border: "1px solid #232a40",
    borderRadius: 16,
    padding: 20,
  },
  input: {
    background: "#10131c",
    border: "1px solid #2b3350",
    borderRadius: 10,
    color: "#f2f4fa",
    padding: "12px 14px",
    fontSize: 16,
  },
  primaryButton: {
    background: "#4c7dff",
    border: "none",
    borderRadius: 10,
    color: "#fff",
    padding: "12px 16px",
    fontSize: 16,
    fontWeight: 700,
  },
  toolbar: {
    display: "flex",
    flexWrap: "wrap",
    gap: 8,
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 10,
  },
  summaryRow: { display: "flex", flexWrap: "wrap", gap: 6 },
  summaryChip: {
    background: "#171c2b",
    border: "1px solid #232a40",
    borderRadius: 999,
    padding: "4px 9px",
    fontSize: 13,
    lineHeight: 1.35,
  },
  toolbarButtons: { display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" },
  select: {
    background: "#171c2b",
    border: "1px solid #2b3350",
    borderRadius: 10,
    color: "#f2f4fa",
    padding: "7px 8px",
    fontSize: 14,
  },
  button: {
    background: "#232a40",
    border: "1px solid #2b3350",
    borderRadius: 10,
    color: "#f2f4fa",
    padding: "7px 11px",
    fontSize: 14,
    fontWeight: 600,
  },
  cardList: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 340px), 1fr))",
    gap: 8,
  },
  card: {
    background: "#171c2b",
    border: "1px solid #232a40",
    borderRadius: 12,
    padding: "10px 12px",
    lineHeight: 1.4,
    minWidth: 0,
  },
  cardHead: {
    display: "flex",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6,
    marginBottom: 4,
  },
  serviceName: { fontSize: 16 },
  statusOn: {
    background: "#173526",
    color: "#7ee2a8",
    borderRadius: 999,
    padding: "1px 8px",
    fontSize: 12,
    fontWeight: 700,
  },
  statusOff: {
    background: "#3a2226",
    color: "#ff8a8a",
    borderRadius: 999,
    padding: "1px 8px",
    fontSize: 12,
    fontWeight: 700,
  },
  linkText: {
    color: "#d7ddef",
    overflowWrap: "anywhere",
    wordBreak: "break-all",
    marginBottom: 4,
  },
  metaRow: {
    display: "flex",
    flexWrap: "wrap",
    gap: "2px 10px",
    color: "#8b93ad",
    fontSize: 13,
    marginBottom: 8,
  },
  cardActions: {
    display: "flex",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
  },
  usesLabel: { color: "#b9c0d4", fontSize: 13, fontWeight: 600 },
  mono: { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 14 },
  subText: { color: "#8b93ad", fontSize: 13 },
  usesRow: { display: "flex", gap: 5, alignItems: "center", flexWrap: "wrap" },
  usesInput: {
    width: 56,
    background: "#10131c",
    border: "1px solid #2b3350",
    borderRadius: 8,
    color: "#f2f4fa",
    padding: "6px 6px",
    fontSize: 14,
    textAlign: "center",
  },
  smallButton: {
    background: "#232a40",
    border: "1px solid #2b3350",
    borderRadius: 8,
    color: "#f2f4fa",
    padding: "6px 9px",
    fontSize: 14,
    fontWeight: 600,
  },
  deleteButton: {
    background: "transparent",
    border: "1px solid #7a2e35",
    borderRadius: 8,
    color: "#ff8a8a",
    padding: "6px 10px",
    fontSize: 14,
    marginLeft: "auto",
    fontWeight: 600,
  },
};
