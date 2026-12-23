-- 스터디 플래너: 사용자별 로그인 + 관리자 조회
-- Supabase 대시보드 > SQL Editor에 전체를 붙여넣고 실행한다.
--
-- 권한 원칙
-- - 일반 사용자: 자기 일정·할 일만 보고, 만들고, 고치고, 지울 수 있다.
-- - 관리자(role='admin'): 모든 사용자의 일정·할 일을 "볼 수만" 있다.
--   남의 항목을 고치거나 지울 수는 없고, 자기 계정으로 복사해서
--   자기 캘린더/리마인더에 저장하는 것만 가능하다(앱 기능).
-- - 관리자 승격은 이 SQL을 실행할 수 있는 프로젝트 소유자만 할 수 있다.
--   앱 코드나 anon 키로는 role을 바꿀 수 없다.

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  display_name text not null default '',
  role text not null default 'user' check (role in ('user', 'admin')),
  created_at timestamptz not null default now()
);

create table if not exists public.planner_items (
  id text primary key,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  type text not null check (type in ('schedule', 'todo')),
  title text not null,
  memo text not null default '',
  category text not null default '기타',
  date date not null,
  start_time text not null default '',
  end_time text not null default '',
  due_time text not null default '',
  minutes int,
  done boolean not null default false,
  original_date date,
  carry_count int not null default 0,
  completed_at timestamptz,
  external jsonb not null default '{}'::jsonb,
  source_owner_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists planner_items_owner_date_idx
  on public.planner_items (owner_id, date);

-- 관리자 여부 확인 (RLS 정책에서 사용, profiles 재귀 조회 방지)
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

-- 가입하면 프로필 자동 생성
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'display_name', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 로그인한 사용자(authenticated)가 테이블에 접근할 수 있게 권한 부여 (RLS가 행 단위로 제한)
grant select, insert, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.planner_items to authenticated;

alter table public.profiles enable row level security;
alter table public.planner_items enable row level security;

-- profiles: 본인 또는 관리자만 조회. role 변경 정책은 만들지 않는다(승격 불가).
drop policy if exists "profiles_select_own_or_admin" on public.profiles;
create policy "profiles_select_own_or_admin"
  on public.profiles for select
  to authenticated
  using (id = auth.uid() or public.is_admin());

-- planner_items: 본인 또는 관리자만 조회
drop policy if exists "items_select_own_or_admin" on public.planner_items;
create policy "items_select_own_or_admin"
  on public.planner_items for select
  to authenticated
  using (owner_id = auth.uid() or public.is_admin());

-- 생성·수정·삭제는 본인 것만 (관리자도 남의 항목은 못 고침)
drop policy if exists "items_insert_own" on public.planner_items;
create policy "items_insert_own"
  on public.planner_items for insert
  to authenticated
  with check (owner_id = auth.uid());

drop policy if exists "items_update_own" on public.planner_items;
create policy "items_update_own"
  on public.planner_items for update
  to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

drop policy if exists "items_delete_own" on public.planner_items;
create policy "items_delete_own"
  on public.planner_items for delete
  to authenticated
  using (owner_id = auth.uid());

-- 본인 계정 삭제 (플레이스토어 계정 삭제 요구 대응)
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception '로그인이 필요합니다';
  end if;
  delete from public.planner_items where owner_id = auth.uid();
  delete from public.profiles where id = auth.uid();
  delete from auth.users where id = auth.uid();
end;
$$;

revoke all on function public.delete_my_account() from public;
grant execute on function public.delete_my_account() to authenticated;

-- ============================================================
-- 관리자 승격: 먼저 앱에서 본인 계정으로 회원가입한 뒤,
-- 아래 이메일만 본인 것으로 바꿔서 이 한 줄만 따로 실행한다.
-- update public.profiles set role = 'admin' where email = '본인 이메일';
-- ============================================================
