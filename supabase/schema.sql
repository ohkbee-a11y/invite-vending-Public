-- 초대장 품앗이 자판기 테이블
-- Supabase 대시보드 > SQL Editor에 붙여넣고 실행하세요.
-- 이미 테이블이 있는 경우에도 아래 alter 문으로 새 컬럼이 추가됩니다.

create table if not exists public.invites (
  id uuid primary key default gen_random_uuid(),
  service text not null check (service in ('muse', 'bird', 'keyring', 'pickle', 'vooy')),
  -- 초대 링크. 뮤즈는 6자리 코드가 들어갑니다.
  link text not null unique,
  owner_serial text not null,
  status text not null default 'available' check (status in ('available', 'drawn')),
  -- 남은 뽑기 횟수. 뽑힐 때마다 1씩 차감되고 0이 되면 status가 drawn(소멸)이 됩니다.
  -- 기본 횟수는 앱의 lib/services.ts DEFAULT_USES에서 서비스별로 자동 설정합니다.
  remaining_uses integer not null default 1 check (remaining_uses >= 0),
  total_uses integer not null default 1 check (total_uses >= 1),
  draw_count integer not null default 0 check (draw_count >= 0),
  created_at timestamptz not null default now(),
  last_drawn_at timestamptz,
  drawn_at timestamptz,
  -- 관리자 고정: true면 같은 서비스 안에서 먼저 뽑힙니다.
  pinned boolean not null default false
);

-- 기존 테이블에 횟수 컬럼 추가 (이미 있으면 건너뜀)
alter table public.invites add column if not exists remaining_uses integer not null default 1;
alter table public.invites add column if not exists total_uses integer not null default 1;
alter table public.invites add column if not exists draw_count integer not null default 0;
alter table public.invites add column if not exists last_drawn_at timestamptz;
-- 관리자 '맨 위로 고정' (이미 있으면 건너뜀)
alter table public.invites add column if not exists pinned boolean not null default false;

-- 뽑힌 기록 (최근 뽑힌 초대장·누적 뽑힌 수 표시용, 링크는 저장하지 않음)
create table if not exists public.invite_draws (
  id uuid primary key default gen_random_uuid(),
  invite_id uuid references public.invites (id) on delete set null,
  service text not null check (service in ('muse', 'bird', 'keyring', 'pickle', 'vooy')),
  -- 뽑기 남용 방지용 IP 해시 (원본 IP는 저장하지 않음)
  ip_hash text,
  kind text not null default 'draw' check (kind in ('draw', 'redraw')),
  -- 뽑은 사람만 다시 볼 수 있게 발급하는 토큰의 해시 (원본 토큰은 브라우저에만 저장)
  token_hash text,
  drawn_at timestamptz not null default now()
);

alter table public.invite_draws add column if not exists ip_hash text;
alter table public.invite_draws add column if not exists kind text not null default 'draw';
alter table public.invite_draws add column if not exists token_hash text;
-- '등록이 안 돼요' 신고 시각. 서로 다른 IP의 신고가 쌓이면 초대장을 폐기합니다.
alter table public.invite_draws add column if not exists reported_at timestamptz;

-- 등록·관리자 로그인 시도 횟수 (IP는 해시로만 저장, 하루 지나면 앱이 정리)
create table if not exists public.rate_events (
  id uuid primary key default gen_random_uuid(),
  bucket text not null,
  key_hash text not null,
  created_at timestamptz not null default now()
);

-- 관리자 화면 설정 (만료 기준 일수, 서비스별 최소 유지 재고). 'admin' 한 행만 씁니다.
create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

create index if not exists rate_events_bucket_key_created_idx
  on public.rate_events (bucket, key_hash, created_at desc);

create index if not exists rate_events_created_idx
  on public.rate_events (created_at);

create index if not exists invite_draws_invite_id_idx
  on public.invite_draws (invite_id);

create index if not exists invites_service_status_created_idx
  on public.invites (service, status, created_at);

create index if not exists invites_service_status_pinned_created_idx
  on public.invites (service, status, pinned desc, created_at);

create index if not exists invites_owner_serial_idx
  on public.invites (owner_serial);

create index if not exists invite_draws_drawn_at_idx
  on public.invite_draws (drawn_at desc);

create index if not exists invite_draws_ip_hash_drawn_at_idx
  on public.invite_draws (ip_hash, drawn_at desc);

create index if not exists invite_draws_token_hash_idx
  on public.invite_draws (token_hash);

-- RLS를 켜고 공개 정책은 만들지 않습니다.
-- 앱 서버가 service_role 키로만 접근하므로, 초대 링크가 외부에 노출되지 않습니다.
alter table public.invites enable row level security;
alter table public.invite_draws enable row level security;
alter table public.rate_events enable row level security;
alter table public.app_settings enable row level security;

grant select, insert, update, delete on public.app_settings to service_role;
grant select, insert, update, delete on public.rate_events to service_role;
grant select, insert, update, delete on public.invites to service_role;
grant select, insert, update, delete on public.invite_draws to service_role;
