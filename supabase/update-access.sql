-- =====================================================================
-- Orvely — обновление базы (вход по списку почт + права доступа)
--
-- Нужно, если вы уже запускали schema.sql раньше.
-- Supabase → SQL Editor → New query → вставить ВЕСЬ файл → Run.
-- Запускать повторно безопасно.
-- =====================================================================

-- Список почт, которым можно зарегистрироваться и войти
create table if not exists public.allowed_emails (
  email      text primary key check (email = lower(trim(email)) and email like '%_@_%'),
  added_by   text not null default public.current_actor(),
  created_at timestamptz not null default now()
);

-- Уже подтверждённые участники попадают в список автоматически
insert into public.allowed_emails (email, added_by)
select lower(trim(email)), 'Система' from public.members where approved
on conflict do nothing;

-- Чужая почта не сможет даже создать аккаунт.
-- Исключение: самый первый пользователь (он станет администратором).
create or replace function public.check_signup_allowed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.members)
     and not exists (select 1 from public.allowed_emails where email = lower(trim(new.email))) then
    raise exception 'Этой почты нет в списке доступа Orvely' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists check_signup_allowed on auth.users;
create trigger check_signup_allowed
  before insert on auth.users
  for each row execute function public.check_signup_allowed();

-- Новый пользователь из списка сразу получает доступ — без подтверждения администратором
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_first boolean;
begin
  perform pg_advisory_xact_lock(424242);
  select not exists (select 1 from public.members) into v_first;
  if v_first then
    insert into public.allowed_emails (email, added_by) values (lower(trim(new.email)), 'Система')
    on conflict do nothing;
  end if;
  insert into public.members (user_id, email, full_name, role, approved)
  values (new.id, new.email,
          coalesce(nullif(new.raw_user_meta_data->>'full_name',''), split_part(new.email,'@',1)),
          case when v_first then 'admin' else 'member' end,
          true)
  on conflict (user_id) do nothing;
  return new;
end $$;

-- Доступ есть, только пока почта в списке: убрали из списка — доступ сразу закрыт
create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.members m
    join public.allowed_emails a on a.email = lower(trim(m.email))
    where m.user_id = auth.uid() and m.approved)
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_member()
     and exists (select 1 from public.members where user_id = auth.uid() and role = 'admin')
$$;

-- Нельзя убрать из списка последнего администратора
create or replace function public.allowed_emails_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.members where lower(trim(email)) = old.email and role = 'admin' and approved)
     and not exists (
       select 1 from public.members m join public.allowed_emails a on a.email = lower(trim(m.email))
       where m.role = 'admin' and m.approved and a.email <> old.email) then
    raise exception 'Нельзя убрать последнего администратора';
  end if;
  return old;
end $$;
drop trigger if exists allowed_emails_guard on public.allowed_emails;
create trigger allowed_emails_guard before delete on public.allowed_emails
  for each row execute function public.allowed_emails_guard();

-- Тех, кто регистрировался раньше и ждал подтверждения, но есть в списке, — пускаем
update public.members set approved = true
where not approved and lower(trim(email)) in (select email from public.allowed_emails);

-- Добавили почту в список — если человек уже зарегистрирован, доступ открывается сразу
create or replace function public.allowed_emails_added() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.members set approved = true where not approved and lower(trim(email)) = new.email;
  return null;
end $$;
drop trigger if exists allowed_emails_added on public.allowed_emails;
create trigger allowed_emails_added after insert on public.allowed_emails
  for each row execute function public.allowed_emails_added();

-- Права: список видят участники, меняет только администратор
alter table public.allowed_emails enable row level security;
drop policy if exists allowed_emails_select on public.allowed_emails;
drop policy if exists allowed_emails_insert on public.allowed_emails;
drop policy if exists allowed_emails_delete on public.allowed_emails;
create policy allowed_emails_select on public.allowed_emails for select to authenticated using (public.is_member());
create policy allowed_emails_insert on public.allowed_emails for insert to authenticated with check (public.is_admin());
create policy allowed_emails_delete on public.allowed_emails for delete to authenticated using (public.is_admin());
revoke all on public.allowed_emails from anon;
revoke update on public.allowed_emails from authenticated;


-- ---------------------------------------------------------------------
-- Права доступа к таблицам для панели и агента.
-- В новых проектах Supabase таблицы по умолчанию закрыты для API,
-- поэтому права выдаются явно. Кто что видит, дальше решает RLS.
-- ---------------------------------------------------------------------
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated, service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
grant execute on all functions in schema public to authenticated, service_role;

-- Сужаем: гостям без входа — ничего
revoke all on all tables in schema public from anon;
-- История изменений только для чтения, пользователей создаёт сама регистрация
revoke insert, update, delete on public.lead_events from authenticated;
revoke insert on public.members from authenticated;
revoke update on public.allowed_emails from authenticated;
-- Функции агента — только для Edge Function (сервисный ключ)
revoke execute on function public.agent_upsert_lead(jsonb), public.agent_add_leads(jsonb),
  public.agent_update_lead(jsonb), public.agent_check(jsonb), public.agent_add_reply(jsonb),
  public.agent_sources(), public._agent_patch(jsonb), public._agent_apply(uuid, jsonb), public._agent_find(jsonb)
  from public, anon, authenticated;
grant execute on function public.agent_upsert_lead(jsonb), public.agent_add_leads(jsonb),
  public.agent_update_lead(jsonb), public.agent_check(jsonb), public.agent_add_reply(jsonb),
  public.agent_sources(), public._agent_patch(jsonb), public._agent_apply(uuid, jsonb), public._agent_find(jsonb)
  to service_role;
revoke execute on function public.ensure_company(text), public.ensure_source(text), public.lead_facets() from public, anon;

-- Чтобы API сразу увидел изменения
notify pgrst, 'reload schema';
