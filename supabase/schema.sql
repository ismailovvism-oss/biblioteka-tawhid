-- supabase/schema.sql — схема бэкенда «Библиотеки Таухид» (слой L5).
-- Аккаунты, приватные/платные книги, права доступа, подписки. Дизайн — BACKEND.md.
--
-- Применение: Supabase → SQL Editor → вставить целиком → Run. Идемпотентно, можно
-- перезапускать. Безопасность живёт здесь, в RLS-политиках, а не в UI приложения.
--
-- Порядок важен: сначала создаются рабочие таблицы (books/entitlements/subscriptions),
-- бакет и политики; хрупкий триггер на auth.users идёт ПОСЛЕДНИМ и обёрнут в перехват
-- ошибки — если у роли нет прав на auth.users, он молча пропускается и не рушит скрипт
-- (профиль тогда просто не заводится автоматически — для MVP это неважно).

-- ── Каталог непубличных книг ─────────────────────────────────────────────────
-- Публичные книги остаются в статическом books/index.json и здесь НЕ дублируются.
create table if not exists public.books (
  id           text primary key,            -- = bookId Контракта
  owner        uuid not null references auth.users(id) on delete cascade,
  visibility   text not null check (visibility in ('private','paid')),
  meta         jsonb not null,              -- запись реестра (title, category, langs, …)
  storage_base text not null,               -- префикс в бакете, напр. 'my-book/'
  created_at   timestamptz not null default now()
);

-- ── Права доступа ────────────────────────────────────────────────────────────
-- «есть непросроченная строка» = право читать книгу. Твои приватные книги — source='owner'.
create table if not exists public.entitlements (
  user_id    uuid not null references auth.users(id) on delete cascade,
  book_id    text not null references public.books(id) on delete cascade,
  source     text not null check (source in ('owner','subscription','purchase','grant')),
  expires_at timestamptz,                    -- null = бессрочно
  created_at timestamptz not null default now(),
  primary key (user_id, book_id, source)
);

-- ── Книга открыта человеку по почте (30.11.2026) ─────────────────────────────
-- Владелец вписывает почту — и человек, войдя под ней (Google), видит книгу у себя на полке.
-- Заводить ему аккаунт заранее не нужно: право привязано к почте, а не к id пользователя.
-- Почту берём из токена входа (auth.jwt()->>'email'): у Google она подтверждена.
create table if not exists public.book_access (
  book_id    text not null references public.books(id) on delete cascade,
  email      text not null check (email = lower(email) and email like '%_@_%'),
  granted_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (book_id, email)
);

-- Проверки — security definer: политика books смотрит в book_access, а политика book_access —
-- в books; через обычные подзапросы это была бы бесконечная рекурсия политик.
create or replace function public.book_open_to_me(p_book text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.book_access a
    where a.book_id = p_book and a.email = lower(coalesce(auth.jwt() ->> 'email', ''))
  )
$$;
create or replace function public.is_book_owner(p_book text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.books b where b.id = p_book and b.owner = auth.uid())
$$;
-- book_open_to_me зовут политики books и бакета, а их читает и аноним: без права на вызов его
-- запрос упал бы «permission denied» вместо пустого ответа. Для анонима почты нет — ответ false.
revoke all on function public.book_open_to_me(text), public.is_book_owner(text) from public, anon;
grant execute on function public.book_open_to_me(text) to anon, authenticated;
grant execute on function public.is_book_owner(text) to authenticated;

-- ── Подписки (фаза 3; сейчас только схема, наполняется вебхуком под service_role) ────
create table if not exists public.subscriptions (
  user_id      uuid not null references auth.users(id) on delete cascade,
  plan         text not null,
  status       text not null,                -- active | past_due | canceled | …
  period_end   timestamptz,
  provider     text,                          -- stripe | paddle | lemonsqueezy | …
  provider_ref text,                          -- id подписки у провайдера
  updated_at   timestamptz not null default now(),
  primary key (user_id, plan)
);

-- ── Профили (1:1 к auth.users; необязательно для MVP) ─────────────────────────
create table if not exists public.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  created_at   timestamptz not null default now()
);

-- ── RLS ──────────────────────────────────────────────────────────────────────
alter table public.books         enable row level security;
alter table public.entitlements  enable row level security;
alter table public.subscriptions enable row level security;
alter table public.profiles      enable row level security;
alter table public.book_access   enable row level security;

-- книга видна владельцу, тому, у кого есть непросроченное право, и тому, кому её открыли по почте
drop policy if exists books_visible on public.books;
create policy books_visible on public.books for select using (
  owner = auth.uid()
  or exists (
    select 1 from public.entitlements e
    where e.book_id = books.id and e.user_id = auth.uid()
      and (e.expires_at is null or e.expires_at > now())
  )
  or public.book_open_to_me(books.id)
);

-- кому открыта книга, видит и правит только её владелец
revoke all on public.book_access from anon, authenticated;
grant select, insert, delete on public.book_access to authenticated;
drop policy if exists book_access_owner on public.book_access;
create policy book_access_owner on public.book_access
  for all using (public.is_book_owner(book_id))
  with check (public.is_book_owner(book_id) and granted_by = auth.uid());

-- свои права читаю; выдаёт/меняет их сервер (service_role обходит RLS)
drop policy if exists ent_self_read on public.entitlements;
create policy ent_self_read on public.entitlements for select using (user_id = auth.uid());

-- свою подписку читаю; пишет только сервер (вебхук под service_role)
drop policy if exists sub_self_read on public.subscriptions;
create policy sub_self_read on public.subscriptions for select using (user_id = auth.uid());

-- профиль: свой читаю и правлю
drop policy if exists profiles_self on public.profiles;
create policy profiles_self on public.profiles
  for all using (id = auth.uid()) with check (id = auth.uid());

-- ── Storage: приватный бакет содержимого приватных/платных книг ───────────────
insert into storage.buckets (id, name, public)
values ('book-content', 'book-content', false)
on conflict (id) do nothing;

-- читать объект можно, если его префикс принадлежит книге, на которую есть право
drop policy if exists content_read on storage.objects;
create policy content_read on storage.objects for select using (
  bucket_id = 'book-content'
  and exists (
    select 1 from public.books b
    where name like b.storage_base || '%'
      and (
        b.owner = auth.uid()
        or exists (
          select 1 from public.entitlements e
          where e.book_id = b.id and e.user_id = auth.uid()
            and (e.expires_at is null or e.expires_at > now())
        )
        or public.book_open_to_me(b.id)
      )
  )
);
-- Запись/изменение в бакете — только сервер (service_role, обходит RLS): заливка книг
-- идёт через tools/upload-private.js. Клиентских insert/update/delete-политик намеренно нет.

-- ── Автозаведение профиля (хрупкая часть — в самом конце, с перехватом ошибки) ──
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id) values (new.id) on conflict do nothing;
  return new;
end $$;

do $$
begin
  drop trigger if exists on_auth_user_created on auth.users;
  create trigger on_auth_user_created
    after insert on auth.users
    for each row execute function public.handle_new_user();
exception when others then
  raise notice 'Триггер on auth.users не создан (%): профиль будет заводиться приложением при входе. Остальная схема применена.', sqlerrm;
end $$;
