export type ServiceId = "muse" | "bird" | "keyring" | "pickle" | "vooy";

export interface ServiceInfo {
  id: ServiceId;
  name: string;
  initial: string;
  description: string;
  // 각 앱을 연상시키는 색상 플레이스홀더 (실제 로고 아님)
  gradient: string;
  // public/icons 아래 앱 아이콘 이미지 경로
  icon: string;
}

export const SERVICES: ServiceInfo[] = [
  {
    id: "muse",
    name: "뮤즈",
    initial: "M",
    description:
      "메타의 개인 AI 에이전트. 메일·일정·쇼핑·예약을 대신 처리해요.",
    gradient: "linear-gradient(135deg,#7c5cff,#00c2ff)",
    icon: "/icons/muse.webp",
  },
  {
    id: "bird",
    name: "버드",
    initial: "B",
    description:
      "네이버 AI 에이전트. 네이버 쇼핑·예약·지도·캘린더를 연결해요.",
    gradient: "linear-gradient(135deg,#03c75a,#7ee2a8)",
    icon: "/icons/bird.png",
  },
  {
    id: "keyring",
    name: "키링",
    initial: "K",
    description:
      "올웨이즈 레브잇의 쇼핑 특화 AI. 가격 추적해 구매 적기와 할인·적립을 챙겨줘요.",
    gradient: "linear-gradient(135deg,#ff7a45,#ffb347)",
    icon: "/icons/keyring.jpg",
  },
  {
    id: "pickle",
    name: "피클",
    initial: "P",
    description:
      "전화 대행이 강점인 AI 비서. 식당 예약 확인 전화를 대신 걸어줘요.",
    gradient: "linear-gradient(135deg,#00b341,#a6e22e)",
    icon: "/icons/pickle.jpg",
  },
  {
    id: "vooy",
    name: "부이",
    initial: "V",
    description:
      "메신저형 AI 에이전트. 대화방에서 함께 소통하며 정보 탐색과 업무를 도와줘요.",
    gradient: "linear-gradient(135deg,#ff5c8a,#ffa3c2)",
    icon: "/icons/vooy.jpg",
  },
];

/** 뮤즈 공통 가입 주소. 개인 링크가 아니라 가입 후 코드를 따로 입력합니다. */
export const MUSE_JOIN_URL = "https://muse.ai/join";

/**
 * 서비스별 초대장 1장의 기본 사용 횟수.
 * 등록할 때 자동으로 설정되며, 뽑힐 때마다 1씩 차감되고 0이 되면 소멸합니다.
 * 실제 정책이 바뀌면 여기 숫자만 고치면 됩니다.
 */
export const DEFAULT_USES: Record<ServiceId, number> = {
  muse: 20, // 뮤즈 코드
  bird: 1,
  keyring: 1, // 확인 가능한 기본값 없음
  pickle: 5,
  vooy: 1, // 확인 가능한 기본값 없음
};

export function serviceName(id: string): string {
  return SERVICES.find((s) => s.id === id)?.name ?? id;
}

export function normalizeSerial(raw: string): string {
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (cleaned.length === 8) return `${cleaned.slice(0, 4)}-${cleaned.slice(4)}`;
  return raw.trim().toUpperCase();
}

export function isValidSerial(raw: string): boolean {
  return /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(normalizeSerial(raw));
}

/** 뽑기 남용 방지 제한값. 바꾸려면 여기만 고치면 됩니다. */
export const DRAW_LIMITS = {
  /** 같은 브라우저에서 슬롯당 하루 뽑기 횟수 */
  perSlotPerDayBrowser: 1,
  /** '등록이 안 돼요, 다시 뽑기' 하루 허용 횟수 (브라우저·IP 공통) */
  redrawPerDay: 3,
  /** 서버: 같은 IP 10분당 뽑기 횟수 */
  perIpPer10Min: 5,
  /** 서버: 같은 IP 하루 뽑기 횟수 */
  perIpPerDay: 20,
} as const;

/** 서로 다른 IP에서 이 수만큼 '등록 안 됨' 신고가 쌓이면 초대장을 폐기합니다. */
export const REPORTS_TO_DISCARD = 3;

export interface AttemptWindow {
  ms: number;
  max: number;
}

/** 서버: 같은 IP의 등록 횟수 제한 (실제로 등록된 것만 셉니다) */
export const REGISTER_LIMITS: readonly AttemptWindow[] = [
  { ms: 10 * 60 * 1000, max: 10 },
  { ms: 24 * 60 * 60 * 1000, max: 30 },
];

/** 서버: 같은 IP의 관리자 비밀번호 실패 허용 횟수 */
export const ADMIN_LOGIN_LIMITS: readonly AttemptWindow[] = [
  { ms: 15 * 60 * 1000, max: 5 },
];

/** 관리자가 입력할 수 있는 남은 횟수 최댓값 */
export const MAX_ADMIN_USES = 1000;
