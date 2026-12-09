-- ChappyMail: tables for the "mail" edge function, in the same Supabase project as Money Thing.
-- Run once in the Supabase SQL editor. Safe to re-run.
-- The browser never touches these: no grants or policies for anon/authenticated.
-- Only the edge function (service role) reads them, after checking the user's login.

create table if not exists public.mail_accounts (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  email      text not null check (length(email) < 320),
  name       text not null default '',
  imap_host  text not null,
  imap_port  integer not null default 993,
  smtp_host  text not null,
  smtp_port  integer not null default 465,
  username   text not null,
  secret_id  uuid not null,          -- app password, encrypted in Supabase Vault
  color      text not null default '#4f7cff',
  created_at timestamptz not null default now()
);
-- Burner accounts: addresses only used for sign-ups, shown in their own tab.
alter table public.mail_accounts add column if not exists burner boolean not null default false;
-- How it logs in: 'password' (app password in Vault) or 'google' / 'microsoft' (OAuth refresh token in Vault).
alter table public.mail_accounts add column if not exists auth text not null default 'password' check (auth in ('password', 'google', 'microsoft'));
-- Your own name for the account, shown in the folder pane (empty = show the address).
alter table public.mail_accounts add column if not exists nickname text not null default '' check (length(nickname) <= 40);
create index if not exists mail_accounts_user on public.mail_accounts (user_id);
alter table public.mail_accounts enable row level security;
alter table public.mail_accounts force row level security;
revoke all on public.mail_accounts from public, anon, authenticated;

-- Who may use ChappyMail at all (sign-ups are open for Money Thing).
create table if not exists public.mail_allowed (
  user_id uuid primary key references auth.users (id) on delete cascade
);
alter table public.mail_allowed enable row level security;
alter table public.mail_allowed force row level security;
revoke all on public.mail_allowed from public, anon, authenticated;

-- Newer projects don't grant tables to service_role automatically; the edge function needs these.
grant select, insert, update, delete on public.mail_accounts to service_role;
grant select on public.mail_allowed to service_role;

-- Vault helpers, callable only by the service role.
create or replace function public.mail_set_secret(p_id uuid, p_value text) returns uuid
language plpgsql security definer set search_path = '' as $$
begin
  if p_id is null then
    return vault.create_secret(p_value);
  end if;
  perform vault.update_secret(p_id, p_value);
  return p_id;
end $$;

create or replace function public.mail_get_secret(p_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where id = p_id
$$;

create or replace function public.mail_delete_secret(p_id uuid) returns void
language sql security definer set search_path = '' as $$
  delete from vault.secrets where id = p_id
$$;

revoke all on function public.mail_set_secret(uuid, text) from public, anon, authenticated;
revoke all on function public.mail_get_secret(uuid) from public, anon, authenticated;
revoke all on function public.mail_delete_secret(uuid) from public, anon, authenticated;
grant execute on function public.mail_set_secret(uuid, text) to service_role;
grant execute on function public.mail_get_secret(uuid) to service_role;
grant execute on function public.mail_delete_secret(uuid) to service_role;

-- Let your Money Thing login use ChappyMail (change the email if needed):
-- insert into public.mail_allowed (user_id) select id from auth.users where email = 'you@example.com' on conflict do nothing;

-- Sign-in usernames: type a username instead of an email at the ChappyMail login. Only the edge function reads this.
create table if not exists public.mail_usernames (
  user_id  uuid primary key references auth.users (id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_.-]{3,30}$')
);
alter table public.mail_usernames enable row level security;
alter table public.mail_usernames force row level security;
revoke all on public.mail_usernames from public, anon, authenticated;
grant select, insert, update, delete on public.mail_usernames to service_role;
-- Your first username (change it later in ChappyMail → Settings):
insert into public.mail_usernames (user_id, username) select user_id, 'chappywashere' from public.mail_allowed limit 1 on conflict do nothing;
