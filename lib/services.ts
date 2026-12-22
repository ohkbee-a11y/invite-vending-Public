export type ServiceId = "muse" | "bird" | "keyring" | "pickle" | "vooy";

export interface ServiceInfo {
  id: ServiceId;
  name: string;
  initial: string;
  description: string;
  /** 초대 베네핏 안내. 없으면 설명 팝업에 표시하지 않습니다. */
  benefits?: string[];
  // 각 앱을 연상시키는 색상 플레이스홀더 (실제 로고 아님)
  gradient: string;
  // public/icons 아래 앱 아이콘 이미지 경로
  icon: string;
}

/** 초대 베네핏을 마지막으로 확인한 날짜. 베네핏 내용을 고치면 함께 바꿔 주세요. */
export const BENEFITS_CHECKED_ON = "2026-12-21";

export const SERVICES: ServiceInfo[] = [
  {
    id: "muse",
    name: "뮤즈",
    initial: "M",
    description:
      "메타의 개인 AI 에이전트. 메일·일정·쇼핑·예약을 대신 처리해요.",
    benefits: [
      "가입 후 48시간 이내에 설정에서 코드를 직접 입력하면 양쪽 모두 Muse 토큰 10억 개를 받아요.",
      "토큰은 주간 한도와 별도로 적립돼요.",
      "링크만 열면 적용되지 않아요.",
    ],
    gradient: "linear-gradient(135deg,#7c5cff,#00c2ff)",
    icon: "/icons/muse.webp",
  },
  {
    id: "bird",
    name: "버드",
    initial: "B",
    description:
      "네이버 AI 에이전트. 네이버 쇼핑·예약·지도·캘린더를 연결해요.",
    benefits: [
      "초대 링크 하나로 최대 10명까지 초대할 수 있어요. 12월 24일까지 친구가 가입하고 프로필을 저장하면 양쪽 모두 Npay 2,000포인트를 받아요(25일 일괄 지급, 재원 소진 시 조기 종료). 초대한 사람은 사용량 초기화 쿠폰도 받아요.",
      "대기 없이 즉시 시작할 수 있어요.",
    ],
    gradient: "linear-gradient(135deg,#03c75a,#7ee2a8)",
    icon: "/icons/bird.png",
  },
  {
    id: "keyring",
    name: "키링",
    initial: "K",
    description:
      "올웨이즈 레브잇의 쇼핑 특화 AI. 가격 추적해 구매 적기와 할인·적립을 챙겨줘요.",
    benefits: [
      "초대 링크로 가입하면 양쪽 모두 젤리(사용량 초기화) 혜택을 받아요.",
      "프로모션 시기에 따라 신규 가입자는 5,000원 상품권(배민·올리브영 등)도 받을 수 있어요. 내용은 수시로 바뀌어요.",
    ],
    gradient: "linear-gradient(135deg,#ff7a45,#ffb347)",
    icon: "/icons/keyring.jpg",
  },
  {
    id: "pickle",
    name: "피클",
    initial: "P",
    description:
      "전화 대행이 강점인 AI 비서. 식당 예약 확인 전화를 대신 걸어줘요.",
    benefits: ["초대한 사람과 가입자 모두 전체 초기화 티켓을 받아요."],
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
  muse: 30, // 뮤즈 코드 하나로 30명 초대 (2026-12-23 확인)
  bird: 10, // 링크 하나로 최대 10명 초대 (2026-12-21 확인)
  keyring: 3, // 링크 하나로 3명 초대 (2026-12-22 확인)
  pickle: 5,
  vooy: 3, // 링크 하나로 3명 초대 (2026-12-22 확인)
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
export const REPORTS_TO_DISCARD = 2;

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

/** 관리자 화면에서 바꾸는 운영 설정 (DB의 app_settings 테이블에 저장) */
export interface AdminSettings {
  /** 등록 후 이 일수가 지나면 만료 후보로 표시 (자동 삭제는 하지 않음) */
  expiryDays: number;
  /** 서비스별 최소 유지 재고(남은 뽑기 횟수 합계). 0이면 경고를 끕니다. */
  minStock: Record<ServiceId, number>;
}

/** 관리자가 설정을 저장하기 전에 쓰는 기본값 */
export const DEFAULT_ADMIN_SETTINGS: AdminSettings = {
  expiryDays: 7,
  minStock: { muse: 1, bird: 1, keyring: 1, pickle: 1, vooy: 1 },
};
export const MAX_EXPIRY_DAYS = 365;
export const MAX_MIN_STOCK = 10000;
/** 한 번에 일괄 삭제할 수 있는 최대 건수 */
export const MAX_BULK_DELETE = 1000;
