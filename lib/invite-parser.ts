import { SERVICES, serviceName, type ServiceId } from "./services";

/**
 * 서비스별로 등록을 허용하는 도메인(하위 도메인 포함).
 * 여기 없는 주소는 등록할 수 없습니다. 공식 초대 주소가 바뀌면 여기만 고치면 됩니다.
 */
export const ALLOWED_DOMAINS: Record<ServiceId, readonly string[]> = {
  muse: ["muse.ai"],
  bird: ["bird.naver.com"],
  keyring: ["keyringapp.ai", "shopport.ai"],
  pickle: ["pickle.com"],
  vooy: ["vooy.com"],
};

export type InviteAnalysis =
  /** 등록 가능. link는 실제로 저장할 값(뮤즈는 6자리 코드). */
  | { kind: "ok"; service: ServiceId; link: string }
  /** 뮤즈 코드일 수도, 일반 단어·숫자일 수도 있어 사용자가 확인해야 함 */
  | { kind: "maybe-muse"; code: string }
  /** muse.ai 주소만 있고 코드가 없음 */
  | { kind: "muse-no-code" }
  /** 허용 도메인이지만 초대 경로가 없는 첫 화면 주소 */
  | { kind: "home-only"; service: ServiceId }
  /** 허용하지 않는 주소 */
  | { kind: "blocked-url"; host: string }
  | { kind: "none" };

const MAX_INPUT_LENGTH = 5000;
const MUSE_CODE = /^[A-Za-z0-9]{6}$/;

/** 6글자라서 뮤즈 코드로 오인하기 쉬운 단어 */
const NOT_A_CODE = new Set([
  "INVITE", "SIGNUP", "SIGNIN", "FRIEND", "TOKENS", "PLEASE", "PICKLE",
  "GOOGLE", "IPHONE", "REWARD", "COUPON", "ONLINE", "MOBILE", "UPDATE",
  "ACCESS", "LAUNCH", "THREAD", "AGENTS", "REDEEM", "ACCEPT",
]);

const OTHER_SERVICE_WORDS = /버드|키링|피클|부이|bird|keyring|pickle|vooy/i;
const MUSE_WORDS = /뮤즈|muse/i;

const ALL_DOMAINS = Object.values(ALLOWED_DOMAINS)
  .flat()
  .map((d) => d.replace(/\./g, "\\."))
  .join("|");
// URL에 바로 붙은 한글 조사("…/join에서")까지 주소로 먹지 않도록 ASCII 문자만 받습니다.
const URL_CHARS = "[A-Za-z0-9\\-._~:/?#@!$&*+,;=%]";
const FULL_URL = new RegExp(`(?:https?:\\/\\/|www\\.)${URL_CHARS}+`, "gi");
/** 스킴 없이 적은 허용 도메인. 더 긴 도메인(pickle.com.evil.com)의 일부는 잡지 않습니다. */
const BARE_URL = new RegExp(
  `(?<![A-Za-z0-9@._/-])(?:[a-z0-9-]+\\.)*(?:${ALL_DOMAINS})(?![A-Za-z0-9@-]|\\.[A-Za-z0-9])(?:[/?#]${URL_CHARS}*)?`,
  "gi",
);

function hostService(hostname: string): ServiceId | null {
  const host = hostname.toLowerCase();
  for (const { id } of SERVICES) {
    if (ALLOWED_DOMAINS[id].some((d) => host === d || host.endsWith(`.${d}`))) {
      return id;
    }
  }
  return null;
}

function parseUrl(candidate: string): URL | null {
  const trimmed = candidate.replace(/[.,!?;:]+$/, "");
  try {
    const url = new URL(
      /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`,
    );
    url.protocol = "https:";
    return url;
  } catch {
    return null;
  }
}

/** 본문의 주소를 등장 순서대로 찾고, 주소를 걷어낸 나머지 글도 함께 돌려줍니다. */
function splitUrls(text: string): { urls: URL[]; rest: string } {
  const found: { index: number; raw: string }[] = [];
  const take = (m: string, index: number) => {
    found.push({ index, raw: m });
    return " ".repeat(m.length);
  };
  // 전체 주소를 먼저 걷어내야 그 안에 든 도메인을 다시 잡지 않습니다.
  const rest = text.replace(FULL_URL, take).replace(BARE_URL, take);
  found.sort((a, b) => a.index - b.index);
  return {
    urls: found.map((f) => parseUrl(f.raw)).filter((u): u is URL => u !== null),
    rest,
  };
}

const isWord = (token: string) => NOT_A_CODE.has(token.toUpperCase());
const isMixed = (token: string) => /\d/.test(token) && /[A-Za-z]/.test(token);

/** muse.ai 주소의 파라미터/경로에서 6자리 코드를 꺼냅니다. */
function museCodeFromUrl(url: URL): string | null {
  for (const key of ["code", "invite", "ref", "invite_code"]) {
    const v = url.searchParams.get(key);
    if (v && MUSE_CODE.test(v) && !isWord(v)) return v.toUpperCase();
  }
  const segments = url.pathname.split("/").filter(Boolean);
  const seg = segments.find(
    (x, i) =>
      MUSE_CODE.test(x) &&
      !isWord(x) &&
      (isMixed(x) ||
        /^[A-Z]{6}$/.test(x) ||
        /^(?:join|invite|i|r|c|code|ref)$/i.test(segments[i - 1] ?? "")),
  );
  return seg ? seg.toUpperCase() : null;
}

/**
 * 주소를 걷어낸 본문에서 뮤즈 코드를 찾습니다.
 * sure: 바로 코드로 인정, maybe: 사용자가 확인해야 하는 후보
 */
function museCodeFromText(
  rest: string,
  museContext: boolean,
): { sure?: string; maybe?: string } {
  // "초대 코드: 8XUG2W", "코드는 8XUG2W" (인증·할인 코드 등은 제외)
  const labels = rest.matchAll(
    /(인증|할인|쿠폰|보안|확인|우편)?\s*(?:코드|code)(?:는|은|\s+is)?\s*([:：])?\s*([A-Za-z0-9]{6})(?![A-Za-z0-9_-])/gi,
  );
  let maybe: string | undefined;
  for (const [, otherLabel, colon, token] of labels) {
    if (otherLabel || isWord(token)) continue;
    const code = token.toUpperCase();
    if (isMixed(token) || /^[A-Z]{6}$/.test(token) || (colon && museContext)) {
      return { sure: code };
    }
    maybe ??= code;
  }

  // "인증코드 A1B2C3"처럼 다른 용도의 코드는 후보에서 뺍니다.
  const body = rest.replace(
    /(?:인증|할인|쿠폰|보안|확인|우편)\s*(?:코드|번호|code)\s*[:：]?\s*[A-Za-z0-9]+/gi,
    " ",
  );
  const tokens = [
    ...body.matchAll(
      /(?<![A-Za-z0-9@._-])[A-Za-z0-9]{6}(?![A-Za-z0-9@_-]|\.[A-Za-z0-9])/g,
    ),
  ]
    .map((m) => m[0])
    .filter((t) => !isWord(t));
  const mixed = tokens.find(isMixed);
  if (mixed) return { sure: mixed.toUpperCase() };
  const upper = tokens.find((t) => /^[A-Z]{6}$/.test(t));
  if (upper) {
    return museContext || body.trim() === upper
      ? { sure: upper }
      : { maybe: maybe ?? upper };
  }
  // 소문자 단어·숫자만 있는 토큰은 그것만 입력했을 때만 후보로 봅니다.
  if (tokens.length > 0 && body.trim() === tokens[0]) {
    maybe ??= tokens[0].toUpperCase();
  }
  return { maybe };
}

/**
 * 문구 안의 BIRD-/VY- 코드. 'bird-like' 같은 일반 단어는 제외합니다.
 * 버드·부이는 코드 입력칸이 없어 링크로 들어가야 하므로, 코드만 받은 경우에도
 * 저장값은 초대 링크 형태로 통일합니다 (2026-12-23).
 */
function prefixedCode(
  text: string,
): { service: "bird" | "vooy"; link: string } | null {
  for (const m of text.matchAll(
    /(?<![A-Za-z0-9_-])(BIRD|VY)[-_]([A-Za-z0-9][A-Za-z0-9_-]*)/gi,
  )) {
    const [, prefix, body] = m;
    if (/\d/.test(body) || body === body.toUpperCase()) {
      const code = `${prefix.toUpperCase()}-${body.toUpperCase()}`;
      if (prefix.toUpperCase() === "VY") {
        return {
          service: "vooy",
          link: `https://link.vooy.com/invite?invite_code=${code}&fallback_desktop=${encodeURIComponent(`https://app.vooy.com/invite/${code}`)}`,
        };
      }
      return { service: "bird", link: `https://bird.naver.com/invite/${code}` };
    }
  }
  return null;
}

/**
 * 링크·코드·초대 문구 전체에서 등록할 초대장을 찾습니다.
 * 우선순위: 허용 도메인의 초대 주소 → BIRD-/VY- 코드 → 뮤즈 코드
 * confirmedMuse: 사용자가 '뮤즈 코드가 맞아요'를 고른 경우
 */
export function analyzeInvite(
  raw: string,
  confirmedMuse = false,
): InviteAnalysis {
  const text = raw.trim();
  if (!text || text.length > MAX_INPUT_LENGTH) return { kind: "none" };

  const { urls, rest } = splitUrls(text);
  const textCode = prefixedCode(rest);
  const hasMuseUrl = urls.some((u) => hostService(u.hostname) === "muse");
  const museContext = hasMuseUrl || MUSE_WORDS.test(rest);
  const museText = museCodeFromText(rest, museContext);

  let homeOnly: ServiceId | null = null;
  let blockedHost: string | null = null;
  for (const url of urls) {
    const service = hostService(url.hostname);
    if (!service || url.username || url.password || url.port) {
      blockedHost ??= url.hostname;
      continue;
    }
    if (service === "muse") {
      const code = museCodeFromUrl(url) ?? museText.sure;
      if (code) return { kind: "ok", service, link: code };
      continue;
    }
    // 넣은 링크는 코드만 뽑지 않고 링크 그대로 저장합니다 (2026-12-23).
    // 주소 안에 코드가 없고 문구에만 코드가 있으면 그 코드의 초대 링크를 씁니다.
    const urlCode = prefixedCode(
      `${url.pathname} ${url.search}`.replace(/[/=&?]/g, " "),
    );
    if (!urlCode && textCode?.service === service) {
      return { kind: "ok", ...textCode };
    }
    if (url.pathname === "/" && !url.search && !url.hash) {
      homeOnly ??= service;
      continue;
    }
    // 공유 추적 파라미터(share_id 등)는 복사할 때마다 달라져 같은 링크가
    // 중복 등록되므로 저장 전에 걷어냅니다 (2026-12-22 키링 중복 확인).
    for (const key of [...url.searchParams.keys()]) {
      if (
        /^(share_id|share_channel|share|ref_src|fbclid|gclid|igsh|si)$/i.test(
          key,
        ) ||
        /^utm_/i.test(key)
      ) {
        url.searchParams.delete(key);
      }
    }
    url.hash = "";
    return { kind: "ok", service, link: url.toString() };
  }

  if (textCode) return { kind: "ok", ...textCode };

  // 다른 서비스 이야기만 있는 문구의 6자리 문자열은 뮤즈 코드로 보지 않습니다.
  const otherContext =
    !museContext &&
    (homeOnly !== null || blockedHost !== null || OTHER_SERVICE_WORDS.test(rest));
  if (museText.sure && !otherContext) {
    return { kind: "ok", service: "muse", link: museText.sure };
  }
  const maybe = museText.maybe ?? museText.sure;
  if (maybe && blockedHost === null) {
    return confirmedMuse
      ? { kind: "ok", service: "muse", link: maybe }
      : { kind: "maybe-muse", code: maybe };
  }

  if (hasMuseUrl) return { kind: "muse-no-code" };
  if (homeOnly) return { kind: "home-only", service: homeOnly };
  if (blockedHost) return { kind: "blocked-url", host: blockedHost };
  return { kind: "none" };
}

/** 등록할 수 없는 입력에 대한 안내 문구 (화면·서버 공용) */
export function inviteIssueMessage(
  analysis: Exclude<InviteAnalysis, { kind: "ok" }>,
): string {
  switch (analysis.kind) {
    case "maybe-muse":
      return `${analysis.code}가 뮤즈 초대 코드인지 확인해 주세요.`;
    case "muse-no-code":
      return "뮤즈는 가입 주소만으로는 등록할 수 없어요. 6자리 코드가 든 초대 문구를 붙여넣어 주세요.";
    case "home-only":
      return `${serviceName(analysis.service)} 첫 화면 주소예요. 내 초대 링크나 코드를 넣어 주세요.`;
    case "blocked-url":
      return `${analysis.host} 주소는 등록할 수 없어요. 각 서비스의 공식 초대 링크만 넣을 수 있어요.`;
    case "none":
      return "초대 링크나 코드를 찾지 못했어요. 받은 초대 문구를 그대로 붙여넣어 주세요.";
  }
}

/** 저장된 값이나 문구에서 뮤즈 6자리 코드를 꺼냅니다. 없으면 null. */
export function extractMuseCode(raw: string): string | null {
  const result = analyzeInvite(raw);
  return result.kind === "ok" && result.service === "muse" ? result.link : null;
}
