# supabase/ — бэкенд (слой L5)

Файлы бэкенда «Библиотеки Таухид»: аккаунты, приватные/платные книги, подписки.
Проектное обоснование и модель — в `../BACKEND.md`.

| Файл | Что |
|---|---|
| `schema.sql` | Миграция: таблицы, RLS-политики, приватный Storage-бакет. Идемпотентно. |
| `config.js` | Публичные параметры проекта (URL + publishable-ключ). Коммитить можно — не секрет. |
| `statistika.sql` | Счётчик открытий и «Полезно» (23.11.2026): суммы, функции записи и чтения, кому видно. Выполняется отдельно, один раз. |
| `zametki.sql` | Заметки в аккаунте (30.11.2026): пометки, сборники и место чтения, «Отправить автору», ответы, блокировка, лимиты. Выполняется после `schema.sql`. |
| `client.js` | Тонкий клиент на голом `fetch` (auth/rest/storage) → `window.SB`. Подключён в `index.html`. |

## Настройка (делает автор в своём аккаунте Supabase)

1. **Создать проект** на [supabase.com](https://supabase.com) (free-тариф).
2. **SQL Editor → выполнить `schema.sql`** (вставить целиком → Run).
3. **Authentication → Providers → Email:** включить; **выключить публичную регистрацию**
   («Allow new users to sign up» = off) — регистрация закрытая (только владелец).
4. **Authentication → URL Configuration:** прописать адрес приложения в **Site URL** и
   **Redirect URLs** (нужно для возврата магик-линка).
5. **Settings → API keys:** скопировать **Project URL** и **publishable-ключ**
   (`sb_publishable_…`) → вписать в `config.js`.
6. **Authentication → Users → Add user** — завести владельца по почте. Регистрации в
   приложении нет (`create_user:false`), аккаунты появляются только отсюда.
7. **Секретный ключ (`sb_secret_…`) никуда не коммитить.** Он нужен только локально для
   заливки приватных книг (`tools/upload-private.js`) и для Edge Functions (фаза 3) —
   задаётся через переменную окружения / секреты Supabase, не в репозитории.

Готово: фазы 0–2 (схема, аккаунты, приватное чтение). Дальше — подписки (фаза 3:
Edge Function + вебхук платёжки). Статусы — в таблице фаз `../BACKEND.md`.

## Вход через Google и заметки в аккаунте (30.11.2026)

Читатели входят **через Google** и хранят в аккаунте заметки, сборники и место чтения;
заметку можно отправить автору (хозяину). Настройка — один раз, делает хозяин:

1. **Google Cloud Console** (console.cloud.google.com) → создать проект «Библиотека Таухид».
2. **Google Auth Platform → Branding / Audience:** тип *External*, название приложения, почта
   поддержки, домены `tawhiid.com` и `<проект>.supabase.co`, домашняя страница и ссылка на
   `https://tawhiid.com/kutub/privacy.html`; затем Audience → *Publish app* — без этого (и без
   ссылки на политику кнопка неактивна) войти смогут только адреса из Test users.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID:** тип *Web
   application*; в **Authorized redirect URIs** — `https://<проект>.supabase.co/auth/v1/callback`
   (точный адрес показывает Supabase на шаге 4). Скопировать *Client ID* и *Client secret*.
4. **Supabase → Authentication → Sign In / Providers → Google:** включить, вставить Client ID
   и Client secret, сохранить.
5. **Supabase → Authentication → Sign In / Providers:** «Allow new users to sign up» = **on**
   (иначе новый читатель через Google не войдёт). «Confirm email» оставить **on**: тогда
   регистрация по почте с паролем в обход читалки ничего не даёт — письмо подтверждения
   встроенная почта Supabase посторонним не шлёт, а без подтверждения входа нет.
6. **Authentication → URL Configuration → Redirect URLs:** должны быть адреса сайта с хвостом
   `**` (`https://tawhiid.com/kutub/**`, `https://ismailovvism-oss.github.io/biblioteka-tawhid/**`):
   читалка возвращает на тот же адрес, с которого входили, вместе с `?book=…`.
7. **SQL Editor:** выполнить свежий `schema.sql` (открытие книги по почте), затем `zametki.sql`.
   В ответе `zametki.sql` внизу — почта, которой приходят заметки читателей; должна быть ваша.

Вход по ссылке на почту остался (под кнопкой «или ссылкой на почту»), но встроенная почта
Supabase шлёт письма только адресам команды проекта — читателям он без своего SMTP не годится.

Выгрузка заметок и открытие книг по почте — командами (ключ из окружения или
`~/.config/biblioteka-tawhid.env`):

```bash
node tools/zametki.js <книга>                        # мои заметки к книге → markdown
node tools/zametki.js --vse --otpravlennye --novye   # что читатели отправили, без ответа
node tools/dostup.js <книга> открыть почта@gmail.com # открыть закрытую книгу человеку
```

## Заливка приватной книги

```bash
node tools/validate.js <папка-книги>          # CI её не проверит — только руками
SUPABASE_SERVICE_KEY=sb_secret_… node tools/upload-private.js <папка-книги> --owner <почта>
```

Идемпотентно: повторный запуск перезаливает файлы и обновляет запись — как переимпорт.

Безопасность: доступ решают RLS-политики в БД, а не приложение. Publishable-ключ —
публичный; секретный — только локально/на сервере. Подробности — `../BACKEND.md`.
