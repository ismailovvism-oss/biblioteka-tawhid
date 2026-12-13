#!/usr/bin/env node
'use strict';

/*
 * Выгрузка заметок из аккаунтов читалки в markdown — для Claude: перенести мысли хозяина в
 * Базу, разобрать заметки читателей, написать ответы составителя (BACKEND.md, «Заметки в аккаунте»).
 *
 *   node tools/zametki.js <книга>                     мои заметки к книге (хозяин — редактор «*»)
 *   node tools/zametki.js <книга> --pochta x@y.z      заметки этого аккаунта
 *   node tools/zametki.js <книга> --otpravlennye      что читатели отправили автору (все аккаунты)
 *   node tools/zametki.js --vse --otpravlennye --novye  все отправленные, на которые ещё нет ответа
 *   … --s 2026-11-01   только изменённые с этого дня;   -o файл.md   записать в файл, а не на экран
 *   … --zakladki       включить и закладки без заметки (по умолчанию — только выделения и заметки)
 *   node tools/zametki.js --vse --slova               мои слова для учёбы (карточка слова) — отдельно:
 *                      в заметки они не идут, это не мысли к тексту (№110, 13.12.2026)
 *
 * Ключ — SUPABASE_SERVICE_KEY из окружения или ~/.config/biblioteka-tawhid.env (tools/sb-admin.js).
 * Только чтение: инструмент ничего в базе не меняет.
 */

const fs = require('fs');
const { client, manifestOf } = require('./sb-admin');

const SITE = 'https://tawhiid.com/kutub/';

const argv = process.argv.slice(2);
const opt = { book: null, all: false, email: null, shared: false, fresh: false, since: null, out: null, bookmarks: false, words: false };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--vse') opt.all = true;
  else if (a === '--pochta') opt.email = (argv[++i] || '').toLowerCase();
  else if (a === '--otpravlennye') opt.shared = true;
  else if (a === '--novye') { opt.fresh = true; opt.shared = true; }
  else if (a === '--s') opt.since = argv[++i];
  else if (a === '-o') opt.out = argv[++i];
  else if (a === '--zakladki') opt.bookmarks = true;
  else if (a === '--slova') opt.words = true;
  else if (a === '-h' || a === '--help') { help(0); }
  else if (!a.startsWith('-') && !opt.book) opt.book = a;
  else { console.error('Непонятный ключ: ' + a); help(1); }
}
function help(code) {
  console.error(fs.readFileSync(__filename, 'utf8').split('\n').slice(4, 18).map(l => l.replace(/^ \*\s?/, '')).join('\n'));
  process.exit(code);
}
if (!opt.book && !opt.all) help(1);
if (opt.words && opt.shared) { console.error('--slova и --otpravlennye вместе не бывают: слова автору не отправляются.'); process.exit(1); }
const WORD_TAG = 'мои слова';   // тег, который ставит карточка слова (app.js, isWordMark)
const isWord = m => Array.isArray(m && m.tags) && m.tags.includes(WORD_TAG);
if (opt.book && !/^[A-Za-z0-9_-]{1,80}$/.test(opt.book)) { console.error('Странный id книги: ' + opt.book); process.exit(1); }
if (opt.since && !/^\d{4}-\d{2}-\d{2}$/.test(opt.since)) { console.error('--s ждёт дату ГГГГ-ММ-ДД'); process.exit(1); }

const pick = (t, langs) => {
  if (!t || typeof t === 'string') return t || '';
  for (const l of ['ru', ...(langs || [])]) if (t[l]) return t[l];
  return Object.values(t)[0] || '';
};

(async () => {
  const sb = client();
  const users = await sb.users();
  let who = null;   // id аккаунта, чьи заметки
  if (!opt.shared) {
    if (opt.email) {
      for (const [id, u] of users) if (u.email === opt.email) who = id;
      if (!who) { console.error('Нет аккаунта с почтой ' + opt.email); process.exit(1); }
    } else {
      const eds = await sb.req('/rest/v1/note_editors?select=user_id&book_id=eq.*&limit=1');
      if (!eds || !eds.length) { console.error('Хозяин не найден (note_editors пуст) — укажите --pochta.'); process.exit(1); }
      who = eds[0].user_id;
    }
  }
  const q = ['select=user_id,book_id,mark_id,data,shared,shared_at,edited,updated_at,author_email,author_name,mark_reviews(status,reply,updated_at)',
    'deleted=is.false', 'order=book_id.asc,updated_at.asc'];
  if (opt.book) q.push('book_id=eq.' + encodeURIComponent(opt.book));
  if (who) q.push('user_id=eq.' + who);
  if (opt.shared) q.push('shared=is.true');
  if (opt.since) q.push('updated_at=gte.' + opt.since);
  let rows = [];
  for (let off = 0; ; off += 1000) {
    const part = await sb.req('/rest/v1/user_marks?' + q.join('&') + `&limit=1000&offset=${off}`);
    rows = rows.concat(part || []);
    if (!part || part.length < 1000) break;
  }
  rows = rows.map(r => Object.assign(r, { review: Array.isArray(r.mark_reviews) ? r.mark_reviews[0] : r.mark_reviews }));
  if (opt.fresh) rows = rows.filter(r => !r.review);
  // слова — своя выгрузка: в заметках они шум, в словах — всё, что есть
  rows = rows.filter(r => r.data && (opt.words ? isWord(r.data) : !isWord(r.data)));
  if (opt.words) return printWords(rows);
  if (!opt.bookmarks) rows = rows.filter(r => r.data && (r.data.start != null || (r.data.note || '').trim()));

  const out = [];
  const today = new Date().toISOString().slice(0, 10);
  const whoLabel = opt.shared ? 'отправленные автору читателями' : (users.get(who) || {}).email || who;
  out.push(`# Заметки из читалки — ${opt.all ? 'все книги' : opt.book}`, '',
    `Выгружено ${today} · ${whoLabel} · заметок: ${rows.length}`, '');
  if (!rows.length) out.push('_Ничего не нашлось._');

  const byBook = new Map();
  for (const r of rows) (byBook.get(r.book_id) || byBook.set(r.book_id, []).get(r.book_id)).push(r);
  for (const [bid, list] of byBook) {
    const man = manifestOf(bid);
    const langs = man && man.languages;
    if (opt.all || byBook.size > 1) out.push(`## ${man ? pick(man.title, langs) : bid} (${bid})`, '');
    else if (man) out.push(`Книга: **${pick(man.title, langs)}**${man.author ? ' — ' + pick(man.author, langs) : ''} (\`${bid}\`)`, '');
    // по главам и порядку секторов — как в книге, а не как записывали
    list.sort((a, b) => (a.data.chapter - b.data.chapter) || String(a.data.sector).localeCompare(String(b.data.sector)) || ((a.data.start || 0) - (b.data.start || 0)));
    let chap = null;
    for (const r of list) {
      const m = r.data;
      if (m.chapter !== chap) {
        chap = m.chapter;
        const ch = man && man.chapters && man.chapters[m.chapter];
        out.push(`${opt.all || byBook.size > 1 ? '###' : '##'} Глава ${m.chapter + 1}${ch ? '. ' + pick(ch.title, langs) : ''}${ch && ch.file ? ` (\`${ch.file}\`)` : ''}`, '');
      }
      const head = [m.page != null ? 'стр. ' + m.page : null, 'абзац ' + m.sector, m.lang ? 'язык ' + m.lang : null,
        m.start == null ? 'закладка' : null].filter(Boolean).join(' · ');
      out.push(`**${head}**`, '');
      if (m.text) out.push(...String(m.text).split('\n').map(l => '> ' + l), '');
      if ((m.note || '').trim()) out.push(String(m.note).trim(), '');
      const tail = [];
      if (opt.shared || (r.author_email && r.user_id !== who)) tail.push('от: ' + [r.author_name, r.author_email].filter(Boolean).join(' · '));
      if (r.shared) tail.push('отправлено автору' + (r.shared_at ? ' ' + r.shared_at.slice(0, 10) : ''));
      if (r.review) tail.push('ответ: ' + (r.review.status === 'rejected' ? 'не принято' : 'принято') + (r.review.reply ? ' — ' + r.review.reply.replace(/\s+/g, ' ') : ''));
      if ((m.tags || []).length) tail.push('теги: ' + m.tags.join(', '));
      tail.push('изменено ' + new Date(Number(r.edited) || Date.parse(r.updated_at)).toISOString().slice(0, 10));
      tail.push(`[к месту](${SITE}?book=${encodeURIComponent(bid)}&c=${m.chapter + 1}&s=${encodeURIComponent(m.sector)})`);
      out.push('<small>' + tail.join(' · ') + '</small>', '', '---', '');
    }
  }
  emit(out, rows.length, 'заметок');

  function printWords(list) {
    const o = [`# Мои слова из читалки — ${opt.all ? 'все книги' : opt.book}`, '',
      `Выгружено ${dayNow()} · ${(users.get(who) || {}).email || who} · слов: ${list.length}`, ''];
    if (!list.length) o.push('_Ничего не нашлось._');
    const by = new Map();
    for (const r of list) (by.get(r.book_id) || by.set(r.book_id, []).get(r.book_id)).push(r);
    for (const [bid, l] of by) {
      const man = manifestOf(bid);
      o.push(`## ${man ? pick(man.title, man.languages) : bid} (${bid})`, '');
      l.sort((a, b) => (Number(a.data.ts) || 0) - (Number(b.data.ts) || 0));   // в порядке, как сохраняли
      for (const r of l) {
        const m = r.data;
        o.push(`- **${m.text || ''}** — ${(m.note || '').trim()}`);
        if (m.ctx) o.push(`  > ${String(m.ctx).replace(/\s+/g, ' ')}`);
        if (m.ctxTr) o.push(`  > ${String(m.ctxTr).replace(/\s+/g, ' ')}`);
      }
      o.push('');
    }
    emit(o, list.length, 'слов');
  }
  function dayNow() { return new Date().toISOString().slice(0, 10); }
  function emit(lines, n, what) {
    const text = lines.join('\n');
    if (opt.out) { fs.writeFileSync(opt.out, text); console.error(`Записано: ${opt.out} (${what}: ${n})`); }
    else process.stdout.write(text + '\n');
  }
})().catch(err => {
  if (/relation .*user_marks|Could not find the table/i.test(err.message)) {
    console.error('В базе ещё нет таблиц заметок: примените supabase/zametki.sql (Supabase → SQL Editor).');
  } else console.error('Ошибка: ' + err.message);
  process.exit(1);
});
