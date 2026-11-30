#!/usr/bin/env node
'use strict';

/*
 * Кому открыта закрытая книга — то же, что окно «Кому открыта» в карточке книги, но командой
 * (BACKEND.md, «Книга открыта человеку по почте»). Человек входит через Google под этой почтой
 * и видит книгу у себя на полке; аккаунт заранее заводить не нужно.
 *
 *   node tools/dostup.js <книга>                      кому открыта
 *   node tools/dostup.js <книга> открыть почта [почта…]
 *   node tools/dostup.js <книга> закрыть почта [почта…]
 *   node tools/dostup.js --vse                        все закрытые книги и кому они открыты
 *
 * Книга должна лежать в бакете (tools/upload-private.js) — книгу только с этого компьютера
 * открыть некому. Ключ — SUPABASE_SERVICE_KEY из окружения или ~/.config/biblioteka-tawhid.env.
 * ⚠️ Открывать книгу — только по слову хозяина про эту книгу и этого человека.
 */

const { client } = require('./sb-admin');

const argv = process.argv.slice(2);
const MAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

(async () => {
  const sb = client();
  if (!argv.length || argv[0] === '-h' || argv[0] === '--help') {
    console.error(require('fs').readFileSync(__filename, 'utf8').split('\n').slice(4, 17).map(l => l.replace(/^ \*\s?/, '')).join('\n'));
    process.exit(argv.length ? 0 : 1);
  }
  if (argv[0] === '--vse') {
    const books = await sb.req('/rest/v1/books?select=id,visibility,meta&order=id');
    const acc = await sb.req('/rest/v1/book_access?select=book_id,email,created_at&order=book_id,email');
    for (const b of books || []) {
      const t = (b.meta && b.meta.title && (b.meta.title.ru || Object.values(b.meta.title)[0])) || '';
      const кому = (acc || []).filter(a => a.book_id === b.id).map(a => a.email);
      console.log(`${b.id}${t ? ' — ' + t : ''}: ${кому.length ? кому.join(', ') : 'только владельцу'}`);
    }
    return;
  }
  const [id, cmd, ...mails] = argv;
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) { console.error('Странный id книги: ' + id); process.exit(1); }
  const rows = await sb.req('/rest/v1/books?select=id,owner&id=eq.' + encodeURIComponent(id));
  if (!rows || !rows.length) {
    console.error(`Книги «${id}» нет в бакете. Сначала выложить её: node tools/upload-private.js books-private/${id} --owner <почта>`);
    process.exit(1);
  }
  const owner = rows[0].owner;
  if (cmd === 'открыть' || cmd === 'закрыть') {
    const list = mails.map(m => m.trim().toLowerCase()).filter(Boolean);
    const bad = list.filter(m => !MAIL.test(m));
    if (!list.length || bad.length) { console.error('Нужна почта' + (bad.length ? ': не похоже на адрес — ' + bad.join(', ') : '')); process.exit(1); }
    for (const email of list) {
      if (cmd === 'открыть') {
        await sb.req('/rest/v1/book_access?on_conflict=book_id,email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=minimal' },
          body: JSON.stringify({ book_id: id, email, granted_by: owner }),
        });
        console.log(`открыто: ${email}`);
      } else {
        await sb.req(`/rest/v1/book_access?book_id=eq.${encodeURIComponent(id)}&email=eq.${encodeURIComponent(email)}`,
          { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
        console.log(`закрыто: ${email}`);
      }
    }
  } else if (cmd) { console.error('Команда — «открыть» или «закрыть»'); process.exit(1); }
  const acc = await sb.req('/rest/v1/book_access?select=email,created_at&book_id=eq.' + encodeURIComponent(id) + '&order=created_at');
  console.log(`${id}: ${acc && acc.length ? acc.map(a => a.email).join(', ') : 'открыта только владельцу'}`);
})().catch(err => {
  if (/book_access/.test(err.message) && /exist|find/i.test(err.message)) console.error('В базе ещё нет таблицы book_access: примените свежий supabase/schema.sql.');
  else console.error('Ошибка: ' + err.message);
  process.exit(1);
});
