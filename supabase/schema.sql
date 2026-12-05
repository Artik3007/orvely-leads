-- =====================================================================
-- Orvely — база данных панели заявок
-- Вставьте ВЕСЬ этот файл в Supabase → SQL Editor → New query → Run.
-- Запускать один раз на новом проекте.
-- =====================================================================

create extension if not exists pg_trgm with schema extensions;

-- ---------------------------------------------------------------------
-- 1. Пользователи панели (вход по регистрации + подтверждение админом)
-- ---------------------------------------------------------------------
create table public.members (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  email      text not null,
  full_name  text,
  role       text not null default 'member' check (role in ('admin','member')),
  approved   boolean not null default false,
  created_at timestamptz not null default now()
);

-- Первый зарегистрированный становится администратором и сразу допущен.
-- Все следующие ждут, пока администратор их подтвердит.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_first boolean;
begin
  perform pg_advisory_xact_lock(424242);
  select not exists (select 1 from public.members) into v_first;
  insert into public.members (user_id, email, full_name, role, approved)
  values (new.id, new.email,
          coalesce(nullif(new.raw_user_meta_data->>'full_name',''), split_part(new.email,'@',1)),
          case when v_first then 'admin' else 'member' end,
          v_first);
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where user_id = auth.uid() and approved)
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where user_id = auth.uid() and approved and role = 'admin')
$$;

-- Кто сейчас действует: агент (Grok Bot) ходит через секретный ключ сервиса.
create or replace function public.is_agent() returns boolean
language sql stable as $$
  select (coalesce(auth.role(), '') = 'service_role' or current_user = 'service_role')
     and coalesce(current_setting('orvely.system', true), '') <> 'on'
$$;

create or replace function public.current_actor() returns text
language sql stable security definer set search_path = public as $$
  select case
    when coalesce(current_setting('orvely.system', true), '') = 'on' then 'Система'
    when coalesce(auth.role(), '') = 'service_role' then 'Grok Bot'
    when auth.uid() is not null then coalesce(
      (select coalesce(nullif(full_name,''), email) from public.members where user_id = auth.uid()),
      'Пользователь')
    else 'Система'
  end
$$;

-- Нельзя снять права с последнего администратора
create or replace function public.members_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (tg_op = 'DELETE' and old.role = 'admin')
     or (tg_op = 'UPDATE' and old.role = 'admin' and old.approved and (new.role <> 'admin' or not new.approved)) then
    if (select count(*) from public.members where role = 'admin' and approved and user_id <> old.user_id) = 0 then
      raise exception 'Нельзя убрать последнего администратора';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
create trigger members_guard before update or delete on public.members
  for each row execute function public.members_guard();

-- ---------------------------------------------------------------------
-- 2. Нормализация ссылок и названий компаний (для отсечения дублей)
-- ---------------------------------------------------------------------
create or replace function public.normalize_url(u text) returns text
language sql immutable as $$
  select nullif(
    regexp_replace(
      regexp_replace(
        regexp_replace(
          regexp_replace(
            regexp_replace(
              regexp_replace(lower(trim(coalesce(u,''))), '#.*$', ''),          -- якорь
            '^[a-z][a-z0-9+.-]*://', ''),                                        -- http(s)://
          '^(www\.|m\.)', ''),                                                   -- www. / m.
        '([?&])(utm_[a-z_]+|fbclid|gclid|yclid|ref|refid|trk|trackingid|from)=[^&]*', '\1', 'g'), -- метки
      '([?&])&+', '\1', 'g'),
    '[?&/]+$', ''),
  '')
$$;

create or replace function public.normalize_company(n text) returns text
language sql immutable as $$
  select coalesce(
    nullif(trim(regexp_replace(
      regexp_replace(
        regexp_replace(lower(coalesce(n,'')), '[[:punct:][:space:]«»“”„]+', ' ', 'g'),
      '\m(gmbh|mbh|ltd|llc|inc|ag|sa|sas|srl|bv|oy|ab|as|corp|co|kg|plc|limited|ооо|оао|зао|ао|ип)\M', ' ', 'g'),
    '\s+', ' ', 'g')), ''),
    nullif(lower(trim(coalesce(n,''))), '')
  )
$$;

-- ---------------------------------------------------------------------
-- 3. Источники (редактируемый список) и компании
-- ---------------------------------------------------------------------
create table public.sources (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(trim(name)) > 0),
  url        text,
  notes      text,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index sources_name_uniq on public.sources (lower(trim(name)));

create table public.companies (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(trim(name)) > 0),
  name_norm  text not null unique,
  website    text,
  notes      text,
  created_at timestamptz not null default now()
);

create or replace function public.companies_norm() returns trigger language plpgsql as $$
begin
  new.name := trim(new.name);
  new.name_norm := public.normalize_company(new.name);
  return new;
end $$;
create trigger companies_norm before insert or update of name on public.companies
  for each row execute function public.companies_norm();

-- ---------------------------------------------------------------------
-- 4. Заявки
-- ---------------------------------------------------------------------
create table public.leads (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid references public.companies(id) on delete set null,
  poster_type      text check (poster_type in ('customer','intermediary','individual')),
  title            text not null check (length(trim(title)) > 0),
  original_text    text,
  url              text,
  url_norm         text unique,
  source_id        uuid references public.sources(id) on delete set null,
  country          text,
  direction        text check (direction in ('ads_kv','presentations','graphic','branding','web_ui','motion')),
  format           text check (format in ('one_off','long_term','outsource','vacancy')),
  budget_amount    numeric(14,2) check (budget_amount is null or budget_amount >= 0),
  budget_currency  text,
  budget_period    text not null default 'unspecified' check (budget_period in ('project','hour','month','unspecified')),
  published_at     date,
  found_at         timestamptz not null default now(),
  score            smallint check (score between 1 and 5),
  score_reason     text,
  portfolio_pages  text[] not null default '{}',
  draft_en         text,
  notes            text,
  status           text not null default 'found'
                   check (status in ('found','draft','sent','replied','in_work','rejected','not_fit')),
  possible_duplicate_of uuid references public.leads(id) on delete set null,
  human_locked     text[] not null default '{}',   -- поля, которые правил человек: агент их не трогает
  sent_at          timestamptz,
  created_by       text not null default public.current_actor(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index leads_status_idx   on public.leads (status);
create index leads_found_idx    on public.leads (found_at desc);
create index leads_company_idx  on public.leads (company_id);
create index leads_source_idx   on public.leads (source_id);
create index leads_title_trgm   on public.leads using gin (lower(title) extensions.gin_trgm_ops);

-- Поля, которые защищаются от агента после ручной правки
create or replace function public.lead_lockable_fields() returns text[] language sql immutable as $$
  select array['company_id','poster_type','title','original_text','url','source_id','country',
               'direction','format','budget_amount','budget_currency','budget_period','published_at',
               'score','score_reason','portfolio_pages','draft_en','notes','status']
$$;

create or replace function public.leads_before_write() returns trigger
language plpgsql set search_path = public, extensions as $$
declare
  v_agent boolean := public.is_agent();
  n jsonb; o jsonb; f text;
begin
  new.url_norm := public.normalize_url(new.url);

  if tg_op = 'INSERT' then
    if v_agent then
      if new.status = 'sent' then
        raise exception 'Агенту нельзя ставить статус «отправлено»' using errcode = '42501';
      end if;
      if new.status not in ('found','draft','not_fit') then new.status := 'found'; end if;
      new.human_locked := '{}';
      new.sent_at := null;
    end if;
    if new.status = 'found' and coalesce(trim(new.draft_en),'') <> '' then new.status := 'draft'; end if;
    if new.status = 'sent' and new.sent_at is null then new.sent_at := now(); end if;
    -- Похожая заявка той же компании → возможный дубль
    if new.possible_duplicate_of is null and new.company_id is not null then
      select l.id into new.possible_duplicate_of
      from public.leads l
      where l.company_id = new.company_id
        and similarity(lower(l.title), lower(new.title)) >= 0.45
      order by similarity(lower(l.title), lower(new.title)) desc, l.found_at
      limit 1;
    end if;
    return new;
  end if;

  -- UPDATE
  if v_agent then
    if new.status = 'sent' and old.status is distinct from 'sent' then
      raise exception 'Агенту нельзя ставить статус «отправлено»' using errcode = '42501';
    end if;
    n := to_jsonb(new); o := to_jsonb(old);
    -- то, что правил человек, остаётся как было
    foreach f in array old.human_locked loop
      n := jsonb_set(n, array[f], coalesce(o->f, 'null'::jsonb));
    end loop;
    -- агент двигает статус только между «найдено», «черновик», «не подходит»
    if (n->>'status') is distinct from old.status
       and not (old.status in ('found','draft') and (n->>'status') in ('found','draft','not_fit')) then
      n := jsonb_set(n, '{status}', o->'status');
    end if;
    n := jsonb_set(n, '{human_locked}', o->'human_locked');
    n := jsonb_set(n, '{sent_at}', coalesce(o->'sent_at', 'null'::jsonb));
    n := jsonb_set(n, '{created_by}', o->'created_by');
    new := jsonb_populate_record(new, n);
  elsif auth.uid() is not null and coalesce(current_setting('orvely.system', true), '') <> 'on' then
    n := to_jsonb(new); o := to_jsonb(old);
    foreach f in array public.lead_lockable_fields() loop
      if (n->f) is distinct from (o->f) and not (f = any(new.human_locked)) then
        new.human_locked := array_append(new.human_locked, f);
      end if;
    end loop;
  end if;

  if old.status = 'found' and new.status = 'found'
     and coalesce(trim(new.draft_en),'') <> '' and new.draft_en is distinct from old.draft_en then
    new.status := 'draft';
  end if;
  if new.status = 'sent' and old.status is distinct from 'sent' and new.sent_at is null then
    new.sent_at := now();
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger leads_before_write before insert or update on public.leads
  for each row execute function public.leads_before_write();

-- ---------------------------------------------------------------------
-- 5. Переписка и история изменений
-- ---------------------------------------------------------------------
create table public.messages (
  id          uuid primary key default gen_random_uuid(),
  lead_id     uuid not null references public.leads(id) on delete cascade,
  direction   text not null check (direction in ('in','out')),   -- in = ответ клиента, out = наш отклик
  body        text not null check (length(trim(body)) > 0),
  sender      text,
  received_at timestamptz not null default now(),
  is_read     boolean not null default false,
  created_by  text not null default public.current_actor(),
  created_at  timestamptz not null default now()
);
create index messages_lead_idx on public.messages (lead_id, received_at);
create index messages_inbox_idx on public.messages (direction, is_read, received_at desc);
-- один и тот же ответ клиента не попадёт дважды
create unique index messages_in_uniq on public.messages (lead_id, md5(body)) where direction = 'in';

create table public.lead_events (
  id        bigint generated always as identity primary key,
  lead_id   uuid not null references public.leads(id) on delete cascade,
  at        timestamptz not null default now(),
  actor     text not null,
  kind      text not null,        -- created / update / status / reply / sent
  field     text,
  old_value text,
  new_value text,
  summary   text
);
create index lead_events_lead_idx on public.lead_events (lead_id, at desc);

create or replace function public.leads_after_write() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_actor text := public.current_actor();
  n jsonb; o jsonb; f text;
begin
  if tg_op = 'INSERT' then
    insert into public.lead_events (lead_id, actor, kind, summary)
    values (new.id, v_actor, 'created', 'Заявка добавлена');
    return null;
  end if;
  n := to_jsonb(new); o := to_jsonb(old);
  foreach f in array public.lead_lockable_fields() loop
    if (n->f) is distinct from (o->f) then
      insert into public.lead_events (lead_id, actor, kind, field, old_value, new_value)
      values (new.id, v_actor, case when f = 'status' then 'status' else 'update' end, f,
              left(o->>f, 500), left(n->>f, 500));
    end if;
  end loop;
  -- человек отметил «отправлено» → сохраняем текст отклика в переписку
  if new.status = 'sent' and old.status is distinct from 'sent' and coalesce(trim(new.draft_en),'') <> '' then
    insert into public.messages (lead_id, direction, body, sender, received_at, is_read)
    values (new.id, 'out', new.draft_en, v_actor, now(), true);
  end if;
  return null;
end $$;
create trigger leads_after_write after insert or update on public.leads
  for each row execute function public.leads_after_write();

create or replace function public.messages_before_insert() returns trigger
language plpgsql as $$
begin
  if public.is_agent() and new.direction <> 'in' then
    raise exception 'Агент может добавлять только ответы клиентов' using errcode = '42501';
  end if;
  if new.direction = 'out' then new.is_read := true; end if;
  return new;
end $$;
create trigger messages_before_insert before insert on public.messages
  for each row execute function public.messages_before_insert();

create or replace function public.messages_after_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.direction = 'in' then
    insert into public.lead_events (lead_id, actor, kind, summary)
    values (new.lead_id, public.current_actor(), 'reply',
            'Ответ клиента' || coalesce(' от ' || nullif(new.sender,''), ''));
    perform set_config('orvely.system', 'on', true);
    update public.leads set status = 'replied'
      where id = new.lead_id and status in ('found','draft','sent');
    perform set_config('orvely.system', 'off', true);
  end if;
  return null;
end $$;
create trigger messages_after_insert after insert on public.messages
  for each row execute function public.messages_after_insert();

-- Агенту нельзя удалять ничего
create or replace function public.block_agent_delete() returns trigger language plpgsql as $$
begin
  if public.is_agent() then
    raise exception 'Агенту запрещено удалять данные' using errcode = '42501';
  end if;
  return old;
end $$;
create trigger no_agent_delete before delete on public.leads     for each row execute function public.block_agent_delete();
create trigger no_agent_delete before delete on public.messages  for each row execute function public.block_agent_delete();
create trigger no_agent_delete before delete on public.companies for each row execute function public.block_agent_delete();
create trigger no_agent_delete before delete on public.sources   for each row execute function public.block_agent_delete();
create trigger no_agent_delete before delete on public.lead_events for each row execute function public.block_agent_delete();

-- ---------------------------------------------------------------------
-- 6. Представления для экранов
-- ---------------------------------------------------------------------
create view public.lead_view with (security_invoker = on) as
select l.*,
  c.name  as company_name,
  s.name  as source_name,
  (select count(*) from public.messages m where m.lead_id = l.id and m.direction = 'in')                    as replies_count,
  (select count(*) from public.messages m where m.lead_id = l.id and m.direction = 'in' and not m.is_read) as unread_count,
  (select max(l2.sent_at) from public.leads l2
     where l2.company_id = l.company_id and l2.id <> l.id and l2.sent_at is not null)                      as company_contacted_at
from public.leads l
left join public.companies c on c.id = l.company_id
left join public.sources   s on s.id = l.source_id;

create view public.company_stats with (security_invoker = on) as
select c.*,
  count(l.id)                                                   as leads_count,
  count(l.sent_at)                                              as sent_count,
  count(*) filter (where exists (select 1 from public.messages m where m.lead_id = l.id and m.direction='in')) as replied_count,
  max(l.sent_at)                                                as last_sent_at,
  max(l.found_at)                                               as last_found_at
from public.companies c
left join public.leads l on l.company_id = c.id
group by c.id;

create view public.source_stats with (security_invoker = on) as
select s.*,
  count(l.id)                                                   as found_count,
  count(l.sent_at)                                              as sent_count,
  count(*) filter (where exists (select 1 from public.messages m where m.lead_id = l.id and m.direction='in')) as replied_count,
  count(*) filter (where l.status = 'in_work')                  as in_work_count,
  round(avg(l.score), 1)                                        as avg_score
from public.sources s
left join public.leads l on l.source_id = s.id
group by s.id;

-- Счётчики для фильтров и полосы статусов
create or replace function public.lead_facets() returns jsonb
language sql stable security invoker set search_path = public as $$
  select jsonb_build_object(
    'total',     (select count(*) from leads),
    'status',    (select coalesce(jsonb_object_agg(k, n), '{}') from (select status k, count(*) n from leads group by 1) t),
    'source',    (select coalesce(jsonb_object_agg(k, n), '{}') from (select coalesce(source_id::text,'none') k, count(*) n from leads group by 1) t),
    'direction', (select coalesce(jsonb_object_agg(k, n), '{}') from (select coalesce(direction,'none') k, count(*) n from leads group by 1) t),
    'country',   (select coalesce(jsonb_object_agg(k, n), '{}') from (select coalesce(nullif(country,''),'none') k, count(*) n from leads group by 1) t),
    'format',    (select coalesce(jsonb_object_agg(k, n), '{}') from (select coalesce(format,'none') k, count(*) n from leads group by 1) t),
    'unread',    (select count(*) from messages where direction = 'in' and not is_read)
  )
$$;

-- ---------------------------------------------------------------------
-- 7. Общие помощники (компания / источник по имени)
-- ---------------------------------------------------------------------
create or replace function public.ensure_company(p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not (public.is_agent() or public.is_member()) then raise exception 'Нет доступа' using errcode='42501'; end if;
  if coalesce(trim(p_name),'') = '' then return null; end if;
  select id into v_id from public.companies where name_norm = public.normalize_company(p_name);
  if v_id is null then
    insert into public.companies (name, name_norm) values (trim(p_name), public.normalize_company(p_name))
    on conflict (name_norm) do update set name = public.companies.name
    returning id into v_id;
  end if;
  return v_id;
end $$;

create or replace function public.ensure_source(p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not (public.is_agent() or public.is_member()) then raise exception 'Нет доступа' using errcode='42501'; end if;
  if coalesce(trim(p_name),'') = '' then return null; end if;
  select id into v_id from public.sources where lower(trim(name)) = lower(trim(p_name));
  if v_id is null then
    insert into public.sources (name, notes) values (trim(p_name), 'Добавлен агентом автоматически')
    on conflict ((lower(trim(name)))) do update set name = public.sources.name
    returning id into v_id;
  end if;
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- 8. Функции для агента (вызываются только из Edge Function)
-- ---------------------------------------------------------------------
-- Превращает присланный агентом JSON в строку leads (только переданные поля)
create or replace function public._agent_patch(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r jsonb := '{}';
  k text;
  allowed text[] := array['poster_type','title','original_text','url','country','direction','format',
                          'budget_amount','budget_currency','budget_period','published_at','found_at',
                          'score','score_reason','portfolio_pages','draft_en','notes','status'];
begin
  foreach k in array allowed loop
    if p ? k then r := r || jsonb_build_object(k, p->k); end if;
  end loop;
  if p ? 'company' then r := r || jsonb_build_object('company_id', public.ensure_company(p->>'company')); end if;
  if p ? 'source'  then r := r || jsonb_build_object('source_id',  public.ensure_source(p->>'source'));  end if;
  if (r->>'status') = 'sent' then
    raise exception 'Агенту нельзя ставить статус «отправлено»' using errcode = '42501';
  end if;
  if r ? 'status' and (r->>'status') not in ('found','draft','not_fit') then
    raise exception 'Агент может ставить только статусы found, draft, not_fit';
  end if;
  return r;
end $$;

create or replace function public._agent_apply(p_id uuid, r jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_old public.leads;
  v_new public.leads;
  v_skipped text[] := '{}';
  k text;
begin
  select * into v_old from public.leads where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Заявка не найдена'); end if;
  for k in select jsonb_object_keys(r) loop
    if k = any(v_old.human_locked) and (to_jsonb(v_old)->k) is distinct from (r->k) then
      v_skipped := array_append(v_skipped, k);
    end if;
  end loop;
  update public.leads l set
    company_id = x.company_id, poster_type = x.poster_type, title = x.title, original_text = x.original_text,
    url = x.url, source_id = x.source_id, country = x.country, direction = x.direction, format = x.format,
    budget_amount = x.budget_amount, budget_currency = x.budget_currency, budget_period = x.budget_period,
    published_at = x.published_at, score = x.score, score_reason = x.score_reason,
    portfolio_pages = x.portfolio_pages, draft_en = x.draft_en, notes = x.notes, status = x.status
  from jsonb_populate_record(null::public.leads, to_jsonb(v_old) || r) x
  where l.id = p_id
  returning l.* into v_new;
  return jsonb_build_object(
    'ok', true, 'id', p_id,
    'result', case when to_jsonb(v_new) - 'updated_at' = to_jsonb(v_old) - 'updated_at' then 'unchanged' else 'updated' end,
    'status', v_new.status,
    'skipped_fields', to_jsonb(v_skipped),
    'possible_duplicate_of', v_new.possible_duplicate_of);
end $$;

create or replace function public._agent_find(p jsonb) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select id from public.leads where id::text = p->>'id'),
    (select id from public.leads where url_norm = public.normalize_url(p->>'url') and public.normalize_url(p->>'url') is not null)
  )
$$;

-- Добавить одну заявку (или обновить существующую с той же ссылкой)
create or replace function public.agent_upsert_lead(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r jsonb; v_id uuid; v_dup uuid;
begin
  if not public.is_agent() then raise exception 'Только для агента' using errcode='42501'; end if;
  r := public._agent_patch(p);
  v_id := public._agent_find(jsonb_build_object('url', p->>'url'));
  if v_id is not null then
    return public._agent_apply(v_id, r - 'url');   -- ссылку не переписываем
  end if;
  if coalesce(trim(r->>'title'),'') = '' then
    return jsonb_build_object('ok', false, 'error', 'Поле title обязательно');
  end if;
  insert into public.leads (company_id, poster_type, title, original_text, url, source_id, country, direction, format,
                            budget_amount, budget_currency, budget_period, published_at, found_at, score, score_reason,
                            portfolio_pages, draft_en, notes, status)
  select x.company_id, x.poster_type, x.title, x.original_text, x.url, x.source_id, nullif(trim(x.country),''),
         x.direction, x.format, x.budget_amount, nullif(trim(x.budget_currency),''),
         coalesce(x.budget_period,'unspecified'), x.published_at, coalesce(x.found_at, now()),
         x.score, x.score_reason, coalesce(x.portfolio_pages,'{}'), x.draft_en, x.notes, coalesce(x.status,'found')
  from jsonb_populate_record(null::public.leads, r) x
  on conflict (url_norm) do nothing
  returning id, possible_duplicate_of into v_id, v_dup;
  if v_id is null then   -- параллельно добавили ту же ссылку
    return public._agent_apply(public._agent_find(jsonb_build_object('url', p->>'url')), r);
  end if;
  return jsonb_build_object('ok', true, 'id', v_id, 'result', 'created', 'skipped_fields', '[]'::jsonb,
                            'possible_duplicate_of', v_dup,
                            'status', (select status from public.leads where id = v_id));
end $$;

-- Пачка заявок: каждая обрабатывается отдельно, ошибка одной не ломает остальные
create or replace function public.agent_add_leads(p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare item jsonb; res jsonb := '[]'; one jsonb; i int := 0;
begin
  if not public.is_agent() then raise exception 'Только для агента' using errcode='42501'; end if;
  for item in select * from jsonb_array_elements(p_items) loop
    begin
      one := public.agent_upsert_lead(item);
    exception when others then
      one := jsonb_build_object('ok', false, 'error', sqlerrm);
    end;
    res := res || jsonb_build_array(one || jsonb_build_object('index', i, 'url', item->>'url'));
    i := i + 1;
  end loop;
  return res;
end $$;

-- Обновить существующую заявку (оценка, черновик, заметки и т.д.)
create or replace function public.agent_update_lead(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.is_agent() then raise exception 'Только для агента' using errcode='42501'; end if;
  v_id := public._agent_find(p);
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'Заявка не найдена (нужен id или url)'); end if;
  return public._agent_apply(v_id, public._agent_patch(p - 'id'));
end $$;

-- Проверить, есть ли уже заявка (по ссылке) и похожие (компания + название)
create or replace function public.agent_check(p_items jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare item jsonb; res jsonb := '[]'; v_id uuid; v_company uuid;
begin
  if not public.is_agent() then raise exception 'Только для агента' using errcode='42501'; end if;
  for item in select * from jsonb_array_elements(p_items) loop
    v_id := public._agent_find(jsonb_build_object('url', item->>'url'));
    select id into v_company from public.companies where name_norm = public.normalize_company(item->>'company');
    res := res || jsonb_build_array(jsonb_build_object(
      'url', item->>'url',
      'exists', v_id is not null,
      'id', v_id,
      'status', (select status from public.leads where id = v_id),
      'company_contacted', coalesce((select bool_or(sent_at is not null) from public.leads where company_id = v_company), false),
      'similar', coalesce((
        select jsonb_agg(jsonb_build_object('id', l.id, 'title', l.title, 'status', l.status, 'url', l.url))
        from public.leads l
        where v_company is not null and l.company_id = v_company and l.id is distinct from v_id
          and coalesce(item->>'title','') <> ''
          and similarity(lower(l.title), lower(item->>'title')) >= 0.45), '[]'::jsonb)
    ));
  end loop;
  return res;
end $$;

-- Добавить ответ клиента (текст в оригинале)
create or replace function public.agent_add_reply(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_lead uuid; v_id uuid;
begin
  if not public.is_agent() then raise exception 'Только для агента' using errcode='42501'; end if;
  v_lead := public._agent_find(p);
  if v_lead is null then return jsonb_build_object('ok', false, 'error', 'Заявка не найдена (нужен id или url)'); end if;
  if coalesce(trim(p->>'body'),'') = '' then return jsonb_build_object('ok', false, 'error', 'Поле body обязательно'); end if;
  insert into public.messages (lead_id, direction, body, sender, received_at)
  values (v_lead, 'in', p->>'body', p->>'sender', coalesce((p->>'received_at')::timestamptz, now()))
  on conflict (lead_id, md5(body)) where direction = 'in' do nothing
  returning id into v_id;
  return jsonb_build_object('ok', true, 'lead_id', v_lead, 'message_id', v_id,
                            'result', case when v_id is null then 'duplicate' else 'created' end);
end $$;

create or replace function public.agent_sources() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('name', name, 'url', url, 'active', active) order by name), '[]')
  from public.sources where public.is_agent()
$$;

-- ---------------------------------------------------------------------
-- 9. Права доступа (RLS): данные видят только подтверждённые участники
-- ---------------------------------------------------------------------
alter table public.members     enable row level security;
alter table public.sources     enable row level security;
alter table public.companies   enable row level security;
alter table public.leads       enable row level security;
alter table public.messages    enable row level security;
alter table public.lead_events enable row level security;

create policy members_select on public.members for select to authenticated
  using (user_id = auth.uid() or public.is_member());
create policy members_update on public.members for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy members_delete on public.members for delete to authenticated
  using (public.is_admin() and user_id <> auth.uid());

do $$
declare t text;
begin
  foreach t in array array['sources','companies','leads','messages'] loop
    execute format('create policy %1$s_select on public.%1$s for select to authenticated using (public.is_member())', t);
    execute format('create policy %1$s_insert on public.%1$s for insert to authenticated with check (public.is_member())', t);
    execute format('create policy %1$s_update on public.%1$s for update to authenticated using (public.is_member()) with check (public.is_member())', t);
    execute format('create policy %1$s_delete on public.%1$s for delete to authenticated using (public.is_member())', t);
  end loop;
end $$;
create policy lead_events_select on public.lead_events for select to authenticated using (public.is_member());

-- Функции агента — только для сервисного ключа (Edge Function)
revoke execute on function public.agent_upsert_lead(jsonb), public.agent_add_leads(jsonb),
  public.agent_update_lead(jsonb), public.agent_check(jsonb), public.agent_add_reply(jsonb),
  public.agent_sources(), public._agent_patch(jsonb), public._agent_apply(uuid, jsonb), public._agent_find(jsonb)
  from public, anon, authenticated;
grant execute on function public.agent_upsert_lead(jsonb), public.agent_add_leads(jsonb),
  public.agent_update_lead(jsonb), public.agent_check(jsonb), public.agent_add_reply(jsonb),
  public.agent_sources() to service_role;
revoke execute on function public.ensure_company(text), public.ensure_source(text), public.lead_facets() from public, anon;
revoke all on public.lead_events from anon, authenticated;
grant select on public.lead_events to authenticated;
revoke all on public.members from anon;
revoke insert on public.members from authenticated;

-- ---------------------------------------------------------------------
-- 10. Стартовый список источников (меняется в панели, на экране «Источники»)
-- ---------------------------------------------------------------------
insert into public.sources (name, url) values
  ('Upwork',      'https://www.upwork.com'),
  ('LinkedIn',    'https://www.linkedin.com/jobs'),
  ('Behance Jobs','https://www.behance.net/joblist'),
  ('Dribbble Jobs','https://dribbble.com/jobs'),
  ('Contra',      'https://contra.com')
on conflict do nothing;


-- ---------------------------------------------------------------------
-- 11. Вход без подтверждений, но только для почт из списка (экран «Команда»)
-- ---------------------------------------------------------------------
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
