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

/** 뮤즈 6자리 초대 코드인지 확인합니다. */
export function isMuseInviteCode(raw: string): boolean {
  return /^[A-Za-z0-9]{6}$/.test(raw.trim());
}

export interface ExtractedInvite {
  /** 자동 분류 결과. 못 알아보면 null(종류를 직접 골라야 함). */
  service: ServiceId | null;
  /** 실제로 저장할 값. 뮤즈는 6자리 코드, 나머지는 추출한 링크/코드. */
  link: string;
}

/** 문장 끝 구두점이 URL에 붙어 들어온 경우 떼어 냅니다. */
function trimUrlCandidate(candidate: string): string {
  return candidate.replace(/[.,!?;:]+$/u, "").replace(/\u3002$/u, "");
}

/** 텍스트 안에서 URL 후보를 등장 순서대로 찾습니다. 스킴 없는 알려진 도메인도 포함합니다. */
function findUrlCandidates(text: string): string[] {
  const found: { index: number; url: string }[] = [];
  const patterns = [
    /(?:https?:\/\/|www\.)[^\s<>"'`()\[\]{}]+/gi,
    /\b(?:[a-z0-9-]+\.)*(?:muse\.ai|bird\.naver\.com|keyringapp\.ai|shopport\.ai|pickle\.com|vooy\.com)(?:\/[^\s<>"'`()\[\]{}]*)?/gi,
  ];
  for (const pattern of patterns) {
    for (const m of text.matchAll(pattern)) {
      found.push({ index: m.index ?? 0, url: trimUrlCandidate(m[0]) });
    }
  }
  found.sort((a, b) => a.index - b.index);
  const seen = new Set<string>();
  return found
    .map((f) => f.url)
    .filter((u) => {
      const key = u.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function hostService(hostname: string): ServiceId | null {
  const host = hostname.replace(/^www\./, "").toLowerCase();
  if (host === "muse.ai" || host.endsWith(".muse.ai")) return "muse";
  if (host === "bird.naver.com" || host.endsWith(".bird.naver.com")) return "bird";
  if (
    host === "keyringapp.ai" ||
    host.endsWith(".keyringapp.ai") ||
    host === "shopport.ai" ||
    host.endsWith(".shopport.ai")
  )
    return "keyring";
  if (host === "pickle.com" || host.endsWith(".pickle.com")) return "pickle";
  if (host === "vooy.com" || host.endsWith(".vooy.com")) return "vooy";
  return null;
}

function parseUrl(candidate: string): URL | null {
  try {
    return new URL(/^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`);
  } catch {
    return null;
  }
}

/** muse.ai 주소의 파라미터/경로에서 6자리 코드를 꺼냅니다. */
function museCodeFromUrl(url: URL): string | null {
  for (const key of ["code", "invite", "ref", "invite_code"]) {
    const v = url.searchParams.get(key);
    if (v && isMuseInviteCode(v)) return v.toUpperCase();
  }
  const seg = url.pathname
    .split("/")
    .filter(Boolean)
    .find((x) => x.toLowerCase() !== "join" && isMuseInviteCode(x));
  return seg ? seg.toUpperCase() : null;
}

/**
 * URL을 걷어낸 본문에서 뮤즈 6자리 코드를 찾습니다.
 * - "코드: 8XUG2W"처럼 라벨이 붙은 경우 그대로 인정
 * - 라벨이 없으면 숫자가 섞였거나 전부 대문자인 토큰만 인정해
 *   일반 영어 단어(예: tokens)를 코드로 오인하지 않습니다.
 */
function museCodeFromText(text: string): string | null {
  const labeled = text.match(
    /(?:초대\s*코드|코드|invite\s*code|code)\s*[:：]?\s*([A-Za-z0-9]{6})(?![A-Za-z0-9])/i,
  );
  if (labeled) return labeled[1].toUpperCase();

  let rest = text;
  for (const url of findUrlCandidates(text)) rest = rest.split(url).join(" ");
  for (const m of rest.matchAll(/(?<![A-Za-z0-9])[A-Za-z0-9]{6}(?![A-Za-z0-9])/g)) {
    const token = m[0];
    if (/\d/.test(token) || /^[A-Z]{6}$/.test(token)) return token.toUpperCase();
  }
  return null;
}

/**
 * 입력에서 초대 링크/코드를 추출합니다.
 * 링크나 코드만 넣은 경우뿐 아니라, 초대 문구 전체를 붙여넣어도
 * 그 안에서 URL·코드 패턴(BIRD-, VY-, 뮤즈 6자리 코드)을 찾아냅니다.
 * 예: "…코드: 8XUG2W https://muse.ai/join" → 뮤즈 코드 8XUG2W
 */
export function extractInvite(raw: string): ExtractedInvite | null {
  const text = raw.trim();
  if (!text) return null;

  // 코드만 입력한 경우
  if (isMuseInviteCode(text)) return { service: "muse", link: text.toUpperCase() };

  // BIRD-/VY- 코드 패턴은 문구 안에 있어도 먼저 잡습니다.
  const birdCode = text.match(/\bBIRD[-_][A-Za-z0-9][A-Za-z0-9_-]*/i);
  if (birdCode) return { service: "bird", link: birdCode[0] };
  const vooyCode = text.match(/\bVY[-_][A-Za-z0-9][A-Za-z0-9_-]*/i);
  if (vooyCode) return { service: "vooy", link: vooyCode[0] };

  let museJoinUrl: string | null = null;
  let unknownUrl: string | null = null;
  for (const candidate of findUrlCandidates(text)) {
    const url = parseUrl(candidate);
    if (!url || !url.hostname.includes(".")) continue;
    const service = hostService(url.hostname);
    if (service === "muse") {
      const code = museCodeFromUrl(url);
      if (code) return { service: "muse", link: code };
      museJoinUrl ??= url.toString();
    } else if (service) {
      return { service, link: url.toString() };
    } else {
      unknownUrl ??= url.toString();
    }
  }

  // 공통 가입 주소와 코드가 문구 안에 따로 있는 경우(뮤즈 초대 문구 형태)
  const code = museCodeFromText(text);
  if (code) return { service: "muse", link: code };

  if (museJoinUrl) return { service: "muse", link: museJoinUrl };
  if (unknownUrl) return { service: null, link: unknownUrl };
  return null;
}

/**
 * 입력에서 뮤즈 코드를 꺼냅니다.
 * 6자리 코드만 입력한 경우, muse.ai 주소에 코드가 붙은 경우,
 * 초대 문구 전체 안에 코드가 들어 있는 경우 모두 찾습니다. 없으면 null.
 */
export function extractMuseCode(raw: string): string | null {
  const extracted = extractInvite(raw);
  return extracted?.service === "muse" && isMuseInviteCode(extracted.link)
    ? extracted.link
    : null;
}

/** muse.ai/join 공통 주소만 있고 코드는 없는 경우(누구 코드인지 알 수 없음)인지 확인합니다. */
export function isMuseJoinLinkOnly(raw: string): boolean {
  const extracted = extractInvite(raw);
  return extracted?.service === "muse" && !isMuseInviteCode(extracted.link);
}

export function serviceName(id: string): string {
  return SERVICES.find((s) => s.id === id)?.name ?? id;
}

/** 초대 링크(또는 코드, 초대 문구 전체)를 보고 어떤 서비스인지 자동 분류합니다. 못 알아보면 null. */
export function classifyInvite(raw: string): ServiceId | null {
  const extracted = extractInvite(raw);
  if (extracted?.service) return extracted.service;
  const lower = raw.toLowerCase();
  if (lower.includes("keyring")) return "keyring";
  if (lower.includes("vooy")) return "vooy";
  if (lower.includes("pickle")) return "pickle";
  return null;
}

export function isValidInviteLink(raw: string): boolean {
  const text = raw.trim();
  if (text.length < 4 || text.length > 5000) return false;
  return extractInvite(text) !== null;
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
