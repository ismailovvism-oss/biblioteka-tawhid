-- supabase/zametki.sql — заметки читателя в аккаунте, «Отправить автору», ответы,
-- блокировка, место чтения и сборники (30.11.2026). Замысел — BACKEND.md, «Заметки в аккаунте».
--
-- Применение: Supabase → SQL Editor → вставить файл целиком → Run. Можно перезапускать.
-- Прежде этого файла — свежий supabase/schema.sql (там открытие книги по почте).
-- В ответе внизу должна стоять ВАША почта: это аккаунт, которому приходят заметки читателей.
--
-- Кто что видит (всё решают политики ниже, а не читалка):
--   • свои пометки, сборники и место чтения — только сам читатель;
--   • заметку с галочкой «Отправить автору» — ещё и редактор этой книги (хозяин — все книги);
--   • ответ редактора («принято / отклонено» + текст) — редактор и сам читатель;
--   • список заблокированных — только редакторы.
-- Лимиты (держит база, не читалка): 20 отправленных автору заметок в сутки, отправленная
-- заметка до 2000 знаков (своя, для себя, — длиннее можно), не больше 20 000 пометок у читателя. Заблокированный ведёт свои заметки, но поделиться не может.

-- ── Редакторы: кому приходят поделённые заметки ──────────────────────────────
-- book_id = '*' — все книги библиотеки (хозяин); иначе id одной книги.
create table if not exists public.note_editors (
  user_id uuid not null references auth.users(id) on delete cascade,
  book_id text not null default '*',
  created_at timestamptz not null default now(),
  primary key (user_id, book_id)
);

-- редактор ли вошедший для этой книги. security definer: зовётся из политик других таблиц,
-- и проверка не должна зависеть от их собственных политик.
create or replace function public.is_note_editor(p_book text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.note_editors e
    where e.user_id = auth.uid() and (e.book_id = '*' or e.book_id = p_book)
  )
$$;
create or replace function public.is_any_note_editor()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.note_editors e where e.user_id = auth.uid())
$$;
-- редактор всех книг (хозяин): только он блокирует читателей — блокировка действует на всю библиотеку
create or replace function public.is_owner_editor()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.note_editors e where e.user_id = auth.uid() and e.book_id = '*')
$$;

-- ── Заблокированные читатели ─────────────────────────────────────────────────
create table if not exists public.note_blocked (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  email      text,                              -- снимок на момент блокировки: показать в списке
  name       text,
  blocked_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- ── Пометки читателя ─────────────────────────────────────────────────────────
-- Одна строка = одна пометка из settings.marks[book] (закладка, выделение, заметка).
-- data — сама запись пометки, как в читалке; shared вынесен наружу ради политик.
-- Удалённая пометка остаётся строкой с deleted = true: так об удалении узнают другие устройства.
create table if not exists public.user_marks (
  user_id      uuid    not null references auth.users(id) on delete cascade,
  book_id      text    not null,
  mark_id      text    not null,
  data         jsonb   not null default '{}'::jsonb,
  shared       boolean not null default false,
  shared_at    timestamptz,                     -- когда впервые отправлена автору (для лимита в сутки)
  edited       bigint  not null default 0,      -- версия: мс по часам устройства, новее — больше
  deleted      boolean not null default false,
  author_email text,                            -- из входа (Google): чтобы редактор знал, кто пишет
  author_name  text,
  updated_at   timestamptz not null default now(),
  primary key (user_id, book_id, mark_id)
);
create index if not exists user_marks_pull   on public.user_marks (user_id, updated_at);
create index if not exists user_marks_shared on public.user_marks (book_id, updated_at) where shared and not deleted;

-- ── Ответ редактора на поделённую заметку ────────────────────────────────────
create table if not exists public.mark_reviews (
  user_id    uuid not null,
  book_id    text not null,
  mark_id    text not null,
  status     text not null default 'accepted' check (status in ('accepted','rejected')),
  reply      text check (reply is null or char_length(reply) <= 2000),
  reviewer   uuid default auth.uid() references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (user_id, book_id, mark_id),
  foreign key (user_id, book_id, mark_id)
    references public.user_marks (user_id, book_id, mark_id) on delete cascade
);
create index if not exists mark_reviews_pull on public.mark_reviews (user_id, updated_at);

-- ── Сборники и место чтения: одна строка на читателя ─────────────────────────
-- data = { last: { <книга>: {chapter, sector, page, ts, pct, done} }, collections: [...], collTombs: {...} }
-- Сводит устройства сама читалка (по ts у места и у сборника); база хранит последнее слитое.
create table if not exists public.user_state (
  user_id    uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  data       jsonb not null default '{}'::jsonb check (pg_column_size(data) < 2000000),
  updated_at timestamptz not null default now()
);

create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists user_state_touch on public.user_state;
create trigger user_state_touch before insert or update on public.user_state
  for each row execute function public.touch_updated_at();
drop trigger if exists mark_reviews_touch on public.mark_reviews;
create trigger mark_reviews_touch before insert or update on public.mark_reviews
  for each row execute function public.touch_updated_at();

-- ── Проверки для политик (после таблиц: тело SQL-функции проверяется при создании) ──
-- заблокирован ли читатель. security definer: список видит только хозяин, а проверять его
-- политике заметок нужно и для редактора одной книги
create or replace function public.is_note_blocked(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.note_blocked b where b.user_id = p_user)
$$;
-- ответить можно только на отправленную автору, не удалённую заметку
create or replace function public.mark_is_shared(p_user uuid, p_book text, p_mark text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.user_marks m
                 where m.user_id = p_user and m.book_id = p_book and m.mark_id = p_mark
                   and m.shared and not m.deleted)
$$;

-- ── Права и политики ─────────────────────────────────────────────────────────
alter table public.note_editors enable row level security;
alter table public.note_blocked enable row level security;
alter table public.user_marks   enable row level security;
alter table public.mark_reviews enable row level security;
alter table public.user_state   enable row level security;

-- Supabase раздаёт anon и authenticated все права на новые таблицы — снимаем и выдаём нужное.
revoke all on public.note_editors, public.note_blocked, public.user_marks,
              public.mark_reviews, public.user_state from anon, authenticated;
grant select                         on public.note_editors to authenticated;
grant select, insert, delete         on public.note_blocked to authenticated;
grant select                         on public.user_marks   to authenticated;   -- пишет только marks_push
grant select, insert, update, delete on public.mark_reviews to authenticated;
grant select, insert, update         on public.user_state   to authenticated;

drop policy if exists note_editors_self on public.note_editors;
create policy note_editors_self on public.note_editors for select using (user_id = auth.uid());

drop policy if exists note_blocked_editors on public.note_blocked;
create policy note_blocked_editors on public.note_blocked
  for all using (public.is_owner_editor())
  with check (public.is_owner_editor() and blocked_by = auth.uid() and user_id <> auth.uid());

-- своё — всегда; чужое — только поделённое, не удалённое, по книге, где ты редактор,
-- и не от заблокированного
drop policy if exists user_marks_read on public.user_marks;
create policy user_marks_read on public.user_marks for select using (
  user_id = auth.uid()
  or (shared and not deleted and public.is_note_editor(book_id) and not public.is_note_blocked(user_id))
);

drop policy if exists mark_reviews_read on public.mark_reviews;
create policy mark_reviews_read on public.mark_reviews for select using (
  user_id = auth.uid() or public.is_note_editor(book_id)
);
drop policy if exists mark_reviews_write on public.mark_reviews;
create policy mark_reviews_write on public.mark_reviews for insert with check (
  public.is_note_editor(book_id) and reviewer = auth.uid() and public.mark_is_shared(user_id, book_id, mark_id)
);
drop policy if exists mark_reviews_update on public.mark_reviews;
create policy mark_reviews_update on public.mark_reviews for update
  using (public.is_note_editor(book_id))
  with check (public.is_note_editor(book_id) and reviewer = auth.uid() and public.mark_is_shared(user_id, book_id, mark_id));
drop policy if exists mark_reviews_delete on public.mark_reviews;
create policy mark_reviews_delete on public.mark_reviews for delete using (public.is_note_editor(book_id));

drop policy if exists user_state_self on public.user_state;
create policy user_state_self on public.user_state
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ── Запись пометок: одна функция, в ней же лимиты ────────────────────────────
-- p_rows: [{ book, id, edited, deleted, data }]. Строка записывается, только если её версия
-- (edited) новее той, что уже лежит: устройство, долго бывшее без сети, не затрёт свежую правку.
-- Ответ: [{ book, id, status: ok|stale|error, refused?: blocked|limit_shared|note_too_long, error? }].
-- Ошибка одной строки не роняет остальные: синхронизация не должна вставать из-за одной заметки.
create or replace function public.marks_push(p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me       uuid := auth.uid();
  v_email  text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_name   text := left(coalesce(auth.jwt() -> 'user_metadata' ->> 'full_name',
                                 auth.jwt() -> 'user_metadata' ->> 'name', ''), 120);
  blocked  boolean;
  r        jsonb;
  res      jsonb := '[]'::jsonb;
  v_book   text; v_id text; v_ed bigint; v_del boolean; v_data jsonb;
  v_shared boolean; refused text;
  cur      public.user_marks%rowtype;
  have     boolean;
  n        integer;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then return res; end if;
  if jsonb_array_length(p_rows) > 500 then raise exception 'too_many_rows'; end if;
  blocked := exists (select 1 from public.note_blocked b where b.user_id = me);

  for r in select value from jsonb_array_elements(p_rows) loop
    v_book := r ->> 'book';
    v_id   := r ->> 'id';
    if jsonb_typeof(r) <> 'object'
       or v_book is null or v_book !~ '^[A-Za-z0-9_-]{1,80}$'
       or v_id   is null or v_id   !~ '^[A-Za-z0-9_-]{1,40}$'
       or coalesce(r ->> 'edited', '') !~ '^[0-9]{1,15}$' then
      res := res || jsonb_build_object('book', v_book, 'id', v_id, 'status', 'error', 'error', 'bad_row');
      continue;
    end if;
    v_ed   := (r ->> 'edited')::bigint;
    v_del  := coalesce(r -> 'deleted', 'false'::jsonb) = 'true'::jsonb;
    v_data := case when v_del then '{}'::jsonb else coalesce(r -> 'data', '{}'::jsonb) end;
    if jsonb_typeof(v_data) <> 'object' or pg_column_size(v_data) > 64000 then
      res := res || jsonb_build_object('book', v_book, 'id', v_id, 'status', 'error', 'error', 'too_big');
      continue;
    end if;
    v_shared := not v_del and coalesce(v_data -> 'shared', 'false'::jsonb) = 'true'::jsonb;

    select * into cur from public.user_marks
      where user_id = me and book_id = v_book and mark_id = v_id;
    have := found;
    if have and cur.edited >= v_ed then
      res := res || jsonb_build_object('book', v_book, 'id', v_id, 'status', 'stale');
      continue;
    end if;
    -- удаление того, чего в аккаунте нет, — записывать нечего (иначе надгробиями можно
    -- раздувать таблицу без всякого лимита)
    if not have and v_del then
      res := res || jsonb_build_object('book', v_book, 'id', v_id, 'status', 'ok');
      continue;
    end if;
    -- новая пометка или возвращённая из удалённых — под общий потолок
    if not v_del and (not have or cur.deleted) then
      select count(*) into n from public.user_marks where user_id = me and not deleted;
      if n >= 20000 then
        res := res || jsonb_build_object('book', v_book, 'id', v_id, 'status', 'error', 'error', 'limit_total');
        continue;
      end if;
    end if;

    -- впервые отправлена автору: проверить блокировку и лимит в сутки. Счёт — по shared_at,
    -- который при снятии галочки не стирается: «отправил-убрал-отправил» лимит не обходит.
    refused := null;
    -- автору уходит заметка до 2000 знаков; длиннее — сохраняется, но не отправляется
    if v_shared and char_length(coalesce(v_data ->> 'note', '')) > 2000 then
      v_shared := false; refused := 'note_too_long';
    elsif v_shared and not (have and cur.shared) then
      if blocked then
        v_shared := false; refused := 'blocked';
      elsif not (have and cur.shared_at is not null) then
        select count(*) into n from public.user_marks
          where user_id = me and shared_at > now() - interval '1 day';
        if n >= 20 then v_shared := false; refused := 'limit_shared'; end if;
      end if;
    end if;
    if refused is not null then v_data := v_data || jsonb_build_object('shared', false); end if;

    insert into public.user_marks as t
      (user_id, book_id, mark_id, data, shared, shared_at, edited, deleted,
       author_email, author_name, updated_at)
    values (me, v_book, v_id, v_data, v_shared,
            case when v_shared then now() end, v_ed, v_del,
            nullif(v_email, ''), nullif(v_name, ''), now())
    on conflict (user_id, book_id, mark_id) do update set
      data = excluded.data, shared = excluded.shared,
      shared_at = coalesce(t.shared_at, excluded.shared_at),
      edited = excluded.edited, deleted = excluded.deleted,
      author_email = coalesce(excluded.author_email, t.author_email),
      author_name  = coalesce(excluded.author_name,  t.author_name),
      updated_at = now();

    -- элемент собираем целиком и только потом кладём в массив: «массив || объект || объект»
    -- добавил бы отказ отдельным элементом, и читалка его не увидела бы
    res := res || jsonb_build_array(jsonb_build_object('book', v_book, 'id', v_id, 'status', 'ok')
               || case when refused is null then '{}'::jsonb else jsonb_build_object('refused', refused) end);
  end loop;
  return res;
end $$;

revoke all on function public.marks_push(jsonb) from public, anon, authenticated;
grant execute on function public.marks_push(jsonb) to authenticated;
revoke all on function public.is_note_editor(text), public.is_any_note_editor(), public.is_owner_editor(),
              public.mark_is_shared(uuid, text, text), public.is_note_blocked(uuid) from public, anon;
grant execute on function public.is_note_editor(text), public.is_any_note_editor(), public.is_owner_editor(),
              public.mark_is_shared(uuid, text, text), public.is_note_blocked(uuid) to authenticated;

-- ── Хозяин — редактор всех книг ──────────────────────────────────────────────
-- Тот же, кто видит статистику (stat_admins). «Самого первого аккаунта» здесь нет намеренно:
-- регистрация открыта, и первым мог оказаться посторонний. Только пока список пуст:
-- повторный запуск никого не добавит и не вернёт убранного.
-- Внизу пусто или не ваша почта — выполните отдельно (подставив адрес):
--   delete from public.note_editors;
--   insert into public.note_editors (user_id, book_id) select id, '*' from auth.users where email = 'ваша@почта';
do $$
begin
  if exists (select 1 from public.note_editors) then return; end if;
  if to_regclass('public.stat_admins') is not null then
    execute 'insert into public.note_editors (user_id, book_id)
             select user_id, ''*'' from public.stat_admins order by user_id limit 1';
  end if;
end $$;

select coalesce((select string_agg(u.email || ' (' || e.book_id || ')', ', ')
                 from public.note_editors e join auth.users u on u.id = e.user_id),
                'НИКОМУ — впишите свою почту: insert into public.note_editors (user_id, book_id) select id, ''*'' from auth.users where email = ''ваша@почта'';')
  as "заметки читателей приходят";
