# 초대장 품앗이 자판기 (외부 웹 배포용)

뮤즈·버드·키링·피클·부이 초대장을 등록하고 뽑는 공개 웹 앱입니다.
남는 초대장은 넣고, 필요한 초대장은 뽑아가세요. 뽑히면 등록한 분이 앱에서 바로 확인할 수 있어요.

- **호스팅**: Vercel 무료 플랜
- **데이터베이스**: Supabase 무료 플랜
- **프레임워크**: Next.js (App Router)

## 기능

- 슬롯 5개(뮤즈/버드/키링/피클/부이): 썸네일, 남은 뽑기 횟수, 뽑기 버튼, 물음표(?) 설명
- 등록: 초대 문구나 링크를 그대로 붙여넣으면 그 안에서 링크·코드를 찾아 자동 분류
  - `bird.naver.com` → 버드, `keyringapp.ai`/`shopport.ai` → 키링,
    `pickle.com` → 피클, `vooy.com` → 부이, `BIRD-`/`VY-` 코드 패턴도 인식
  - 뮤즈도 초대 문구나 링크를 그대로 넣으면 됩니다. 문구 안에서 6자리 코드를
    추출해 분류합니다. `muse.ai/join` 공통 주소만 있으면 누구 코드인지 알 수
    없어 등록할 수 없습니다.
  - 위 도메인이 아닌 주소와 초대 경로가 없는 첫 화면 주소는 등록할 수 없습니다.
    허용 도메인은 `lib/invite-parser.ts`의 `ALLOWED_DOMAINS`에서 관리합니다.
  - 뮤즈 코드인지 애매한 6글자는 사용자가 확인해야 등록됩니다.
  - 초대장은 먼저 등록한 순서대로 뽑힙니다
- 재사용 횟수: 초대장마다 남은 사용 횟수가 있고 뽑힐 때마다 1씩 차감되며, 0이 되면 소멸합니다.
  기본 횟수는 등록 시 서비스별로 자동 설정됩니다(입력 부담 없음).
  - 뮤즈 코드 20회, 피클 5회, 버드·키링·부이 1회
  - 횟수를 바꾸려면 `lib/services.ts`의 `DEFAULT_USES` 상수만 고치면 됩니다.
  - 재고는 '남은 뽑기 횟수' 합계로 표시됩니다.
- 일련번호: 처음 등록하면 사람 기준 일련번호(예: `ABCD-EFGH`)가 부여되고,
  여러 장을 등록해도 같은 번호로 묶입니다. 일련번호를 입력하면 사용현황(대기/뽑힘, 뽑힌 시간)을 조회할 수 있어요.
- 뽑기: 버튼을 누르면 가장 오래된 초대장의 횟수가 1 차감되고, 링크는 뽑은 사람 화면에만 노출됩니다.
  뮤즈를 뽑으면 코드와 함께 가입 주소(`muse.ai/join`)와 '가입 후 48시간 안에 코드 입력' 안내가 표시됩니다.
  뽑힌 화면의 **'등록이 안 돼요, 다시 뽑기'** 버튼을 누르면 신고로 기록되고
  같은 슬롯에서 다른 초대장이 나옵니다. 서로 다른 IP의 신고가 3건(`REPORTS_TO_DISCARD`) 모이면
  그 초대장을 폐기합니다. 본인이 24시간 안에 뽑은 초대장인지 토큰으로 확인하며,
  토큰을 보내지 않는 이전 버전 화면은 같은 IP의 뽑기 기록으로 확인합니다.
  뽑을 때 서버가 토큰을 발급해 브라우저에 저장하고, '뽑은 초대장 보기'를 누르면
  그 토큰으로 서버에서 오늘 뽑은 초대장을 다시 조회해 보여줍니다(브라우저 저장 결과가
  없어도 됩니다). 토큰 도입 전에 뽑힌 기록은 같은 IP 해시로 오늘 기록을 찾아 보여줍니다.
- 최근 뽑힌 기록 표시 (링크 비공개)
- 관리자 페이지: 주소 뒤에 `/admin`을 붙여 들어가면(메인 화면에는 링크가 없습니다)
  `ADMIN_PASSWORD` 비밀번호로 로그인해 실제 재고 목록(서비스, 일부 가린 링크/코드,
  남은 횟수, 등록 일련번호, 등록 시각)을 보고, 항목 삭제와 남은 횟수 조정을 할 수 있습니다.
  비밀번호 검증은 서버에서 하며, 틀리면 목록을 주지 않습니다.
- 상단 배너 자리: `app/page.tsx`의 `BannerSlot` 컴포넌트에 나중에 배너를 넣으면 됩니다.

## 로컬 실행

```bash
npm install
cp .env.example .env.local   # 아래 Supabase 값 입력
npm run dev                  # http://localhost:3000
```

환경변수를 설정하지 않으면 **데모 모드**(메모리 저장)로 실행됩니다.
화면 확인용으로는 좋지만 서버가 재시작되면 데이터가 초기화되니, 실제 운영에는 Supabase 연결이 필요합니다.

빌드 확인:

```bash
npm run build
```

## 1단계: Supabase 준비 (무료)

1. [supabase.com](https://supabase.com)에 가입하고 **New project**로 프로젝트를 만듭니다.
   - 이름은 아무거나, 비밀번호는 잘 보관하세요. 리전은 가까운 곳(예: Northeast Asia - Seoul)을 고르면 빠릅니다.
2. 왼쪽 메뉴 **SQL Editor**를 열고, 이 저장소의 [`supabase/schema.sql`](supabase/schema.sql) 내용을
   전부 붙여넣은 뒤 **Run**을 누릅니다. `invites`(초대장·남은 횟수)와
   `invite_draws`(뽑힌 기록) 테이블이 생성됩니다. 이미 테이블이 있어도 다시 실행하면
   빠진 컬럼과 테이블만 추가됩니다. **기존 운영 DB도 이번 버전을 배포하기 전에 다시 실행하세요.**
   실행 전에는 신고가 쌓이지 않고, 등록·관리자 시도 제한이 서버 인스턴스별 메모리로만 동작합니다.
3. 왼쪽 메뉴 **Project Settings > API**에서 두 값을 복사합니다.
   - **Project URL** → `SUPABASE_URL`
   - **service_role** 키 → `SUPABASE_SERVICE_ROLE_KEY`
     - ⚠️ `anon` 키가 아닙니다. service_role 키는 서버 전용 비밀 키이니
       GitHub나 브라우저 코드에 절대 공개하지 마세요. 이 앱은 서버(API 라우트)에서만 이 키를 씁니다.
     - 테이블에 RLS가 켜져 있고 공개 정책이 없어서, 초대 링크는 뽑은 사람에게만 서버를 통해 전달됩니다.

## 2단계: Vercel 배포 (무료)

1. 이 폴더를 GitHub 저장소에 올립니다. (`.env.local`은 `.gitignore`에 있어 올라가지 않습니다.)
   - GitHub을 쓰기 싫으면 [Vercel CLI](https://vercel.com/docs/cli)로 `vercel` 명령을 실행해 바로 배포할 수도 있습니다.
2. [vercel.com](https://vercel.com)에 가입하고 **Add New > Project**에서 저장소를 선택합니다.
   - 프레임워크는 Next.js로 자동 인식됩니다. 빌드 설정은 기본값 그대로 두세요.
3. 배포 전에 **Environment Variables**에 아래 세 개를 등록합니다.
   - `SUPABASE_URL` = Supabase Project URL
   - `SUPABASE_SERVICE_ROLE_KEY` = Supabase service_role 키
   - `ADMIN_PASSWORD` = 관리자 페이지(`/admin`) 비밀번호 (직접 정하세요.
     설정하지 않으면 관리자 페이지가 열리지 않습니다.)
4. **Deploy**를 누르면 `https://프로젝트이름.vercel.app` 주소가 생깁니다.
   이 주소를 오픈카톡방·스레드에 홍보하면 됩니다.
5. 나중에 코드를 수정해 GitHub에 푸시하면 Vercel이 자동으로 다시 배포합니다.
   환경변수를 바꿨다면 Vercel 대시보드에서 **Redeploy**를 눌러야 반영됩니다.

## 환경변수 정리

| 이름 | 설명 | 어디서 얻나요 |
| --- | --- | --- |
| `SUPABASE_URL` | Supabase 프로젝트 주소 | Supabase > Project Settings > API > Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | 서버 전용 비밀 키 | Supabase > Project Settings > API > service_role |
| `ADMIN_PASSWORD` | 관리자 페이지(`/admin`) 로그인 비밀번호 | 직접 정해서 입력 (미설정 시 관리자 페이지 비활성화) |

로컬에서는 `.env.local` 파일에, Vercel에서는 프로젝트 Environment Variables에 넣습니다.

## 폴더 구조

```
invite-vending/
├── app/
│   ├── page.tsx              # 메인 화면 (자판기 UI)
│   ├── admin/page.tsx        # 관리자 화면 (메인에 링크 없음, /admin 직접 접속)
│   ├── layout.tsx
│   ├── globals.css
│   └── api/
│       ├── state/route.ts    # 재고·최근 기록 조회
│       ├── invites/route.ts  # 초대장 등록 (자동 분류, 일련번호 부여)
│       ├── draw/route.ts     # 뽑기 (즉시 사용 처리, 링크·토큰 반환)
│       ├── drawn/route.ts    # 오늘 뽑은 초대장 다시 보기 (토큰 검증)
│       ├── status/route.ts   # 일련번호로 사용현황 조회
│       └── admin/route.ts    # 관리자 목록·삭제·횟수 조정 (비밀번호 서버 검증)
├── lib/
│   ├── services.ts           # 서비스 목록, 설명, 각종 제한값
│   ├── invite-parser.ts      # 허용 도메인, 링크·코드 자동 분류 규칙
│   ├── request.ts            # 요청 IP 해시
│   └── store.ts              # Supabase 연동 (환경변수 없으면 데모 모드)
├── supabase/
│   └── schema.sql            # 테이블 생성 SQL
├── .env.example
└── README.md
```

## 운영 메모

- **관리자 페이지**: `https://프로젝트이름.vercel.app/admin`으로 직접 접속합니다.
  메인 화면에는 링크나 버튼이 없습니다. `ADMIN_PASSWORD`로 로그인하면 실제 재고 목록을 보고
  항목을 삭제하거나 남은 횟수를 조정할 수 있습니다(0으로 만들면 소멸, 1 이상이면 다시 대기 상태).
  링크/코드는 일부만 가려서 보여주며, 비밀번호가 틀리면 목록을 주지 않습니다.
  비밀번호를 바꾸려면 Vercel 환경변수 `ADMIN_PASSWORD`를 수정하고 재배포하세요.
- **배너 추가**: `app/page.tsx`의 `BannerSlot` 컴포넌트 안에 이미지/링크를 넣으면 상단에 표시됩니다.
- **썸네일**: 각 앱 아이콘 이미지를 `public/icons/`에 넣어 씁니다. 바꾸려면 이미지 파일을 교체하거나 `lib/services.ts`의 `icon` 경로를 수정하세요.
- **악용 방지**: 같은 링크 중복 등록은 막혀 있고, 뽑기는 동시에 눌러도 같은 횟수가 두 사람에게 가지 않게 처리했습니다.
  뽑기 제한도 있습니다. 같은 브라우저에서는 슬롯당 하루 1번만 뽑을 수 있고(localStorage),
  서버에서는 같은 IP의 짧은 시간 다회 뽑기(10분 5회·하루 20회)를 막습니다.
  '등록이 안 돼요, 다시 뽑기'는 하루 3번까지만 허용됩니다. 제한값은 `lib/services.ts`의
  `DRAW_LIMITS`에서 바꿀 수 있고, 제한에 걸리면 안내 문구가 표시됩니다.
  등록은 같은 IP에서 10분 10건·하루 30건(`REGISTER_LIMITS`), 관리자 비밀번호는
  15분에 5번 틀리면 잠깁니다(`ADMIN_LOGIN_LIMITS`).
  IP는 해시로만 저장합니다.
  다만 뽑은 사람이 실제로 가입하지 않으면 그 초대장은 소멸합니다(단순한 자판기 구조).
- **무료 플랜 한도**: Supabase 무료 프로젝트는 일정 기간 사용하지 않으면 일시 정지될 수 있습니다.
  접속이 안 되면 Supabase 대시보드에서 프로젝트를 다시 활성화하세요.
