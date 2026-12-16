"use client";

import { useMemo, useState } from "react";
import { SERVICES, type ServiceId } from "@/lib/services";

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
  return d.toLocaleString("ko-KR", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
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
            <div style={styles.tableWrap}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    <th style={styles.th}>서비스</th>
                    <th style={styles.th}>링크/코드 (일부 가림)</th>
                    <th style={styles.th}>상태</th>
                    <th style={styles.th}>남은 횟수</th>
                    <th style={styles.th}>등록 일련번호</th>
                    <th style={styles.th}>등록 시각</th>
                    <th style={styles.th}>관리</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((item) => {
                    const editValue =
                      edits[item.id] ?? String(item.remaining_uses);
                    return (
                      <tr key={item.id}>
                        <td style={styles.td}>{serviceName(item.service)}</td>
                        <td style={{ ...styles.td, ...styles.mono }}>
                          {item.masked_link}
                        </td>
                        <td style={styles.td}>
                          {item.status === "available" ? "대기 중" : "소멸"}
                          <div style={styles.subText}>
                            뽑힌 {item.draw_count}회 / 총 {item.total_uses}회
                          </div>
                        </td>
                        <td style={styles.td}>
                          <div style={styles.usesRow}>
                            <button
                              type="button"
                              disabled={busy || item.remaining_uses <= 0}
                              onClick={() =>
                                void callAdmin({
                                  action: "setUses",
                                  id: item.id,
                                  remainingUses: item.remaining_uses - 1,
                                })
                              }
                              style={styles.smallButton}
                              aria-label="남은 횟수 1 줄이기"
                            >
                              −
                            </button>
                            <input
                              type="number"
                              min={0}
                              value={editValue}
                              onChange={(e) =>
                                setEdits((prev) => ({
                                  ...prev,
                                  [item.id]: e.target.value,
                                }))
                              }
                              style={styles.usesInput}
                              aria-label="남은 횟수"
                            />
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void callAdmin({
                                  action: "setUses",
                                  id: item.id,
                                  remainingUses: item.remaining_uses + 1,
                                })
                              }
                              style={styles.smallButton}
                              aria-label="남은 횟수 1 늘리기"
                            >
                              +
                            </button>
                            <button
                              type="button"
                              disabled={
                                busy ||
                                editValue === String(item.remaining_uses)
                              }
                              onClick={() =>
                                void callAdmin({
                                  action: "setUses",
                                  id: item.id,
                                  remainingUses: Number(editValue),
                                })
                              }
                              style={styles.smallButton}
                            >
                              적용
                            </button>
                          </div>
                        </td>
                        <td style={{ ...styles.td, ...styles.mono }}>
                          {item.owner_serial}
                        </td>
                        <td style={styles.td}>
                          {formatTime(item.created_at)}
                          {item.last_drawn_at && (
                            <div style={styles.subText}>
                              마지막 뽑힘 {formatTime(item.last_drawn_at)}
                            </div>
                          )}
                        </td>
                        <td style={styles.td}>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              if (
                                window.confirm(
                                  `${serviceName(item.service)} 초대장(${item.masked_link})을 삭제할까요? 되돌릴 수 없어요.`,
                                )
                              ) {
                                void callAdmin({
                                  action: "delete",
                                  id: item.id,
                                });
                              }
                            }}
                            style={styles.deleteButton}
                          >
                            삭제
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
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
    padding: "32px 16px 64px",
  },
  title: { fontSize: 26, fontWeight: 800, marginBottom: 20 },
  muted: { color: "#b9c0d4", lineHeight: 1.6, fontSize: 15, marginTop: 16 },
  error: { color: "#ff8a8a", lineHeight: 1.6, fontSize: 15, marginTop: 12 },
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
    gap: 12,
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 16,
  },
  summaryRow: { display: "flex", flexWrap: "wrap", gap: 8 },
  summaryChip: {
    background: "#171c2b",
    border: "1px solid #232a40",
    borderRadius: 999,
    padding: "6px 12px",
    fontSize: 14,
  },
  toolbarButtons: { display: "flex", gap: 8, alignItems: "center" },
  select: {
    background: "#171c2b",
    border: "1px solid #2b3350",
    borderRadius: 10,
    color: "#f2f4fa",
    padding: "9px 10px",
    fontSize: 15,
  },
  button: {
    background: "#232a40",
    border: "1px solid #2b3350",
    borderRadius: 10,
    color: "#f2f4fa",
    padding: "9px 14px",
    fontSize: 15,
    fontWeight: 600,
  },
  tableWrap: { overflowX: "auto" },
  table: {
    width: "100%",
    borderCollapse: "collapse",
    background: "#171c2b",
    border: "1px solid #232a40",
    borderRadius: 16,
    overflow: "hidden",
    fontSize: 15,
  },
  th: {
    textAlign: "left",
    padding: "12px 14px",
    borderBottom: "1px solid #232a40",
    color: "#b9c0d4",
    fontWeight: 700,
    whiteSpace: "nowrap",
  },
  td: {
    padding: "12px 14px",
    borderBottom: "1px solid #1e2438",
    verticalAlign: "middle",
  },
  mono: { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 14 },
  subText: { color: "#8b93ad", fontSize: 13, marginTop: 4 },
  usesRow: { display: "flex", gap: 6, alignItems: "center" },
  usesInput: {
    width: 64,
    background: "#10131c",
    border: "1px solid #2b3350",
    borderRadius: 8,
    color: "#f2f4fa",
    padding: "7px 8px",
    fontSize: 15,
    textAlign: "center",
  },
  smallButton: {
    background: "#232a40",
    border: "1px solid #2b3350",
    borderRadius: 8,
    color: "#f2f4fa",
    padding: "7px 10px",
    fontSize: 14,
    fontWeight: 600,
  },
  deleteButton: {
    background: "transparent",
    border: "1px solid #7a2e35",
    borderRadius: 8,
    color: "#ff8a8a",
    padding: "7px 12px",
    fontSize: 14,
    fontWeight: 600,
  },
};
