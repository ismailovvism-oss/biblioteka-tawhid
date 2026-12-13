'use strict';

/*
 * Приложение поверх ядра (parser.js): одна модель пар — много рендеров (SPEC, раздел 5).
 * Все режимы — состояние/CSS над единым потоком пар, никакого дублирования данных.
 */

/* ===== настройки (localStorage) ===== */
const SETTINGS_KEY = 'chitalka:settings';
const DEFAULTS = {
  theme: 'light',      // light | dark
  visibility: 'both',  // both | <lang> | quiz:<lang> (самопроверка: виден <lang>, второй язык по тапу)
  layout: 'auto',      // auto | v | h
  fnMode: 'inline',    // inline | jump
  rotateHints: 0,      // сколько раз показали «поверните телефон» в комиксе (после 3 — молчим)
  hlActive: 'auto',    // подсветка абзаца у центра экрана: auto (только в книгах с переводом) | always | never
  align: 'start',      // start | justify — выравнивание текста
  debug: false,        // панель валидатора
  swap: false,         // менять местами оригинал/перевод в паре
  fonts: {},           // lang → { family, size(em), line(line-height) }
  margin: 0.8,         // боковые поля колонки чтения, rem
  colRatio: 1,         // доля ширины оригинала в две колонки (перевод = 2 - colRatio)
  colRtl: true,        // в две колонки RTL-язык справа
  noTashkil: true,     /* показывать арабский без огласовок. По умолчанию ВКЛЮЧЕНО:
                          огласовки в Шамиле идут от конкретного издания (одна книга
                          в двух изданиях — 85% и 3,5%), сверить их с печатью мы не
                          можем, и редкие механические сдвиги там встречаются. Данные
                          при этом остаются дословными — снятие только при показе. */
  shelfCat: [],        // выбранный путь в дереве категорий ([] = корень)
  shelfFacets: {},     // активные фасеты: { langs:[], authors:[], era:[], tags:[] }
  last: {},            // bookId → { chapter, sector, page, ts }
  readDays: [],        // ['YYYY-MM-DD', …] — дни, когда что-то читали
  dailyGoal: 0,        // цель на день, минут: 0 — выключена; 5/10/15/20/30 (блок «ЦЕЛЬ НА ДЕНЬ»)
  mtProvider: 'mymemory',  // последний выбранный движок машинного перевода
  mtModel: '',             // модель OpenRouter (id из его каталога); ключ — НЕ здесь, см. translate.js
  mtPrompt: 'plain',       // выбранный промпт перевода (id встроенного или своего)
  mtPrompts: [],           // свои промпты: [{ id, label, text }]
  /* подстрочник (gloss.js): только вид и отбор. Сами подписи приходят вместе с
     книгой (SPEC 3.4c), в настройках их нет и быть не должно — это содержимое.
     func — рисовать ли служебные слова (в данных они есть всегда);
     onlyVerified — не рисовать секторы, которых человек не выверял. */
  gloss: { on: false, size: 0.62, dim: 0.62, func: true, onlyVerified: false },
  /* учебные пояснения (SPEC 3.4j): какие плашки книги — учебный слой, говорит её
     манифест ("study"); здесь только выбор читателя: on — показывать ли их вообще,
     off — виды, скрытые по одному (тип плашки: 'grammar', 'slang'…). */
  study: { on: true, off: [] },
  /* слово по касанию (блок «СЛОВО ПО КАСАНИЮ»): auto — в иностранных языках, кроме
     арабского; all — и в арабском; off — выключено. Арабский по умолчанию выключен:
     в исламских книгах касание каждого слова открывало бы машинный перевод. */
  wordTap: 'auto',
  wordTapHint: false,  // подсказку «мимо слов — как раньше» показали
  ttsSlow: false,      // озвучка медленнее
  parallelBy: 'para',  // параллельный текст: 'para' — по абзацам, 'sent' — по предложениям (где есть пары)
  marks: {},           // bookId → [пометка] — см. «пометки» ниже
  collections: [],     // сквозные тематические сборники из пометок
  // ↓ старые ключи: читаются один раз при миграции в marks и больше не пишутся
  highlights: {},
  bookmarks: {},
};

/* ===== ПОМЕТКИ =====
 * Одна сущность на всё: выделение, заметка, закладка и вырезка — это одна и та же
 * запись, различающаяся заполненными полями. Раньше механизмов было два, и они
 * не сходились: закладка умела заметку, но не знала фрагмента; выделение знало
 * фрагмент, но заметку прицепить было некуда. Из-за этого нельзя было сделать
 * главное — «выделил кусок и записал мысль».
 *
 *   { id, chapter, sector, lang, start, end, color, note, tags[], text, page, ts, edited }
 *
 *   start === null  → якорь на весь сектор (это ЗАКЛАДКА, места в тексте нет)
 *   start !== null  → якорь на фрагмент    (ВЫДЕЛЕНИЕ; с note — ЗАМЕТКА)
 *   text            → снимок самого фрагмента на момент создания
 *
 * Зачем хранить `text`, хотя его можно достать по якорю: ВЫРЕЗКА должна читаться
 * без книги — в общем списке, в сборнике, в выгрузке. Книга может быть приватной
 * (нет сети), переимпортированной (сдвинулись смещения) или вовсе удалённой, а
 * мысль, ради которой фрагмент сохраняли, теряться не должна. Якорь — для «перейти»,
 * снимок — для чтения; расходятся они редко и не смертельно.
 */
const MARK_COLORS = [
  { id: 'yellow', name: 'Жёлтый' },
  { id: 'green', name: 'Зелёный' },
  { id: 'blue', name: 'Голубой' },
  { id: 'pink', name: 'Розовый' },
  { id: 'red', name: 'Красный' },
];
const DEFAULT_COLOR = 'yellow';

/* варианты шрифтов по направлению письма; значение option = font-family стек */
const FONT_CHOICES = {
  rtl: [
    { label: 'Scheherazade New (насх)', stack: '"Scheherazade New", "Noto Naskh Arabic", serif' },
    { label: 'Amiri', stack: '"Amiri", "Scheherazade New", serif' },
    { label: 'Noto Naskh Arabic', stack: '"Noto Naskh Arabic", serif' },
    { label: 'Noto Sans Arabic', stack: '"Noto Sans Arabic", sans-serif' },
    { label: 'Traditional Arabic', stack: '"Traditional Arabic", "Noto Naskh Arabic", serif' },
  ],
  ltr: [
    { label: 'Georgia', stack: 'Georgia, "Times New Roman", serif' },
    { label: 'PT Serif', stack: '"PT Serif", Georgia, serif' },
    { label: 'Literata', stack: '"Literata", Georgia, serif' },
    { label: 'PT Sans', stack: '"PT Sans", system-ui, sans-serif' },
    { label: 'Системный', stack: 'system-ui, -apple-system, sans-serif' },
  ],
};
const LANG_NAMES = { ar: 'Арабский', ru: 'Русский', en: 'Английский', fa: 'Фарси', tr: 'Турецкий' };
const langName = l => LANG_NAMES[l] || l.toUpperCase();

let settingsBroken = false;   // настройки не прочитались — сверка не должна счесть пропавшее удалённым
function loadSettings() {
  try {
    return Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'));
  } catch {
    settingsBroken = true;
    return Object.assign({}, DEFAULTS);
  }
}
/* quiet — записать без сверки с аккаунтом (её зовёт сама сверка, когда приносит чужое) */
function saveSettings(quiet = false) {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* приватный режим */ }
  if (quiet !== true && typeof syncSoon === 'function') syncSoon();
}

const settings = loadSettings();

/* loadSettings склеивает поверхностно, поэтому вложенные ветки достраиваем руками.
   Заодно это рвёт общую ссылку с DEFAULTS: без копии правка настроек меняла бы
   сам DEFAULTS, и «сбросить» возвращал бы уже испорченное значение. */
settings.gloss = Object.assign({}, DEFAULTS.gloss, settings.gloss || {});
settings.study = studySettings(settings.study);

/* Миграция старых ключей в `marks`. Выполняется один раз и НЕ трогает исходные
   массивы, пока не сложит всё новое: если что-то пойдёт не так, прежние закладки
   и выделения останутся в localStorage нетронутыми и их можно будет разобрать
   руками. Прошлые данные пользователя дороже чистоты хранилища. */
function migrateMarks() {
  const oldHl = settings.highlights || {};
  const oldBm = settings.bookmarks || {};
  const bookIds = new Set([...Object.keys(oldHl), ...Object.keys(oldBm)]);
  if (!bookIds.size) return;
  let moved = 0;
  for (const id of bookIds) {
    const list = settings.marks[id] || (settings.marks[id] = []);
    const known = new Set(list.map(m => m.ts + ':' + m.sector));
    for (const h of oldHl[id] || []) {
      if (known.has(h.ts + ':' + h.id)) continue;
      list.push({
        id: newMarkId(), chapter: h.chapter, sector: h.id, lang: h.lang,
        start: h.start, end: h.end, color: DEFAULT_COLOR, note: '', tags: [],
        text: '', page: null, ts: h.ts || Date.now(), edited: 0,
      });
      moved++;
    }
    for (const b of oldBm[id] || []) {
      if (known.has(b.ts + ':' + b.id)) continue;
      list.push({
        id: newMarkId(), chapter: b.chapter, sector: b.id, lang: null,
        start: null, end: null, color: null, note: b.note || '', tags: [],
        text: '', page: b.page ?? null, ts: b.ts || Date.now(), edited: 0,
      });
      moved++;
    }
  }
  settings.highlights = {};
  settings.bookmarks = {};
  if (moved) saveSettings();
}

/* позиция чтения по книге (со старого формата, где было просто число главы) */
function getLast(id) {
  const v = settings.last[id];
  if (typeof v === 'number') return { chapter: v };
  return v || null;
}
function setLast(id, data) {
  settings.last[id] = Object.assign(getLast(id) || {}, data);
}

/* ===== состояние ===== */
let library = [];         // авторский список книг (books/index.json)
let catalogTree = [];     // пути-массивы всех узлов дерева (из taxonomy) — показываем даже пустые
let taxNodes = [];        // дерево категорий: плоский список { id, name, parent?, hue?, shade? } (books/taxonomy.json)
let taxById = new Map();  // id → узел
let bookId = null;        // id выбранной книги
let base = '';            // префикс путей книги: локальный путь или URL, с «/» на конце
let book = null;          // манифест book.json
let chapterIndex = 0;
let pairs = [];           // модель текущей главы
let warnings = [];
let activeEl = null;      // DOM активной пары
let fnJump = null;        // { origin, fn } для механики «скачок-возврат»
const chapterCache = new Map(); // "<bookId>/<file>" → { pairs, warnings }
/* Главы на экране, чья сохранённая копия уже заменена свежей (воркер прислал `updated`).
   Читателю предложили показать новый текст; не нажал — при следующем заходе в главу берём
   её заново, а не из памяти: иначе правка так и не дошла бы до конца сеанса. */
const staleChapters = new Set();

/* ===== что лежит в потоке: глава книги или вся статья =====
 * Книга читается по главам: в потоке одна глава, её номер — `chapterIndex`.
 * Статья ("kind": "article" в реестре) читается одной страницей: в потоке все её главы
 * подряд, как разделы с заголовками, а `chapterIndex` следует за разделом у центра
 * экрана (updateActive). Формат текста у обоих один — Контракт; различается подача.
 *
 * ⚠️ Отсюда правило для всего, что ищет место в тексте: сектор `s003` и сноска `fn1`
 * есть в КАЖДОЙ главе, поэтому искать по одному id нельзя — только по паре
 * «глава + id» (pairAt, pairsOf, chapterOf). Поиск по одному id в статье молча
 * находит первый раздел, где такой сектор есть, — то есть чужой абзац. */
let bookEntry = null;      // запись реестра открытой книги: тип, дата, обложка, счётчики
let singlePage = false;    // открыта статья — все главы лежат в одном потоке
let streamChapters = [];   // главы в потоке статьи, по порядку
let articleShown = null;   // id статьи, чей поток отрисован (переход к разделу — прокрутка, не перерисовка)
let fnShown = null;        // сквозные номера сносок статьи: "глава|язык|номер" → показанный номер
const inStream = () => (singlePage ? streamChapters : [chapterIndex]);
const chapterData = ci => {
  const ch = book && book.chapters[ci];
  return (ch && chapterCache.get(bookId + '/' + ch.file)) || null;
};
// пары и замечания главы — из кеша: глава в потоке, значит, уже загружена
const pairsOf = ci => (chapterData(ci) || {}).pairs || [];
const warningsOf = ci => (chapterData(ci) || {}).warnings || [];

const $ = s => document.querySelector(s);
const stream = $('#stream');

/* ===== загрузка ===== */
/* Сервер может не ответить вовсе: соединение принято, а ответа нет. Без срока такой запрос
   висит минутами, и «Загрузка…» висит вместе с ним. Сохранённое на устройстве воркер
   (sw.js) отдаёт сразу, так что срок касается только того, чего на устройстве ещё нет. */
const FETCH_TIMEOUT = 30000;

/* Полоса «идёт загрузка» (body[data-busy], стиль — в style.css). Показываем, только если
   сеть ждём дольше четверти секунды: сохранённое воркер отдаёт за миллисекунды, и полоса,
   мигающая на каждом открытии, была бы шумом, а не сведением. */
let ждёмСеть = 0, полосаСкоро = null;
function сеть(шаг) {
  ждёмСеть = Math.max(0, ждёмСеть + шаг);
  if (ждёмСеть && !полосаСкоро && !document.body.dataset.busy) {
    полосаСкоро = setTimeout(() => { полосаСкоро = null; if (ждёмСеть) document.body.dataset.busy = '1'; }, 250);
  }
  if (!ждёмСеть) { clearTimeout(полосаСкоро); полосаСкоро = null; delete document.body.dataset.busy; }
}

/* `opts.fresh` — мимо сохранённой копии: воркер пойдёт в сеть (с запасной копией ждёт её
   недолго). `opts.timeout` — свой срок. У ошибки «сервер ответил, но не 200» есть поле
   `status`: по нему отличают «файла нет» (404) от «сервер в беде» (429, 5xx, молчит). */
async function fetchText(path, opts = {}) {
  const ждать = opts.timeout || FETCH_TIMEOUT;
  const стоп = new AbortController();
  const срок = setTimeout(() => стоп.abort(), ждать);
  сеть(+1);
  try {
    const res = await fetch(path, opts.fresh ? { signal: стоп.signal, cache: 'no-cache' } : { signal: стоп.signal });
    if (!res.ok) throw Object.assign(new Error(`${path}: HTTP ${res.status}`), { status: res.status });
    return await res.text();
  } catch (err) {
    if (err && err.name === 'AbortError') throw new Error(`${path}: сервер не ответил за ${ждать / 1000} с`);
    throw err;
  } finally {
    clearTimeout(срок);
    сеть(-1);
  }
}

/* Приватная книга (BACKEND.md, фаза 2): статической базы у неё нет — файлы лежат в
   закрытом бакете Supabase, а `base` записи хранит префикс объекта. Читаем через
   короткоживущий подписанный URL, который бэкенд выдаёт только при праве доступа (RLS).
   Публичные книги идут прежним путём — прямым fetch с CDN, с кешем SW и офлайном.
   Флаг открытой книги — `privateBook` (ставится в openBook), но карточка книги рисуется
   ДО открытия, поэтому режим можно передать явно вторым аргументом. */
let privateBook = false;
async function fetchBookText(path, isPrivate = privateBook) {
  if (!isPrivate) return fetchText(path);
  return fetchText(await SB.signedUrl('book-content', path));
}

function showLoadError(msg) {
  stream.innerHTML = '';
  const div = document.createElement('div');
  div.className = 'load-error';
  div.textContent = msg;
  stream.appendChild(div);
}

async function loadChapterData(i) {
  const file = book.chapters[i].file;
  const key = bookId + '/' + file;
  if (!chapterCache.has(key)) {
    const texts = {};
    await Promise.all(book.languages.map(async lang => {
      // нет файла для языка (гибрид: глава только на одном языке) — не падаем, пусто
      try { texts[lang] = await fetchBookText(`${base}${lang}/${file}`); }
      catch { texts[lang] = ''; }
    }));
    // base — чтобы ![](media/…) в секторе резолвился от папки книги, как и сканы
    chapterCache.set(key, buildChapter(texts, book.languages, { base }));
  }
  return chapterCache.get(key);
}

function pickTitle(t) {
  const [orig, trans] = book.languages;
  if (t[trans] && t[orig]) return `${t[trans]} · ${t[orig]}`;
  return t[trans] || t[orig] || '';
}

/* Глава пары, а не глобальная `chapterIndex`.
 *
 * Раньше номер главы брали из состояния приложения — и он попадал прямо в
 * пользовательские данные: им помечаются пометки и сохранённая позиция. Пока в
 * потоке одна глава, разницы нет. Но как только рядом ляжет вторая (непрерывное
 * чтение, BACKLOG 22.08.2026), выделение во второй записалось бы с номером
 * первой — тихая порча ровно того рода, который лечит сверка пометок.
 *
 * Поэтому источник истины — сама пара. Глобальная переменная остаётся запасным
 * вариантом: для случаев, когда пары под рукой нет (перевод без активной пары).
 */
function chapterOf(el) {
  // развёрнутая под абзацем сноска (.fn-inline) — не .pair, но главу своего абзаца знает
  const пара = el && (el.closest ? el.closest('.pair, .fn-inline') : null);
  const n = пара && пара.dataset.chapter != null ? Number(пара.dataset.chapter) : NaN;
  return Number.isInteger(n) ? n : chapterIndex;
}

/* Пара по главе И сектору. `s003` есть в каждой главе, а в потоке статьи лежат все
   главы сразу — поэтому поиска по одному сектору нет вовсе (был `pairById`, убран
   14.11.2026). Сравниваем dataset, а не строим CSS-селектор из данных. */
function pairAt(глава, id) {
  if (!id) return null;
  for (const el of stream.querySelectorAll('.pair'))
    if (el.dataset.id === id && Number(el.dataset.chapter) === Number(глава)) return el;
  return null;
}
function scrollToPair(id, smooth, глава = chapterIndex) {
  const el = pairAt(глава, id);
  if (el) { el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' }); flash(el); }
  return el;
}

let loading = false; // глава грузится/перерисовывается — не сохранять промежуточную позицию
// стрелки разделов: прячем ‹ на первой главе и › на последней (видимость, чтобы
// индикатор страницы не съезжал)
function updateChapterNav() {
  const нет = !book || singlePage;   // статья идёт одной страницей — листать главы нечем
  $('#btn-prev').classList.toggle('nav-hidden', нет || nextReadable(chapterIndex, -1) < 0);
  $('#btn-next').classList.toggle('nav-hidden', нет || nextReadable(chapterIndex, 1) < 0);
}
async function loadChapter(i, targetId) {
  if (singlePage) return loadArticle(i, targetId);
  // запись-группа (без файла) не читается — перейти к ближайшей читаемой
  if (book.chapters[i] && !chHasFile(book.chapters[i])) {
    const r = nextReadable(i, 1); i = r >= 0 ? r : nextReadable(i, -1);
    if (i < 0) return;
  }
  // из предыдущей главы, а не прыжком из оглавления, поиска или по ссылке — см. atEnd
  inOrder = streamOf === bookId && i === nextReadable(chapterIndex, 1);
  chapterIndex = i;
  updateChapterNav();
  loading = true;
  $('#chapter-title').textContent = 'Загрузка…';
  const ключ = bookId + '/' + book.chapters[i].file;
  if (staleChapters.delete(ключ)) chapterCache.delete(ключ);   // свежая копия уже в кеше воркера
  try {
    const data = await loadChapterData(i);
    pairs = data.pairs;
    warnings = data.warnings;
  } catch (err) {
    showLoadError('Не удалось загрузить главу: ' + err.message);
    $('#chapter-title').textContent = pickTitle(book.chapters[i].title);
    loading = false;
    return;
  }
  $('#chapter-title').textContent = pickTitle(book.chapters[i].title);
  if (warnings.length) console.warn(`Контракт, ${book.chapters[i].file}:`, warnings);
  renderChapter();
  ensureGlossChapter();   // фоном: подписи лягут на уже отрисованный текст
  applyStudy();
  ensureAlignChapter();   // и пары предложений — тоже фоном
  // выделение режима перевода указывало в прежнюю главу — её узлов больше нет
  if (typeof clearMtSel === 'function') clearMtSel();
  renderDebug();
  markTocCurrent();
  setLast(bookId, { chapter: i });
  recordReadDay();
  saveSettings();
  syncTopbar();   // значки шапки могли появиться или скрыться — цель перехода не должна уйти под неё
  if (targetId) scrollToPair(targetId, false);
  else window.scrollTo(0, 0);
  loading = false;
  applyPendingHit();
  updateActive();
}

/* Статья одной страницей. Все её главы грузятся разом и ложатся в один поток; дальше
   «перейти к главе» значит прокрутить к разделу, а не перерисовать. Порциями не грузим:
   вся статья — десятки килобайт текста и десяток файлов, а чтение без разрывов и есть то,
   ради чего статья отделена от книги. Книге это не годится: глав десятки, и в DOM за
   долгое чтение накопилась бы она вся (BACKLOG, «Непрерывное чтение», шаги 3–4). */
async function loadArticle(ci, targetId) {
  const читаемые = [];
  book.chapters.forEach((ch, k) => { if (chHasFile(ch)) читаемые.push(k); });
  if (!читаемые.includes(ci)) {            // запись-группа или номер мимо — ближайший раздел с текстом
    const дальше = читаемые.find(k => k > ci);
    ci = дальше != null ? дальше : читаемые[читаемые.length - 1];
  }
  const заново = articleShown !== bookId;
  if (заново) {
    loading = true;
    $('#chapter-title').textContent = 'Загрузка…';
    const моя = bookId;
    // Причину первой неудачи показываем читателю: «Не удалось загрузить статью.» без неё ничего не
    // говорило (23.11.2026: на старом iPhone не загружался parser.js, а на снимке было не понять почему).
    let причина = '';
    const ок = await Promise.all(читаемые.map(k => loadChapterData(k).then(() => true,
      err => { if (!причина) причина = (err && err.message) || String(err); return false; })));
    if (моя !== bookId || !book) return;   // пока грузилось, ушли на полку или в другую запись
    streamChapters = читаемые.filter((_, n) => ок[n]);
    if (!streamChapters.length) {
      showLoadError('Не удалось загрузить статью' + (причина ? ': ' + причина : '.'));
      $('#chapter-title').textContent = pickTitle(book.title);
      loading = false;
      return;
    }
    if (!streamChapters.includes(ci)) ci = streamChapters[0];
    chapterIndex = ci;
    pairs = pairsOf(ci);
    warnings = [];
    for (const k of streamChapters) for (const w of warningsOf(k)) warnings.push(`${book.chapters[k].file}: ${w}`);
    if (warnings.length) console.warn('Контракт:', warnings);
    updateChapterNav();
    renderChapter();
    articleShown = bookId;
    ensureGlossChapter();
    applyStudy();
    ensureAlignChapter();
    if (typeof clearMtSel === 'function') clearMtSel();
    renderDebug();
    recordReadDay();
    if (!getLast(bookId)) setLast(bookId, { chapter: ci });
    saveSettings();
  }
  /* Место: названный абзац, если он нашёлся; иначе заголовок раздела. Только что открытая
     статья встаёт на самый верх, к шапке; а выбранный читателем первый раздел — на свой
     заголовок: над ним шапка с «Содержанием», и «наверх» по нажатию в этом самом
     «Содержании» не сдвинуло бы страницу вовсе. При первом показе встаём сразу: плавная
     прокрутка через всю статью — секунда мелькания, и по дороге в «последнее место»
     записались бы промежуточные абзацы. */
  const behavior = заново ? 'instant' : 'smooth';
  if (!заново) await settleBack();   // панель оглавления ещё закрывается — см. settleBack
  syncTopbar();   // значки шапки могли появиться или скрыться — цель перехода не должна уйти под неё
  const el = targetId ? pairAt(ci, targetId) : null;
  const раздел = stream.querySelector(`.art-sec[data-sec="${ci}"]`);
  if (el) { el.scrollIntoView({ behavior, block: 'start' }); flash(el); }
  else if (раздел && (!заново || ci !== streamChapters[0])) раздел.scrollIntoView({ behavior, block: 'start' });
  else window.scrollTo({ top: 0, behavior });
  loading = false;
  markTocCurrent();
  applyPendingHit();
  updateActive();
}

/* Шапка статьи. Статья открывается сразу в текст, минуя карточку книги, поэтому всё, что
   у книги показывает карточка, — название, автор, отметки, аннотация — стоит здесь.
   Обложка — небольшой иллюстрацией сбоку (решение автора, 14.11.2026): нажатие открывает
   её крупно. Нет обложки — шапка просто из текста: рисованная заглушка нужна ленте, чтобы
   карточки были одного роста, а здесь она только заняла бы место.
   Не .pair: в активную пару, закладки и прогресс не попадает. */
function articleHead() {
  const e = bookEntry || {};
  const head = document.createElement('header');
  head.className = 'art-head';
  const row = document.createElement('div');
  row.className = 'art-head-row';
  if (e.cover) {
    const cov = document.createElement('button');
    cov.type = 'button';
    cov.className = 'art-cover';
    cov.title = 'Обложка — открыть крупно';
    cov.setAttribute('aria-label', cov.title);
    const img = document.createElement('img');
    img.alt = ''; img.decoding = 'async';
    img.onerror = () => {
      if (e.thumb && img.dataset.full !== '1') { img.dataset.full = '1'; img.src = e.cover; return; }
      cov.remove();
    };
    img.src = e.thumb || e.cover;
    cov.appendChild(img);
    cov.addEventListener('click', () => showImage(e.cover));
    row.appendChild(cov);
  }
  const main = document.createElement('div');
  main.className = 'art-head-main';
  const h = document.createElement('h1');
  h.className = 'art-title';
  setTextSlw(h, pickTitle(book.title));
  main.appendChild(h);
  const автор = plainOf(book.author) || (Array.isArray(e.authors) ? e.authors.filter(Boolean).join(', ') : '');
  if (автор) {
    const a = document.createElement('div');
    a.className = 'art-by';
    a.textContent = автор;
    main.appendChild(a);
  }
  const info = document.createElement('div');
  info.className = 'art-info';
  if (isBrief(e)) info.appendChild(briefTag());
  const биты = [entryDate(e, true), readTime(e)].filter(Boolean);
  if (биты.length) { const t = document.createElement('span'); t.textContent = биты.join(' · '); info.appendChild(t); }
  // одобрение и «в работе»; «Готово» здесь не пишем: выложенная статья готова по умолчанию
  const одобрение = e.review && APPROVAL[e.review];
  if (одобрение) info.appendChild(badgeEl(одобрение, true));
  if (e.progress === 'wip') info.appendChild(badgeEl(PROGRESS.wip, true));
  if (info.childNodes.length) main.appendChild(info);
  row.appendChild(main);
  head.appendChild(row);
  const аннотация = plainOf(book.description) || plainOf(e.description);
  if (аннотация) {
    const p = document.createElement('p');
    p.className = 'art-lead';
    setTextSlw(p, аннотация);
    head.appendChild(p);
  }
  // «Кратко / Ясный разбор / Полностью» — под аннотацией, до «Содержания» (SPEC 3.4h)
  const способы = articleModes();
  if (способы) head.appendChild(способы);
  // разделы статьи — сразу под аннотацией: видно, из чего она состоит, и к нужному один шаг
  const разделы = inStream().filter(k => chHasFile(book.chapters[k]));
  if (разделы.length >= 3) head.appendChild(articleToc(разделы));
  return head;
}

/* «Содержание» статьи. Статья читается одной страницей, без «Далее», и о том, что в ней
   есть разделы, раньше говорил только значок оглавления в шапке (автор: «главы в статьях
   пропали»). Рядом с названием — время чтения раздела: по словам основного текста на языке
   чтения, без сносок, тем же счётом, что и время всей статьи. Длинный список свёрнут. */
const ART_TOC_FOLD = 5;
function articleToc(разделы) {
  const язык = book.languages.includes('ru') ? 'ru' : book.languages[book.languages.length - 1];
  const минут = k => {
    let слов = 0;
    for (const pair of pairsOf(k)) {
      if (pair.type === 'footnote' || pair[язык] == null) continue;
      слов += (htmlPlain(pair[язык]).match(СЛОВО) || []).length;
    }
    return Math.max(1, Math.round(слов / READ_WPM));
  };
  const box = document.createElement('nav');
  box.className = 'art-toc';
  box.setAttribute('aria-label', 'Содержание статьи');
  const h = document.createElement('div');
  h.className = 'art-toc-h';
  h.textContent = `Содержание · ${разделы.length} ${plural(разделы.length, 'раздел', 'раздела', 'разделов')}`;
  box.appendChild(h);
  разделы.forEach((k, n) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'art-toc-item' + (n >= ART_TOC_FOLD ? ' extra' : '');
    const t = document.createElement('span');
    t.className = 'art-toc-title';
    t.dir = 'auto';
    setTextSlw(t, pickTitle(book.chapters[k].title || {}));
    const м = document.createElement('span');
    м.className = 'art-toc-min';
    м.textContent = `${минут(k)} мин`;
    b.append(t, м);
    b.addEventListener('click', () => loadChapter(k));
    box.appendChild(b);
  });
  // один лишний раздел прятать незачем: «Показать все 6» вместо шестой строки — не экономия
  if (разделы.length > ART_TOC_FOLD + 1) {
    box.classList.add('folded');
    const ещё = document.createElement('button');
    ещё.type = 'button';
    ещё.className = 'art-toc-more';
    ещё.textContent = `Показать все ${разделы.length}`;
    ещё.addEventListener('click', () => { box.classList.remove('folded'); ещё.remove(); });
    box.appendChild(ещё);
  }
  return box;
}

/* «Что читать дальше» — под «Концом статьи». Дочитал — и вместо тупика несколько шагов на выбор:
   следующая часть серии; соседние разборы «По этому вопросу»; непрочитанное из того же раздела;
   свежее непрочитанное. Отдельным блоком ПОСЛЕ .art-end, а не внутри: по низу .art-end
   считается доля прочитанного.
   «По этому вопросу» (23.11.2026, SPEC 3.6) — поле "related" записи: соседей подобрал автор, у
   каждого причина («тот же тавиль — в толковании текстов…»). Раздел и свежесть тему не ловят:
   под «Фатихой за имамом» вставало «Мясо суфия-мушрика», общее у них — только «Ибадат». Соседи
   показываются и прочитанными: их выбрал автор, а не счёт непрочитанного. Обратную связь читалка
   не достраивает — у каждой стороны своя причина, её пишет автор. */
function articleNext() {
  const я = bookEntry;
  if (!я) return null;
  const прочие = library.filter(e => kindOf(e) === 'article' && !e.draft && e.id !== я.id);
  const свежее = (a, b) => String(b.date || '').localeCompare(String(a.date || ''));
  // сперва то, чего читатель ещё не открывал, потом начатое; внутри — свежее первым
  const нечитанные = прочие.filter(e => readState(e) !== 'done')
    .sort((a, b) => (readState(a) === 'none' ? 0 : 1) - (readState(b) === 'none' ? 0 : 1) || свежее(a, b));
  const взято = new Set(), список = [];
  const взять = (e, повод, главный, группа = '') => {
    if (!e || взято.has(e.id)) return;
    взято.add(e.id);
    список.push({ e, повод, главный, группа });
  };
  const серия = seriesOf(я);
  if (серия && серия.part != null) {
    const след = серия.parts.find(e => e.id !== я.id && partOf(e) > серия.part);
    if (след) взять(след, `Серия «${серия.name}» · часть ${partOf(след)} из ${серия.of}`, true);
  }
  for (const р of Array.isArray(я.related) ? я.related : []) {
    const e = р && library.find(x => x.id === р.id && !x.draft && x.id !== я.id);
    if (e) взять(e, String(р.why || '').trim() || 'По этому же вопросу', false, 'sosedi');
  }
  const соседей = список.filter(x => x.группа === 'sosedi').length;
  const путь = bookCatPath(я);
  взять(нечитанные.find(e => !взято.has(e.id) && e.category === я.category), путь.length ? `Ещё в разделе «${путь[путь.length - 1]}»` : 'Ещё по теме', false, 'eshche');
  const ещё = нечитанные.find(e => !взято.has(e.id));
  if (ещё) взять(ещё, readState(ещё) === 'none' ? 'Вы ещё не читали' : 'Вы начали читать', false, 'eshche');
  if (!список.length) return null;

  const box = document.createElement('section');
  box.className = 'art-next';
  const h = document.createElement('h2');
  h.className = 'art-next-h';
  h.textContent = 'Что читать дальше';
  box.appendChild(h);
  // подзаголовки — только когда есть соседи: без них блок выглядит как прежде
  const подписи = { sosedi: 'По этому вопросу', eshche: 'Ещё' };
  let группаБыла = '';
  for (const { e, повод, главный, группа } of список) {
    if (соседей && группа && группа !== группаБыла) {
      const sub = document.createElement('h3');
      sub.className = 'art-next-sub';
      sub.textContent = подписи[группа];
      box.appendChild(sub);
    }
    группаБыла = группа;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'next-card' + (главный ? ' primary' : '');
    const thumb = document.createElement('span');
    thumb.className = 'next-thumb';
    coverInto(thumb, e, '');
    const main = document.createElement('span');
    main.className = 'next-main';
    const why = document.createElement('span');
    why.className = 'next-why';
    why.textContent = повод;
    const t = document.createElement('span');
    t.className = 'next-title';
    t.dir = 'auto';
    setTextSlw(t, entryLabel(e));
    const m = document.createElement('span');
    m.className = 'next-meta';
    const st = readState(e);
    // у соседа видно, краткий это ответ или исследование: читатель выбирает и по объёму
    m.textContent = [группа === 'sosedi' && isBrief(e) ? 'Краткий ответ' : '', readTime(e),
      st === 'reading' ? 'читаю' : st === 'done' ? 'прочитано' : ''].filter(Boolean).join(' · ');
    main.append(why, t, m);
    b.append(thumb, main);
    b.addEventListener('click', () => openEntry(e));
    box.appendChild(b);
  }
  return box;
}

// заголовок раздела статьи (глава книги) или группы разделов (запись без файла)
function sectionHead(k) {
  const ch = book.chapters[k];
  const h = document.createElement('h2');
  h.className = 'art-sec art-l' + chLevel(ch) + (chHasFile(ch) ? '' : ' art-group');
  h.dataset.sec = k;
  setTextSlw(h, pickTitle(ch.title || {}));
  return h;
}

// конец статьи: дальше только сноски; перехода «Следующая глава» у статьи нет
function articleEnd() {
  const nav = document.createElement('nav');
  nav.className = 'ch-end art-end';
  const end = document.createElement('div');
  end.className = 'ch-end-done';
  end.textContent = 'Конец статьи';
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'ch-end-prev';
  b.textContent = '← Все статьи';
  b.addEventListener('click', () => { navPush(location.pathname); renderLibrary(); });
  nav.append(end, b);
  return nav;
}

/* Сквозная нумерация сносок статьи. В файлах счёт сносок в каждой главе свой, с единицы
   (Контракт, 3.3), а статья — одна страница: «¹» в третьем разделе и снова «¹» в четвёртом
   читались бы как одна и та же сноска. Поэтому показываем номер по порядку во всей статье;
   в данных и в `data-fn` остаётся номер из файла — по нему сноска и находится. */
function numberFootnotes(главы) {
  const карта = new Map(), счёт = {};
  for (const ci of главы) for (const p of pairsOf(ci)) {
    if (p.type !== 'footnote') continue;
    const язык = p.lang || '';
    счёт[язык] = (счёт[язык] || 0) + 1;
    карта.set(ci + '|' + язык + '|' + p.id.slice(2), String(счёт[язык]));
  }
  return карта;
}
const fnNumber = (ci, lang, n) => (fnShown && fnShown.get(ci + '|' + (lang || '') + '|' + n)) || String(n);
// проставить показанные номера на ссылках-сносках внутри блока (абзац, сноска, развёрнутая сноска)
function showFnNumbers(root, ci) {
  if (!fnShown) return;
  root.querySelectorAll('.member').forEach(mem => {
    const lang = mem.getAttribute('lang');
    mem.querySelectorAll('.fnref').forEach(ref => { ref.textContent = fnNumber(ci, lang, ref.dataset.fn); });
  });
}

/* Конец текста главы: явная кнопка «Следующая глава» с её названием (и скромная «назад»).
   Стоит до сносок — читатель дошёл до конца рассуждения и видит, куда дальше.
   Не .pair: в активную пару, закладки и прогресс не попадает. */
function chapterEndNav() {
  const nav = document.createElement('nav');
  nav.className = 'ch-end';
  const prev = nextReadable(chapterIndex, -1), next = nextReadable(chapterIndex, 1);
  if (next >= 0) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ch-end-next';
    b.innerHTML = '<span class="ch-end-label">Следующая глава →</span><span class="ch-end-title"></span>';
    b.querySelector('.ch-end-title').textContent = pickTitle(book.chapters[next].title);
    b.addEventListener('click', () => loadChapter(next));
    nav.appendChild(b);
  } else {
    const end = document.createElement('div');
    end.className = 'ch-end-done';
    end.textContent = 'Конец книги';
    nav.appendChild(end);
  }
  if (prev >= 0) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ch-end-prev';
    b.textContent = '← ' + pickTitle(book.chapters[prev].title);
    b.addEventListener('click', () => loadChapter(prev));
    nav.appendChild(b);
  }
  return nav;
}

/* порядок языков в паре: канонический [orig, trans] или перевёрнутый (настройка) */
function displayLangs() {
  return settings.swap ? book.languages.slice().reverse() : book.languages;
}

/* ===== рендер единого потока пар ===== */
function buildMembers(pair, target) {
  for (const lang of displayLangs()) {
    if (pair[lang] == null) continue;
    const mem = document.createElement('div');
    mem.className = 'member lang-' + lang;
    mem.setAttribute('lang', lang);
    mem.dir = book.rtl.includes(lang) ? 'rtl' : 'ltr'; // направление — из языка контента
    mem.innerHTML = pair[lang];
    target.appendChild(mem);
  }
}

/* Одна пара потока. `ci` — глава пары: в книге это текущая глава, в статье — её раздел. */
function pairElement(pair, ci) {
  const el = document.createElement('article');
  el.className = 'pair' + (pair.type === 'footnote' ? ' is-footnote' : '');
  el.dataset.chapter = ci;   // см. chapterOf: глава — свойство пары
  el.dataset.id = pair.id + (pair.lang ? '@' + pair.lang : ''); // сноски пер-язычные → id уникален
  if (pair.page != null) el.dataset.page = pair.page;
  if (pair.type === 'footnote') {
    el.dataset.fn = pair.id.slice(2);
    if (pair.lang) el.dataset.fnlang = pair.lang;
    const label = document.createElement('div');
    label.className = 'fn-label';
    const num = document.createElement('span');
    num.textContent = `[${fnNumber(ci, pair.lang, pair.id.slice(2))}]`;
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'fn-back';
    back.textContent = '← вернуться к тексту';
    back.hidden = true;
    label.append(num, ' ', back);
    el.appendChild(label);
  }
  buildMembers(pair, el);
  showFnNumbers(el, ci);   // статья: номера сносок — сквозные (numberFootnotes)
  // к абзацу есть статья шарха (заметка «Шарх: …» в мастере) и у книги объявлена
  // книга шарха — значок на полях; без book.sharh открыть было бы нечего
  if (pair.type === 'text' && book.sharh && pair.sharh && pair.sharh.length) {
    const mark = document.createElement('button');
    mark.type = 'button';
    mark.className = 'sharh-mark';
    mark.appendChild(svgIco('bulb'));
    // книга оппонента: развёрнутые ответы составителя лежат книгой шарха (SPEC 3.4i)
    mark.title = (pair.otvet ? 'Ответ составителя: ' : 'Шарх: ') + pair.sharh.join('; ');
    if (pair.otvet) mark.classList.add('is-otvet');
    mark.setAttribute('aria-label', mark.title);
    el.classList.add('has-sharh');
    el.appendChild(mark);
  }
  // односторонние текст-сектора — во всю ширину: основной текст книги (есть
  // только перевод) ИЛИ оригинал, перевод которого ещё не готов («awaiting»).
  // Помечаем структурно (по наличию контента), чтобы пережить смену видимости;
  // саму метку «идёт перевод» показывает CSS только в параллельном режиме.
  if (pair.type === 'text') {
    const present = book.languages.filter(l => pair[l] != null);
    if (present.length === 1) {
      el.classList.add('solo');
      if (present[0] === book.languages[0] && book.languages.length > 1) {
        el.classList.add('awaiting');
        el.title = 'Перевод готовится';
      }
    }
  }
  return el;
}

/* Отрисовка потока. Книга — одна глава: текст, «Следующая глава», сноски главы. Статья —
   шапка, все разделы подряд под своими заголовками, «Конец статьи», сноски всей статьи
   одним списком (у статьи они концевые, а не поглавные). */
function renderChapter() {
  detachMtCard();          // иначе innerHTML = '' уничтожит карточку вместе с обработчиками
  stream.innerHTML = '';
  streamOf = bookId;
  activeEl = null;
  applyHlMode();
  fnJump = null;
  document.body.classList.toggle('single-page', singlePage);
  const главы = inStream();
  fnShown = singlePage ? numberFootnotes(главы) : null;
  const сноски = [];
  let текста = 0;
  if (singlePage) {
    stream.appendChild(articleHead());
    // заголовки идут по манифесту, чтобы группы (записи без файла) встали на свои места
    book.chapters.forEach((ch, k) => {
      if (chHasFile(ch) && !главы.includes(k)) return;      // раздел не загрузился
      stream.appendChild(sectionHead(k));
      for (const pair of pairsOf(k)) {
        if (pair.type === 'footnote') { сноски.push([k, pair]); continue; }
        stream.appendChild(pairElement(pair, k)); текста++;
      }
    });
  } else {
    for (const pair of pairs) {
      if (pair.type === 'footnote') { сноски.push([chapterIndex, pair]); continue; }
      stream.appendChild(pairElement(pair, chapterIndex)); текста++;
    }
  }
  if (текста || сноски.length) {
    stream.appendChild(singlePage ? articleEnd() : chapterEndNav());
    const отклик = singlePage ? articleReact() : null;   // «Полезно» — после .art-end: по её низу считается доля
    if (отклик) stream.appendChild(отклик);
    const вопрос = singlePage ? articleAsk() : null;
    if (вопрос) stream.appendChild(вопрос);
    const дальше = singlePage ? articleNext() : null;
    if (дальше) stream.appendChild(дальше);
  }
  if (сноски.length) {
    const h = document.createElement('h2');
    h.className = 'fn-divider';
    h.textContent = 'Сноски';
    stream.appendChild(h);
    for (const [k, pair] of сноски) stream.appendChild(pairElement(pair, k));
  }
  if (!текста && !сноски.length) {
    const note = document.createElement('div');
    note.className = 'load-error';
    note.textContent =
      'Глава пуста: книга не размечена секторами Контракта (нет якорей <!-- sNNN -->). См. SPEC, раздел 3.';
    stream.appendChild(note);
  }
  applyVisibility();
  $('#btn-comic').hidden = !(book.view === 'comic' || stream.querySelector('.slides, figure.fig'));
  // проверяем ДО снятия: иначе режим «без огласовок» сам бы и спрятал свой переключатель
  const естьТашкиль = естьОгласовки(stream.textContent);
  if (settings.noTashkil) снятьТашкиль(stream);   // до сверки: она считает по показанному тексту
  const грТашкиль = $('#set-tashkil');
  if (грТашкиль) грТашкиль.hidden = !естьТашкиль;
  layoutSentences();   // по предложениям — до пометок: обёртки строк текст не меняют
  сверитьПометки();
  applyMarks();
  applyGloss();   // подстрочник кладётся последним — поверх уже покрашенных пометок
}

/* ===== видимость языков: both → <orig> → <trans> → quiz:<orig> → quiz:<trans> ===== */
// фактически показанный язык: в самопроверке 'quiz:<lang>' виден <lang>
function visibleLang() {
  return settings.visibility.startsWith('quiz:') ? settings.visibility.slice(5) : settings.visibility;
}

function applyVisibility() {
  if (!book) return;
  const quiz = settings.visibility.startsWith('quiz:');
  const vis = visibleLang();
  document.querySelectorAll('.member').forEach(m => {
    m.classList.toggle('lang-hidden', vis !== 'both' && m.getAttribute('lang') !== vis);
  });
  // сноски пер-язычные: целиком прячем сноску языка, который сейчас скрыт
  document.querySelectorAll('.pair.is-footnote[data-fnlang]').forEach(p => {
    p.classList.toggle('fn-hidden', vis !== 'both' && p.dataset.fnlang !== vis);
  });
  // в одноязычном режиме можно «подсмотреть» второй язык тапом по паре;
  // самопроверка — то же, но скрытый перевод обозначен заглушкой (CSS по data-quiz)
  document.body.toggleAttribute('data-peek', vis !== 'both');
  document.body.toggleAttribute('data-quiz', quiz);
  if (vis === 'both') clearPeeks();
  $('#btn-vis').textContent =
    quiz ? vis.toUpperCase() + '+?' :
    vis === 'both' ? displayLangs().map(l => l.toUpperCase()).join('+') : vis.toUpperCase();
}

function clearPeeks() {
  stream.querySelectorAll('.pair.peek').forEach(p => p.classList.remove('peek'));
}

function cycleVisibility() {
  // самопроверка есть только у двуязычных книг и работает в обе стороны
  const order = book.languages.length > 1
    ? ['both', ...book.languages, ...book.languages.map(l => 'quiz:' + l)]
    : ['both', ...book.languages];
  const cur = order.indexOf(settings.visibility);
  settings.visibility = order[(cur + 1) % order.length];
  saveSettings();
  clearPeeks(); // сменили язык — прежние подсмотры показывали бы теперь-скрытый
  applyVisibility();
  updateActive();
}

/* Видимая подсветка активной пары. В книге с переводом она держит глаз на паре
   «оригинал — перевод» (SPEC 5.3); в одноязычной только отвлекает — автор спросил,
   задумана ли рамка (18.10.2026). Активная пара при этом считается всегда: по ней
   ставится закладка и запоминается место — гасим лишь вид. */
function applyHlMode() {
  const m = settings.hlActive || 'auto';
  const off = m === 'never' || (m === 'auto' && !!book && book.languages.length < 2);
  document.body.classList.toggle('hl-off', off);
}

/* ===== активная пара (ближайшая к центру вьюпорта) ===== */
function updateActive() {
  const center = window.innerHeight / 2;
  let best = null;
  let bestDist = Infinity;
  for (const el of stream.querySelectorAll('.pair')) {
    const r = el.getBoundingClientRect();
    if (r.height === 0 || r.bottom < 0 || r.top > window.innerHeight) continue;
    const d = r.top <= center && r.bottom >= center
      ? 0
      : Math.min(Math.abs(r.top - center), Math.abs(r.bottom - center));
    if (d < bestDist) { bestDist = d; best = el; }
  }
  if (best !== activeEl) {
    if (activeEl) activeEl.classList.remove('active');
    activeEl = best;
    if (activeEl) activeEl.classList.add('active');
    updateBookmarkBtn();
  }
  if (singlePage && book) followSection();
  updateProgress();
  updatePageIndicator();
  rememberPosition();
}

/* Статья: «текущая глава» — раздел абзаца у центра экрана. За ней следуют отметка в
   оглавлении и заголовок в шапке: наверху, пока видна шапка статьи, там её название,
   дальше — название раздела, чтобы на длинной странице было видно, где находишься. */
function followSection() {
  if (activeEl) {
    const ci = chapterOf(activeEl);
    if (ci !== chapterIndex) { chapterIndex = ci; pairs = pairsOf(ci); markTocCurrent(); }
  }
  const шапка = stream.querySelector('.art-head');
  // шапка статьи ещё видна под панелью (панель на телефоне в две строки — мерим, а не помним число)
  const вверху = !activeEl || (шапка && шапка.getBoundingClientRect().bottom > $('#topbar').offsetHeight + 24);
  const t = pickTitle((вверху ? book.title : (book.chapters[chapterIndex] || {}).title) || book.title);
  const el = $('#chapter-title');
  if (el.textContent !== t) el.textContent = t;
}

/* «Дочитал» — когда на экран поднялся конец текста, а не «доля от 97%»: у книги доля идёт
   по главам, и в книге из 37 глав 97% набегают уже на пороге последней главы. У статьи
   конец текста и есть доля (она считается до «Конца статьи»), у книги — надпись «Конец
   книги» под последней главой. Отметка ставится один раз и не снимается (doneAt). */
const READ_DONE = 97;   // с этой доли статья дочитана; дочитанную открываем сначала (openBook)
function doneAt(l) {
  if (!l || !l.ts) return 0;
  if ('done' in l) return l.done || 0;
  // место записано до v85: отметки ещё не было, а доля писалась только у статьи
  return typeof l.pct === 'number' && l.pct >= READ_DONE ? l.ts : 0;
}
// состояние по записи о месте: 'none' — не читал, 'reading' — читает, 'done' — дочитал
function stateOf(l) {
  if (!l || !l.ts) return 'none';
  if (doneAt(l)) return 'done';
  /* Запись до v85 (без отметки `done`) писалась при каждом открытии, и «открыл и ушёл» в
     ней от «читаю» не отличить — судим по месту: статья с нулевой долей, книга на первых
     абзацах первой главы. Иначе после обновления ряд «Продолжить» у давнего читателя
     заполнился бы всем, что он когда-либо открывал, с подписью «0%». */
  if (!('done' in l)) {
    if (typeof l.pct === 'number') { if (l.pct < 1) return 'none'; }
    else if (!l.chapter && !l.frame && /^s0*[1-4]$/.test(l.sector || '')) return 'none';
  }
  return 'reading';
}
let bookPct = 0;
let atEnd = false;      // на экране конец текста этой записи
let inOrder = false;    // в главу книги пришли по порядку, из предыдущей (ставит loadChapter)
let streamOf = null;    // id записи, чей текст сейчас в потоке (см. rememberPosition)
function updateProgress() {
  if (!book || !book.chapters.length) { bookPct = 0; atEnd = false; return; }
  /* У книги прогресс — глава плюс доля главы. У статьи — доля прокрутки до КОНЦА ТЕКСТА,
     а не до конца страницы: ниже лежат сноски всей статьи (у «Фатихи» это половина
     объёма), и с ними дочитанная статья показывала бы 60%. */
  const конец = singlePage ? stream.querySelector('.art-end') : null;
  const max = конец
    ? конец.getBoundingClientRect().bottom + window.scrollY - window.innerHeight
    : document.documentElement.scrollHeight - window.innerHeight;
  const cf = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : (singlePage ? 1 : 0);
  bookPct = Math.round((singlePage ? cf : (chapterIndex + cf) / book.chapters.length) * 100);
  if (singlePage) {
    /* Короткая статья целиком на экране — дочитана с порога. Но пока грузятся картинки,
       высота страницы не окончательна: статья из кадров на миг «умещается» вся. */
    atEnd = bookPct >= READ_DONE && !(max <= 0 && [...stream.querySelectorAll('img')].some(i => !i.complete));
  } else if (book.view === 'comic') {
    atEnd = false;   // комикс читают кадрами: «дочитано» ставит comicRender на последнем кадре
  } else {
    /* «Конец книги» стоит только под последней главой. Если она короткая (приложение,
       указатель), надпись видна сразу — и заход в неё из оглавления сделал бы книгу
       прочитанной навсегда. Поэтому конец засчитывается, когда в главу пришли по порядку
       либо долистали её (прокрутка дальше полэкрана). */
    const метка = stream.querySelector('.ch-end-done');
    const r = метка && метка.getBoundingClientRect();
    atEnd = !!r && r.height > 0 && r.top < window.innerHeight
      && (inOrder || window.scrollY > window.innerHeight / 2);
  }
  document.body.style.setProperty('--progress', bookPct + '%');
}

/* позиция чтения сохраняется с задержкой — не дёргать localStorage на каждый кадр */
let posSaveTick = null;
function rememberPosition() {
  if (!book || !activeEl || loading) return; // во время загрузки activeEl может быть из старой главы
  /* Открывается следующая запись, а в потоке ещё текст прежней (он стоит, пока не придёт
     новый): её место и её «дочитано» записались бы под чужим id. Так статья, открытая из
     «Что читать дальше», оказалась бы прочитанной, не будучи открытой. */
  if (streamOf !== bookId) return;
  const было = getLast(bookId);
  const глава = chapterOf(activeEl);
  /* Открыл и ушёл — ещё не «читаю»: пока читатель стоит у самого начала, время и долю не
     пишем, и запись не попадает в ряд «Продолжить» с подписью «0%». Начал — значит
     прокрутил на полэкрана, ушёл дальше первой главы или увидел конец (короткий текст
     целиком на экране). Начатое остаётся начатым, даже если вернулись к началу. */
  const начато = stateOf(было) !== 'none' || atEnd || window.scrollY > window.innerHeight / 2
    || (!singlePage && глава !== nextReadable(-1, 1));
  if (!начато) return;
  const место = { chapter: глава, sector: activeEl.dataset.id, page: currentPage(), ts: Date.now() };
  место.pct = bookPct;   // доля прочитанного: лента, ряд «Продолжить»
  место.done = doneAt(было) || (atEnd ? Date.now() : 0);   // чипы «Читаю / Прочитано»
  setLast(bookId, место);
  if (atEnd) statFinished(bookId);
  if (posSaveTick) clearTimeout(posSaveTick);
  posSaveTick = setTimeout(saveSettings, 500);
}

function currentPage() {
  let el = activeEl;
  while (el && el.dataset.page == null) el = el.previousElementSibling;
  return el ? Number(el.dataset.page) : null;
}

function updatePageIndicator() {
  const p = currentPage();
  // нет маркера страницы (статьи, главы без <!-- pN -->) — не показываем «стр. —»
  const pg = p != null ? 'стр. ' + p : null;
  $('#page-indicator').textContent = book
    ? (pg ? `${pg} · ${bookPct}%` : `${bookPct}%`)
    : (pg || '');
  $('#btn-scan').hidden = !(book && book.hasImages && p != null);
}

let scrollTick = false;
function queueActive() {
  if (goalTimer) goalAct = Date.now();   // «Цель на день»: прокрутка — действие читателя; цель выключена — таймера нет
  if (scrollTick) return;
  scrollTick = true;
  requestAnimationFrame(() => { scrollTick = false; updateActive(); });
}
window.addEventListener('scroll', queueActive, { passive: true });
window.addEventListener('resize', () => { applyLayout(); updateActive(); });

/* ===== ЛИСТАЛКА: > [!slides] (разметка — parser.js renderSlides) =====
 * Лента — родная прокрутка со щелчком по кадрам (CSS), здесь только кнопки, точки,
 * счётчик и «во весь экран». Состояние кадра не храним: номер всегда считается из
 * scrollLeft, поэтому листалка переживает перерисовку главы без забот.
 * Свайп внутри листалки главу не листает (см. touchstart свайпа глав). */
function slidesIndex(box) {
  const tr = box.querySelector('.sl-track');
  const first = tr.children[0], second = tr.children[1];
  const step = second ? second.offsetLeft - first.offsetLeft : tr.clientWidth;
  // у последнего кадра прокрутка упирается в край раньше, чем на целый шаг
  if (tr.scrollLeft >= tr.scrollWidth - tr.clientWidth - 2) return tr.children.length - 1;
  return Math.max(0, Math.round(tr.scrollLeft / (step || 1)));
}
function slidesGo(box, i) {
  const tr = box.querySelector('.sl-track');
  const n = tr.children.length;
  i = Math.max(0, Math.min(n - 1, i));
  tr.scrollTo({ left: tr.children[i].offsetLeft - tr.children[0].offsetLeft });
}
function slidesSync(box) {
  const n = +box.dataset.n || 1;
  const i = slidesIndex(box);
  // высота ленты — по текущему кадру (иначе её задаёт самый высокий кадр, и под
  // альбомной картинкой зияет пустота); стрелки — по середине картинки
  const tr = box.querySelector('.sl-track'), sl = tr.children[i], img = sl && sl.querySelector('img');
  // кадр ещё грузится — не мерить пустую картинку (лента схлопнулась бы до подписи)
  const готов = img && img.complete && img.naturalWidth > 0;
  if (готов) img.dataset.ok = '1';   // снять заглушку размера (картинка могла прийти из кеша раньше слушателя)
  tr.style.height = готов && sl.offsetHeight ? sl.offsetHeight + 'px' : '';
  if (готов) box.style.setProperty('--sl-mid', (img.offsetHeight / 2) + 'px');
  // лента не шире «кадр + 12 %»: следующий кадр виден узкой полоской, а не полкадром
  if (готов && !box.classList.contains('sl-full-on') && sl.offsetWidth > 40)
    box.style.setProperty('--sl-max', Math.round(sl.offsetWidth / 0.88) + 'px');
  const cnt = box.querySelector('.sl-count');
  if (cnt) cnt.textContent = (i + 1) + ' / ' + n;
  const prev = box.querySelector('.sl-prev'), next = box.querySelector('.sl-next');
  if (prev) prev.disabled = i === 0;
  if (next) next.disabled = i === n - 1;
  box.querySelectorAll('.sl-dot').forEach((d, k) => d.setAttribute('aria-current', String(k === i)));
}
function slidesFull(box, on) {
  const i = slidesIndex(box);
  box.classList.toggle('sl-full-on', on);
  document.body.classList.toggle('sl-full-open', on);
  const b = box.querySelector('.sl-full');
  if (b) { b.textContent = on ? '✕' : '⤢'; b.setAttribute('aria-label', on ? 'Свернуть' : 'Во весь экран'); }
  // ширина кадра поменялась — вернуть тот же кадр на место без анимации
  const tr = box.querySelector('.sl-track');
  tr.style.scrollBehavior = 'auto';
  tr.scrollLeft = tr.children[i].offsetLeft - tr.children[0].offsetLeft;
  tr.style.scrollBehavior = '';
  slidesSync(box);
  if (on) box.focus({ preventScroll: true });
}
// scroll не всплывает — ловим на погружении
document.addEventListener('scroll', e => {
  const tr = e.target;
  if (tr && tr.classList && tr.classList.contains('sl-track')) slidesSync(tr.closest('.slides'));
}, true);
// картинки грузятся лениво: высоту листалки уточняем, когда кадр пришёл (load не всплывает)
document.addEventListener('load', e => {
  const img = e.target;
  if (img && img.tagName === 'IMG' && img.closest('.sl-slide')) { img.dataset.ok = '1'; slidesSync(img.closest('.slides')); }
  // картинка в тексте пришла — высота страницы другая: долю и «конец на экране» пересчитать
  if (img && img.tagName === 'IMG' && book && stream.contains(img)) queueActive();
}, true);
window.addEventListener('resize', () => document.querySelectorAll('.slides').forEach(slidesSync));
// стрелки ←/→ листают кадры, пока листалка в фокусе или раскрыта; Esc — свернуть.
// Погружение: иначе общий обработчик клавиш успел бы перелистнуть главу
document.addEventListener('keydown', e => {
  const box = document.querySelector('.slides.sl-full-on')
    || (document.activeElement && document.activeElement.closest && document.activeElement.closest('.slides'));
  if (!box) return;
  if (e.key === 'Escape' && box.classList.contains('sl-full-on')) {
    e.preventDefault(); e.stopPropagation(); slidesFull(box, false); return;
  }
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
  e.preventDefault(); e.stopPropagation();
  slidesGo(box, slidesIndex(box) + (e.key === 'ArrowRight' ? 1 : -1));
}, true);
// true — нажатие разобрано листалкой
function slidesClick(e) {
  const box = e.target.closest('.slides');
  if (!box) return false;
  const full = e.target.closest('.sl-full');
  const tapImg = e.target.closest('.sl-slide img') && !box.classList.contains('sl-full-on');
  if ((full || tapImg) && book && book.view === 'comic') {
    // один полноэкранный режим на книгу-комикс: комикс с этого же кадра, с переходом между главами
    const tr = box.querySelector('.sl-track'), img = tr.children[slidesIndex(box)].querySelector('img');
    openComic(chapterIndex, img ? img.getAttribute('src') : 0);
    return true;
  }
  if (full) { slidesFull(box, !box.classList.contains('sl-full-on')); return true; }
  const step = e.target.closest('.sl-nav');
  if (step) { slidesGo(box, slidesIndex(box) + Number(step.dataset.step)); return true; }
  const dot = e.target.closest('.sl-dot');
  if (dot) { slidesGo(box, Number(dot.dataset.go)); return true; }
  if (e.target.closest('.sl-slide img') && !box.classList.contains('sl-full-on')) { slidesFull(box, true); return true; }
  return false;
}

/* ===== КОМИКС: книга кадр за кадром во весь экран (SPEC 3.4e) =====
 * Включается в book.json: "view": "comic" — книга открывается сразу в этом режиме;
 * у прочих книг с картинками его можно открыть кнопкой «▶ Листать».
 * Кадры берутся из уже отрисованной главы, отдельного формата нет: кадр листалки и
 * иллюстрация — кадр-картинка с подписью; текст между ними — кадр-карточка (короткие
 * абзацы сливаются); начало главы — титульный кадр. Сноски в комикс не идут.
 * Главы стыкуются: за последним кадром главы — первый следующей. Место — {chapter, frame}. */
const comic = { ci: 0, i: 0, frames: [], start: new Map(), order: [], total: 0 };
const comicCache = new Map();     // ci → кадры (на время открытой книги)
function comicLang() {
  return settings.visibility !== 'both' ? visibleLang() : book.languages[book.languages.length > 1 ? 1 : 0];
}
async function comicFrames(ci) {
  if (comicCache.has(ci)) return comicCache.get(ci);
  const data = await loadChapterData(ci);
  const lang = comicLang();
  const frames = [];
  if (book.chapters.length > 1) frames.push({ t: 'title', ci });
  let buf = [], len = 0;
  const flush = () => { if (buf.length) frames.push({ t: 'text', html: buf.join('') }); buf = []; len = 0; };
  const pushImg = fig => {
    const img = fig.querySelector('img'); if (!img) return;
    const cap = fig.querySelector('figcaption');
    frames.push({ t: 'img', src: img.getAttribute('src'), alt: img.getAttribute('alt') || '', cap: cap ? cap.innerHTML : '' });
  };
  const div = document.createElement('div');
  for (const pair of data.pairs) {
    if (pair.type !== 'text' || !pair[lang]) continue;
    div.innerHTML = pair[lang];
    div.querySelectorAll('.fnref').forEach(b => b.remove());       // сносок в комиксе нет
    for (const el of [...div.children]) {
      const figs = el.matches('figure') ? [el] : [...el.querySelectorAll('figure.sl-slide, figure.fig')];
      if (figs.length) {
        flush();
        if (el.classList.contains('slides')) {               // заголовок листалки — карточкой перед кадрами
          const tt = el.querySelector('.sl-title');
          const same = tt && tt.textContent.trim() === pickTitle(book.chapters[ci].title).trim();   // не повторять титул главы
          if (tt && !same) frames.push({ t: 'text', html: '<h3>' + tt.innerHTML + '</h3>' });
        }
        figs.forEach(pushImg);
        continue;
      }
      if (!el.textContent.trim()) continue;
      buf.push(el.outerHTML); len += el.textContent.length;
      if (len > 650) flush();
    }
    if (len > 380) flush();
  }
  flush();
  comicCache.set(ci, frames);
  return frames;
}
function comicOpen() { return !$('#comic').hidden; }
function comicRender() {
  const f = comic.frames[comic.i]; if (!f) return;
  const st = $('#cm-stage');
  st.innerHTML = '';
  let cap = '';
  if (f.t === 'img') {
    const img = document.createElement('img');
    img.src = f.src; img.alt = f.alt; img.draggable = false;
    img.addEventListener('load', () => comicRotateHint(img));
    st.appendChild(img); cap = f.cap;
  } else if (f.t === 'title') {
    const d = document.createElement('div'); d.className = 'cm-title';
    d.innerHTML = '<small></small><h2></h2>';
    d.querySelector('small').textContent = pickTitle(book.title);
    d.querySelector('h2').textContent = pickTitle(book.chapters[f.ci].title);
    st.appendChild(d);
  } else {
    const d = document.createElement('div'); d.className = 'cm-text member';
    d.setAttribute('lang', comicLang()); d.dir = book.rtl.includes(comicLang()) ? 'rtl' : 'ltr';
    d.innerHTML = f.html; st.appendChild(d);
  }
  $('#cm-cap').innerHTML = cap;
  const g = (comic.start.get(comic.ci) || 0) + comic.i;            // номер кадра в книге
  $('#cm-count').textContent = (g + 1) + ' / ' + comic.total;
  const rg = $('#cm-range'); rg.max = String(comic.total); rg.value = String(g + 1);
  $('#cm-ch').value = String(comic.ci);
  $('#cm-prev').disabled = comic.i === 0 && nextReadable(comic.ci, -1) < 0;
  $('#cm-next').disabled = comic.i === comic.frames.length - 1 && nextReadable(comic.ci, 1) < 0;
  const nx = comic.frames[comic.i + 1];                       // подгрузить следующий кадр заранее
  if (nx && nx.t === 'img') { const pre = new Image(); pre.src = nx.src; }
  /* Место в комиксе — кадр. Листание кадров прокрутки не даёт, поэтому долю, время и
     «дочитано» пишем здесь (иначе в «Продолжить» стояла бы доля на момент открытия).
     Первый кадр — ещё не «читаю», как и у текста (см. rememberPosition). */
  const было = getLast(bookId);
  const место = { chapter: comic.ci, frame: comic.i };
  if (g > 0 || (было && было.ts)) {
    место.ts = Date.now();
    место.pct = comic.total > 1 ? Math.round(g / (comic.total - 1) * 100) : 100;
    место.done = doneAt(было) || (g >= comic.total - 1 ? Date.now() : 0);
  }
  setLast(bookId, место); saveSettings();
  if (g >= comic.total - 1) statFinished(bookId);
}
async function comicGoto(ci, i) {
  comic.frames = await comicFrames(ci);
  if (!comic.frames.length) comic.frames = [{ t: 'title', ci }];
  comic.ci = ci;
  comic.i = i === 'last' ? comic.frames.length - 1 : Math.max(0, Math.min(i | 0, comic.frames.length - 1));
  comicRender();
}
async function comicStep(d) {
  const j = comic.i + d;
  if (j >= 0 && j < comic.frames.length) { comic.i = j; comicRender(); return; }
  const nci = nextReadable(comic.ci, d > 0 ? 1 : -1);
  if (nci >= 0) await comicGoto(nci, d > 0 ? 0 : 'last');
}
/* Кадры всех глав — сразу: сквозной счёт «кадр N из всех» и ползунок по всей книге.
   Главы — это маленькие .md (а картинки грузятся только при показе), так что дёшево. */
async function comicIndex() {
  comic.start.clear(); comic.order = []; let n = 0;
  for (let k = 0; k < book.chapters.length; k++) {
    if (!chHasFile(book.chapters[k])) continue;
    let fr; try { fr = await comicFrames(k); } catch { fr = []; }
    comic.start.set(k, n); comic.order.push([k, n, fr.length || 1]); n += fr.length || 1;
  }
  comic.total = n;
}
// at — номер кадра в главе, 'last', или src картинки (открыть на этом кадре листалки)
async function openComic(ci, at) {
  const sel = $('#cm-ch'); sel.innerHTML = '';
  book.chapters.forEach((ch, k) => {
    if (!chHasFile(ch)) return;
    const o = document.createElement('option'); o.value = String(k); o.textContent = pickTitle(ch.title); sel.appendChild(o);
  });
  openOverlay($('#comic'));
  document.body.classList.add('comic-open');
  comic.hinted = false;
  await comicIndex();
  if (typeof at === 'string' && at !== 'last') {
    const fr = await comicFrames(ci);
    at = Math.max(0, fr.findIndex(f => f.t === 'img' && f.src === at));
  }
  await comicGoto(ci, at);
}
/* «Поверните телефон»: широкий кадр на вертикальном экране мелок. Раз за открытие
   комикса, первые три открытия; гаснет через 3 с или сразу после поворота. */
let rotateHintTimer = null;
function comicRotateHint(img) {
  if (comic.hinted || (settings.rotateHints || 0) >= 3) return;
  if (!(img.naturalWidth > img.naturalHeight * 1.2 && innerHeight > innerWidth)) return;
  comic.hinted = true;
  settings.rotateHints = (settings.rotateHints || 0) + 1; saveSettings();
  const h = $('#cm-hint'); h.classList.remove('fade'); h.hidden = false;
  clearTimeout(rotateHintTimer);
  rotateHintTimer = setTimeout(hideRotateHint, 3000);
}
function hideRotateHint() {
  const h = $('#cm-hint'); if (h.hidden) return;
  h.classList.add('fade'); setTimeout(() => { h.hidden = true; }, 400);
}
window.addEventListener('resize', () => { if (innerWidth > innerHeight) hideRotateHint(); });
function comicGlobal(g) {        // сквозной номер → [глава, кадр]
  for (const [k, s, len] of comic.order) if (g < s + len) return [k, g - s];
  const last = comic.order[comic.order.length - 1]; return [last[0], last[2] - 1];
}
function closeComic(fromUi) {
  $('#comic').hidden = true;
  document.body.classList.remove('comic-open');
  if (fromUi) consumeOverlayMark();
  if (book && comic.ci !== chapterIndex) loadChapter(comic.ci);   // текст — на той главе, где листали
}
$('#btn-comic').addEventListener('click', () => {
  const last = getLast(bookId) || {};
  openComic(chapterIndex, last.chapter === chapterIndex ? last.frame || 0 : 0);
});
$('#cm-close').addEventListener('click', () => closeComic(true));
$('#cm-prev').addEventListener('click', () => comicStep(-1));
$('#cm-next').addEventListener('click', () => comicStep(1));
$('#cm-ch').addEventListener('change', e => comicGoto(Number(e.target.value), 0));
$('#cm-range').addEventListener('input', e => {
  const [k, i] = comicGlobal(Number(e.target.value) - 1);
  if (k === comic.ci) { comic.i = i; comicRender(); } else comicGoto(k, i);
});
// тап: левая треть — назад, остальное — вперёд (по карточке текста тап не листает — её читают)
$('#cm-stage').addEventListener('click', e => {
  if (e.target.closest('.cm-text') || !window.getSelection().isCollapsed) return;
  const r = $('#cm-stage').getBoundingClientRect();
  comicStep(e.clientX - r.left < r.width / 3 ? -1 : 1);
});
{
  let x0 = null, y0 = 0;
  $('#comic').addEventListener('touchstart', e => {
    if (e.touches.length !== 1 || e.target.closest('input, select')) { x0 = null; return; }
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY;
  }, { passive: true });
  $('#comic').addEventListener('touchend', e => {
    if (x0 == null) return;
    const t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0; x0 = null;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) comicStep(dx < 0 ? 1 : -1);
  }, { passive: true });
}
// клавиши — на погружении, раньше обработчика глав и листалки
document.addEventListener('keydown', e => {
  if (!comicOpen()) return;
  const k = e.key;
  if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); closeComic(true); return; }
  if (k === 'ArrowRight' || k === 'PageDown' || (k === ' ' && !e.target.closest?.('select'))) { e.preventDefault(); e.stopPropagation(); comicStep(1); }
  else if (k === 'ArrowLeft' || k === 'PageUp') { e.preventDefault(); e.stopPropagation(); comicStep(-1); }
}, true);

/* ===== ЯСНЫЙ РАЗБОР: статья по шагам во весь экран (SPEC 3.4h) =====
 * Третий способ прочитать статью — между «Кратко» (министатья) и «Полностью» (сама статья).
 * Кадры — не из отрисованной главы, как у комикса, а из отдельного файла при статье
 * (`book.json` → "razbor"): это выжимка автора, а не другой показ того же текста.
 * Листается как комикс (свайп, тап по третям, ←/→, пробел; Esc и «назад» — к статье),
 * но кадр — вёрстка в теме читалки, а не картинка на тёмном фоне.
 * ⚠ Пройденный разбор статью «прочитанной» не делает: место в разборе помним отдельно
 * (`settings.razborAt`), а `settings.last` — про текст статьи. */
const rz = { data: null, i: 0, answers: new Map() };
let rzCache = null;                                   // { id, file, data } — разбор открытой записи
const RZ_CAVEAT = { ijtihad: 'Иджтихад автора', khilaf: 'Разногласие', limits: 'Границы вывода' };
function rzLang() { return book.languages.includes('ru') ? 'ru' : book.languages[book.languages.length - 1]; }
// разбор — у статьи: у книги и комикса кнопки нет, и ссылка ?razbor= на них не открывает его
function hasRazbor() { return Boolean(book && singlePage && razborFile(book, rzLang())); }
function razborOpen() { return !$('#razbor').hidden; }
// «Ясный разбор · 3 мин»: минуты — из реестра (gen-meta.js), чтобы не ждать файл ради подписи
function razborLabel(e) {
  const w = e && e.razbor && e.razbor.words;
  return w ? `Ясный разбор · ${Math.max(1, Math.round(w / READ_WPM))} мин` : 'Ясный разбор';
}
async function loadRazbor() {
  const file = razborFile(book, rzLang());
  if (!file) return null;
  if (rzCache && rzCache.id === bookId && rzCache.file === file) return rzCache.data;
  const моя = bookId;
  const data = JSON.parse(await fetchBookText(base + file));
  if (моя !== bookId) return null;                    // пока грузилось, ушли в другую запись
  if (!data || !Array.isArray(data.frames) || !data.frames.length) throw new Error('в разборе нет кадров');
  rzCache = { id: bookId, file, data };
  return data;
}
const rzUrl = i => location.pathname + '?book=' + encodeURIComponent(bookId) + '&razbor=' + (i + 1);

/* at — номер кадра с нуля; null — где остановились (пройденный до конца — сначала).
   fromHistory — адрес уже стоит на маркере панели (шаг «вперёд» по истории): нового
   шага не кладём, иначе в истории стало бы два разбора подряд. */
async function openRazbor(at = null, opts = {}) {
  if (!hasRazbor()) return;
  let data;
  try { data = await loadRazbor(); } catch (err) { console.warn('разбор:', err); toast('Разбор не загрузился'); return; }
  if (!data) return;
  rz.data = data;
  rz.answers = new Map();
  const n = data.frames.length;
  const место = (settings.razborAt || {})[bookId];
  // номер мимо разбора (кадры убавились, опечатка в ссылке) — с начала
  let i = at != null ? (at < n ? at : 0) : (Number.isInteger(место) && место < n - 1 ? место : 0);
  rz.i = Math.max(0, Math.min(i | 0, n - 1));
  const el = $('#razbor');
  $('#rz-name').textContent = data.title || pickTitle(book.title);
  rz.back = document.activeElement;                  // куда вернуть фокус после закрытия
  if (opts.fromHistory) { el.hidden = false; overlayMark = true; } else openOverlay(el);
  document.body.classList.add('razbor-open');
  /* Фокус — в разбор: иначе он остаётся на кнопке «Ясный разбор» под панелью, и пробел
     нажимал её снова вместо «дальше», а Tab уходил в статью за панелью. */
  $('#rz-stage').focus({ preventScroll: true });
  $('#rz-bar').innerHTML = '';
  for (let k = 0; k < n; k++) $('#rz-bar').appendChild(document.createElement('i'));
  rzRender();
}
function closeRazbor(fromUi) {
  $('#razbor').hidden = true;
  document.body.classList.remove('razbor-open');
  if (rz.back && rz.back.isConnected) rz.back.focus({ preventScroll: true });
  rz.back = null;
  if (fromUi) consumeOverlayMark();
}
function rzStep(d) {
  const j = rz.i + d;
  if (!rz.data || j < 0 || j >= rz.data.frames.length) return;
  rz.i = j; rzRender();
}

// маленькие строители кадра: текст — через inlineMd (он же экранирует), арабский — как есть
function rzEl(tag, cls, md) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (md != null) {
    e.innerHTML = inlineMd(String(md));
    // сносок и глоссария в кадре нет (адрес — в "ref"): кнопки без обработчика не оставляем
    e.querySelectorAll('.fnref').forEach(b => b.remove());
    e.querySelectorAll('.gterm').forEach(b => b.replaceWith(b.textContent));
  }
  return e;
}
function rzArabic(text, quran) {
  const p = document.createElement('p');
  p.className = 'rz-ar' + (quran ? ' rz-quran' : '');
  p.lang = 'ar'; p.dir = 'rtl';
  p.textContent = quran ? '﴿' + text + '﴾' : text;
  return p;
}
// текст довода: арабский, перевод, адрес — у довода, у возражения и у ответа на него
function rzText(box, part, quran) {
  if (part.ar) box.appendChild(rzArabic(part.ar, quran));
  if (part.tr) box.appendChild(rzEl('p', 'rz-tr', part.tr));
  if (part.ref) box.appendChild(rzEl('p', 'rz-ref', part.ref));
}
function rzGoArticle(c, s) {
  closeRazbor(true);
  const ci = Number.isInteger(c) ? c - 1 : 0;
  loadChapter(Math.max(0, Math.min(ci, book.chapters.length - 1)), s || undefined);
}
function rzButton(cls, text, on) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = cls;
  setTextSlw(b, text);
  b.addEventListener('click', on);
  return b;
}

function rzFrame(f, i) {
  const fr = document.createElement('article');
  fr.className = 'rz-frame rz-' + f.type;
  const kicker = t => fr.appendChild(rzEl('div', 'rz-kicker', t));
  const title = () => { if (f.title) fr.appendChild(rzEl('h2', 'rz-title', f.title)); };
  switch (f.type) {
    case 'question':
      kicker('Ясный разбор');
      title();
      if (f.text) fr.appendChild(rzEl('p', 'rz-sub', f.text));
      break;
    case 'position':
      kicker(f.title || 'Ответ');
      fr.appendChild(rzEl('p', 'rz-lead', f.text));
      break;
    case 'proof': {
      if (f.n) { const n = rzEl('div', 'rz-num'); n.textContent = f.n; fr.appendChild(n); }
      title();
      const sheet = rzEl('div', 'rz-sheet');
      if (f.text) sheet.appendChild(rzEl('p', 'rz-tr', f.text));
      rzText(sheet, f, f.quran);
      fr.appendChild(sheet);
      if (f.note) fr.appendChild(rzEl('p', 'rz-note', f.note));
      break;
    }
    case 'objection': {
      kicker('Возражение');
      title();
      for (const [k, подпись] of [['claim', 'Скажут'], ['answer', 'Ответим']]) {
        const part = f[k] || {};
        const box = rzEl('div', 'rz-part rz-' + k);
        box.appendChild(rzEl('div', 'rz-part-h', подпись));
        if (part.text) box.appendChild(rzEl('p', 'rz-ptext', part.text));
        rzText(box, part, part.quran);
        fr.appendChild(box);
      }
      break;
    }
    case 'scheme':
      title();
      if (Array.isArray(f.rows) && f.rows.length) {
        const rows = rzEl('div', 'rz-rows');
        f.rows.forEach(r => {
          const row = rzEl('div', 'rz-row');
          if (r.label) row.appendChild(rzEl('b', null, r.label));
          row.appendChild(rzEl('span', null, r.text));
          rows.appendChild(row);
        });
        fr.appendChild(rows);
      } else if (f.img) {
        const img = document.createElement('img');
        img.src = base + f.img; img.alt = f.title || ''; img.className = 'rz-img';
        fr.appendChild(img);
      }
      if (f.text) fr.appendChild(rzEl('p', 'rz-note', f.text));
      break;
    case 'summary':
      title();
      if (Array.isArray(f.fork)) {
        const fork = rzEl('div', 'rz-fork');
        f.fork.forEach(r => {
          const row = rzEl('div', 'rz-branch');
          row.append(rzEl('span', 'rz-if', r.if), rzEl('span', 'rz-then', r.then));
          fork.appendChild(row);
        });
        fr.appendChild(fork);
      }
      if (f.text) fr.appendChild(rzEl('p', 'rz-sub', f.text));
      if (f.quote) fr.appendChild(rzEl('blockquote', 'rz-quote', f.quote));
      break;
    case 'caveat':
      kicker(RZ_CAVEAT[f.kind] || 'Оговорка');
      title();
      fr.appendChild(rzEl('p', 'rz-lead', f.text));
      break;
    case 'check': {
      kicker('Проверь себя');
      if (f.title && f.title !== 'Проверь себя') title();
      fr.appendChild(rzEl('p', 'rz-q', f.q));
      const opts = rzEl('div', 'rz-options');
      const why = rzEl('p', 'rz-why');
      why.setAttribute('aria-live', 'polite');
      const показать = k => {
        rz.answers.set(i, k);
        [...opts.children].forEach((b, j) => {
          b.classList.toggle('chosen', j === k);
          b.classList.toggle('ok', j === k ? f.options[j].ok === true : false);
          b.classList.toggle('wrong', j === k && f.options[j].ok !== true);
          b.setAttribute('aria-pressed', String(j === k));
        });
        const o = f.options[k];
        why.innerHTML = '';
        why.appendChild(rzEl('b', null, o.ok ? 'Верно.' : 'Неверно.'));
        if (o.why) why.append(' ', rzEl('span', null, o.why.replace(/^(Верно|Неверно)\.\s*/, '')));
        why.className = 'rz-why ' + (o.ok ? 'ok' : 'wrong');
      };
      (f.options || []).forEach((o, k) => opts.appendChild(rzButton('rz-option', o.text, () => показать(k))));
      fr.append(opts, why);
      if (rz.answers.has(i)) показать(rz.answers.get(i));
      break;
    }
    case 'next': {
      title();
      if (f.text) fr.appendChild(rzEl('p', 'rz-sub', f.text));
      const list = rzEl('div', 'rz-links');
      for (const l of f.links || []) {
        const ch = book.chapters[(l.c | 0) - 1];
        const подпись = l.label || (ch ? pickTitle(ch.title || {}) : 'Раздел ' + l.c);
        list.appendChild(rzButton('rz-link', подпись + ' →', () => rzGoArticle(l.c, l.s)));
      }
      fr.appendChild(list);
      break;
    }
    default:
      if (f.title) title();
      if (f.text) fr.appendChild(rzEl('p', 'rz-sub', f.text));
  }
  // откуда кадр взят — одно касание до этого места полной статьи
  if (f.src && f.type !== 'next') {
    fr.appendChild(rzButton('rz-more', 'Подробнее в статье →', () => rzGoArticle(f.src.c, f.src.s)));
  }
  return fr;
}

function rzRender() {
  const frames = rz.data.frames, n = frames.length;
  const st = $('#rz-stage');
  st.innerHTML = '';
  const fr = rzFrame(frames[rz.i], rz.i);
  if (rz.i === n - 1) {                                 // последний кадр: куда дальше
    const end = rzEl('div', 'rz-end');
    end.append(
      rzButton('rz-end-main', 'Читать полностью', async () => { closeRazbor(true); await settleBack(); window.scrollTo({ top: 0 }); }),
      rzButton('rz-end-again', 'Ещё раз', () => { rz.i = 0; rz.answers.clear(); rzRender(); }));
    fr.appendChild(end);
  }
  st.appendChild(fr);
  st.scrollTop = 0;
  [...$('#rz-bar').children].forEach((b, k) => { b.className = k < rz.i ? 'done' : k === rz.i ? 'now' : ''; });
  $('#rz-count').textContent = `${rz.i + 1} / ${n}`;
  $('#rz-prev').disabled = rz.i === 0;
  $('#rz-next').disabled = rz.i === n - 1;
  settings.razborAt = settings.razborAt || {};
  settings.razborAt[bookId] = rz.i;
  saveSettings();
  // адрес кадра — на месте, без новых шагов истории (SPEC 5.9)
  try { history.replaceState(history.state, '', rzUrl(rz.i)); } catch { /* Safari: лимит замен адреса — не беда */ }
}
$('#rz-close').addEventListener('click', () => closeRazbor(true));
$('#rz-prev').addEventListener('click', () => rzStep(-1));
$('#rz-next').addEventListener('click', () => rzStep(1));
// тап: левая треть — назад, остальное — вперёд; кнопки и выделение текста не листают
$('#rz-stage').addEventListener('click', e => {
  if (e.target.closest('button, a, input, select') || !window.getSelection().isCollapsed) return;
  const r = $('#rz-stage').getBoundingClientRect();
  rzStep(e.clientX - r.left < r.width / 3 ? -1 : 1);
});
{
  let x0 = null, y0 = 0;
  $('#razbor').addEventListener('touchstart', e => {
    if (e.touches.length !== 1) { x0 = null; return; }
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY;
  }, { passive: true });
  $('#razbor').addEventListener('touchend', e => {
    if (x0 == null) return;
    const t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0; x0 = null;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) rzStep(dx < 0 ? 1 : -1);
  }, { passive: true });
}
// клавиши — на погружении, раньше обработчика глав; пробел на кнопке нажимает кнопку
document.addEventListener('keydown', e => {
  if (!razborOpen()) return;
  const k = e.key;
  if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); closeRazbor(true); return; }
  if ((k === ' ' || k === 'Enter') && e.target.closest?.('button')) return;
  // длинный кадр (телефон боком): пробел и PageDown сперва докручивают его, потом листают
  const st = $('#rz-stage');
  const ниже = st.scrollTop + st.clientHeight < st.scrollHeight - 4, выше = st.scrollTop > 4;
  if ((k === ' ' || k === 'PageDown') && ниже) { e.stopPropagation(); if (e.target !== st) { e.preventDefault(); st.scrollBy({ top: st.clientHeight * 0.85 }); } return; }
  if (k === 'PageUp' && выше) { e.stopPropagation(); if (e.target !== st) { e.preventDefault(); st.scrollBy({ top: -st.clientHeight * 0.85 }); } return; }
  if (k === 'ArrowRight' || k === 'PageDown' || k === ' ') { e.preventDefault(); e.stopPropagation(); rzStep(1); }
  else if (k === 'ArrowLeft' || k === 'PageUp') { e.preventDefault(); e.stopPropagation(); rzStep(-1); }
}, true);

/* Шапка статьи: «Кратко / Ясный разбор / Полностью» (SPEC 3.4h, 3.6). «Кратко» — министатья,
   которую статья называет в поле `brief`; у самой министатьи «Полностью» ведёт в статью,
   которая её так называет. Нет ни краткого ответа, ни разбора — ряда нет.
   Разбор — один на тему: есть полная статья — он у неё, и из министатьи «Ясный разбор»
   ведёт в разбор полной; министатья без полной держит свой. */
function articleModes() {
  const e = bookEntry || {};
  const полная = isBrief(e) ? library.find(x => x.brief === e.id && !x.draft) : e;
  const краткая = isBrief(e) ? e : (e.brief ? library.find(x => x.id === e.brief && !x.draft) : null);
  const пара = Boolean(краткая && полная && краткая !== полная);
  const свой = hasRazbor();
  const уПолной = !свой && пара && e === краткая && полная.razbor ? полная : null;
  if (!свой && !уПолной && !пара) return null;
  const чей = свой ? e : уПолной;
  const открыть = () => {
    if (свой) { openRazbor(); return; }
    // разбор полной статьи: в адресе — она с кадром, а route ставит её под разбор (см. route)
    navPush('?book=' + encodeURIComponent(уПолной.id) + '&razbor');
    route();
  };
  const row = document.createElement('div');
  row.className = 'art-modes';
  if (!пара) {                                         // только разбор — одна кнопка
    const b = rzButton('art-razbor', razborLabel(чей), открыть);
    b.prepend(svgIco('steps'), ' ');
    row.appendChild(b);
    return row;
  }
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', 'Как читать');
  row.classList.add('seg');
  const пункт = (текст, тут, on) => {
    const b = rzButton('art-mode' + (тут ? ' here' : ''), текст, on);
    if (тут) b.setAttribute('aria-current', 'true');
    row.appendChild(b);
  };
  пункт('Кратко', e === краткая, () => { if (e !== краткая) openEntry(краткая); });
  if (свой || уПолной) пункт(razborLabel(чей), false, открыть);
  пункт('Полностью', e === полная, () => { if (e !== полная) openEntry(полная); });
  return row;
}

/* ===== сноски: две механики над одним источником ===== */
function findPairElBack(el) {
  // ближайшая .pair: сам элемент или предыдущие соседи (для клика внутри .fn-inline)
  while (el && !(el.classList && el.classList.contains('pair'))) el = el.previousElementSibling;
  return el;
}

stream.addEventListener('click', e => {
  if (slidesClick(e)) return;
  // термин глоссария и значок шарха — до сносок и «тапа по паре» (тот бы раскрыл перевод)
  const term = e.target.closest('button.gterm');
  if (term && termDict) { openTermPop(term.dataset.g, term); return; }
  const sharhBtn = e.target.closest('.sharh-mark');
  if (sharhBtn) { openSharhFor(sharhBtn); return; }
  // подписанное слово: показать, что за лемма, и дать убрать её из роя.
  // Проверяем первым — обёртка слова лежит глубже подкраски пометки
  const gw = e.target.closest('span.gl');
  if (gw && window.getSelection().isCollapsed) { openGlossPop(gw); return; }
  const ref = e.target.closest('.fnref');
  if (ref) {
    const block = ref.closest('.pair, .fn-inline');
    const lang = ref.closest('.member')?.getAttribute('lang') || displayLangs()[0];
    if (settings.fnMode === 'jump') jumpToFn(block, ref.dataset.fn, lang);
    else toggleInlineFn(block, ref.dataset.fn, lang);
    return;
  }
  const back = e.target.closest('.fn-back');
  if (back) { returnFromFn(back); return; }
  // иллюстрация в тексте → тот же полноэкранный просмотр, что у сканов
  const figImg = e.target.closest('.fig img');
  if (figImg) { showImage(figImg.currentSrc || figImg.src); return; }
  const hl = e.target.closest('mark.hl');
  // тап по выделению открывает его правку (цвет, заметка, теги, сборники), а не удаляет:
  // случайно снести мысль одним касанием — слишком дорого
  if (hl && window.getSelection().isCollapsed) { openMarkEditor(hl.dataset.mark); return; }
  // слово изучаемого языка — карточка слова; касание мимо слов идёт дальше, как раньше
  if (wordTapCard(e)) return;
  // карточка была открыта — касание мимо слова её закрывает, и только (без «подсмотра»)
  if (glPop && Date.now() - (wordCard.openedAt || 0) >= 400) { closeGlossPop(); return; }
  // одноязычный режим: тап по паре раскрывает/прячет второй язык (не мешаем выделению)
  if (settings.visibility !== 'both' && window.getSelection().isCollapsed) {
    const pairEl = e.target.closest('.pair');
    if (pairEl) pairEl.classList.toggle('peek');
  }
});

function toggleInlineFn(afterEl, n, lang) {
  // повторный тап — свернуть
  let sib = afterEl.nextElementSibling;
  while (sib && sib.classList.contains('fn-inline')) {
    if (sib.dataset.fn === n && sib.dataset.fnlang === lang) { sib.remove(); return; }
    sib = sib.nextElementSibling;
  }
  // сноска ищется в главе своего абзаца: `fn1` есть в каждой главе статьи
  const глава = chapterOf(afterEl);
  const fnPair = pairsOf(глава).find(p => p.type === 'footnote' && p.id === 'fn' + n && p.lang === lang);
  const box = document.createElement('aside');
  box.className = 'fn-inline';
  box.dataset.fn = n;
  box.dataset.fnlang = lang;
  box.dataset.chapter = глава;   // сноска на сноску внутри неё ищется в той же главе (chapterOf)
  if (!fnPair) {
    const div = document.createElement('div');
    div.className = 'fn-missing';
    div.textContent = `Сноска ${n} не найдена — битая ссылка (см. валидатор)`;
    box.appendChild(div);
  } else {
    const label = document.createElement('div');
    label.className = 'fn-label';
    label.textContent = `[${fnNumber(глава, lang, n)}]`;
    box.appendChild(label);
    buildMembers(fnPair, box); // раскрывается в текущей видимости языков
    showFnNumbers(box, глава);
  }
  let anchor = afterEl;
  while (anchor.nextElementSibling && anchor.nextElementSibling.classList.contains('fn-inline')) {
    anchor = anchor.nextElementSibling;
  }
  anchor.after(box);
  applyVisibility();
}

function jumpToFn(originBlock, n, lang) {
  const гл = `[data-chapter="${chapterOf(originBlock)}"]`;   // сноска своей главы, а не первая с таким номером
  const target = stream.querySelector(`.pair.is-footnote${гл}[data-fn="${n}"][data-fnlang="${lang}"]`)
    || stream.querySelector(`.pair.is-footnote${гл}[data-fn="${n}"]`);
  if (!target) { toggleInlineFn(originBlock, n, lang); return; } // битая ссылка — покажем сообщение
  // помним сам абзац, а не его id: `s003` в статье есть в каждом разделе
  fnJump = { origin: findPairElBack(originBlock), fn: n };
  stream.querySelectorAll('.fn-back').forEach(b => { b.hidden = true; });
  const back = target.querySelector('.fn-back');
  if (back) back.hidden = false;
  target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  flash(target);
}

function returnFromFn(btn) {
  btn.hidden = true;
  if (!fnJump || !fnJump.origin) return;
  const origin = fnJump.origin.isConnected ? fnJump.origin : null;
  if (origin) {
    origin.scrollIntoView({ behavior: 'smooth', block: 'center' });
    origin.querySelectorAll(`.fnref[data-fn="${fnJump.fn}"]`).forEach(flash);
  }
  fnJump = null;
}

function flash(el) {
  el.classList.remove('flash');
  void el.offsetWidth; // перезапуск анимации
  el.classList.add('flash');
  setTimeout(() => el.classList.remove('flash'), 1700);
}

/* ===== навигация: оглавление, главы, страницы ===== */
let tocRangesFilled = false;
// заголовок главы/группы для оглавления: в режиме одного языка — этот язык,
// иначе двуязычно (важно для групп-заголовков {ar,ru})
function tocTitle(t) {
  if (!t) return '';
  const v = visibleLang();
  if (v !== 'both' && t[v]) return t[v];
  return pickTitle(t);
}
function chHasFile(ch) { return !!(ch && ch.file); }            // header-запись — без file
function chLevel(ch) { return Math.max(0, Math.min(3, (ch && ch.level) | 0)); }
// глава является группой, если следующая запись глубже неё
function isTocGroup(i) {
  const next = book.chapters[i + 1];
  return !!next && chLevel(next) > chLevel(book.chapters[i]);
}
// ближайшая читаемая (с файлом) глава в направлении dir, пропуская header-записи
function nextReadable(from, dir) {
  for (let i = from + dir; i >= 0 && i < book.chapters.length; i += dir)
    if (chHasFile(book.chapters[i])) return i;
  return -1;
}
let tocCollapsed = new Set();   // индексы свёрнутых групп текущей книги
let tocQuery = '';              // фильтр по названиям глав
function buildToc() {
  tocCollapsed = new Set();
  tocQuery = '';
  const f = $('#toc-filter');
  if (f) { f.value = ''; f.hidden = book.chapters.length < 12; }  // на короткой книге незачем
  $('#toc-book-title').textContent = pickTitle(book.title);
  const подзаголовок = $('#toc-sub');
  if (подзаголовок) подзаголовок.textContent = singlePage ? 'Разделы' : 'Главы';
  tocRangesFilled = false;
  renderTocList();
}

/* Фильтр оглавления. Пока он пуст — обычное дерево с уровнями и сворачиванием.
   Как только что-то введено, дерево разворачивается в ПЛОСКИЙ список совпавших глав:
   иерархия при фильтрации только мешает — родительские группы обычно не совпадают
   с запросом, и совпавшие главы оказались бы спрятаны под ними. */
function renderTocList() {
  const ul = $('#toc-list');
  ul.innerHTML = '';
  if (tocQuery) return renderTocFiltered(ul);
  let hideBelow = Infinity;
  book.chapters.forEach((ch, i) => {
    const lvl = chLevel(ch);
    if (lvl > hideBelow) return;            // внутри свёрнутой группы — скрыта
    hideBelow = Infinity;
    const group = isTocGroup(i);
    const collapsed = group && tocCollapsed.has(i);
    if (collapsed) hideBelow = lvl;         // прятать глубже до уровня ≤ lvl
    const li = document.createElement('li');
    li.className = 'toc-li toc-l' + lvl + (chHasFile(ch) ? '' : ' toc-header');
    li.dataset.ci = i;
    li.style.paddingInlineStart = (0.3 + lvl * 0.9) + 'rem';
    const tw = document.createElement('button');
    tw.type = 'button';
    tw.className = 'toc-twist' + (group ? '' : ' leaf');
    tw.textContent = group ? (collapsed ? '▸' : '▾') : '';
    if (group) tw.addEventListener('click', e => {
      e.stopPropagation();
      tocCollapsed.has(i) ? tocCollapsed.delete(i) : tocCollapsed.add(i);
      renderTocList();
    });
    li.appendChild(tw);
    if (chHasFile(ch)) {
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'toc-link';
      const title = document.createElement('span'); title.className = 'toc-title'; title.textContent = tocTitle(ch.title);
      const pages = document.createElement('span'); pages.className = 'toc-pages'; pages.dataset.ci = i;
      btn.append(title, pages);
      btn.addEventListener('click', () => { $('#toc').hidden = true; consumeOverlayMark(); loadChapter(i); });
      li.appendChild(btn);
    } else {
      const hd = document.createElement('span'); hd.className = 'toc-grouptitle'; hd.textContent = tocTitle(ch.title);
      li.appendChild(hd);
    }
    ul.appendChild(li);
  });
  markTocCurrent();
}

function renderTocFiltered(ul) {
  const words = normalize(tocQuery).split(/\s+/).filter(Boolean);
  // путь групп над главой — чтобы в плоском списке было видно, откуда она
  const trail = i => {
    const out = [];
    let lvl = chLevel(book.chapters[i]);
    for (let j = i - 1; j >= 0 && lvl > 0; j--) {
      const l = chLevel(book.chapters[j]);
      if (l < lvl && !chHasFile(book.chapters[j])) { out.unshift(tocTitle(book.chapters[j].title)); lvl = l; }
    }
    return out;
  };
  let found = 0;
  book.chapters.forEach((ch, i) => {
    if (!chHasFile(ch)) return;                 // группы сами по себе не открыть
    const title = tocTitle(ch.title);
    const hay = normalize(title + ' ' + trail(i).join(' '));
    if (!words.every(w => hay.includes(w))) return;
    found++;
    const li = document.createElement('li');
    li.className = 'toc-li toc-l0 toc-flat';
    li.dataset.ci = i;
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'toc-link';
    const t = document.createElement('span'); t.className = 'toc-title'; t.textContent = title;
    btn.appendChild(t);
    const path = trail(i);
    if (path.length) {
      const p = document.createElement('span'); p.className = 'toc-trail'; p.textContent = path.join(' › ');
      btn.appendChild(p);
    }
    btn.addEventListener('click', () => { $('#toc').hidden = true; consumeOverlayMark(); loadChapter(i); });
    li.appendChild(btn);
    ul.appendChild(li);
  });
  if (!found) {
    const li = document.createElement('li');
    li.className = 'toc-none';
    li.textContent = `Глав по запросу «${tocQuery}» нет.`;
    ul.appendChild(li);
  }
  markTocCurrent();
}

// диапазоны страниц по главам считаем лениво (грузим главы фоном при первом открытии TOC)
async function fillPageRanges() {
  if (tocRangesFilled || !book) return;
  tocRangesFilled = true;
  const myBook = bookId;
  const items = {};
  $('#toc-list').querySelectorAll('.toc-pages').forEach(el => { items[el.dataset.ci] = el; });
  for (let i = 0; i < book.chapters.length; i++) {
    if (!chHasFile(book.chapters[i])) continue;   // группы-заголовки без файла
    let data;
    try { data = await loadChapterData(i); } catch { continue; }
    if (myBook !== bookId) { tocRangesFilled = false; return; } // книгу сменили
    const ps = data.pairs.map(p => p.page).filter(p => p != null);
    if (!ps.length || !items[i]) continue;
    const a = Math.min(...ps), b = Math.max(...ps);
    items[i].textContent = a === b ? `стр. ${a}` : `стр. ${a}–${b}`;
  }
}

function markTocCurrent() {
  document.querySelectorAll('#toc-list li').forEach(li => {
    li.classList.toggle('current', Number(li.dataset.ci) === chapterIndex);
  });
}

/* ===== пометки: доступ к данным ===== */
function newMarkId() {
  return 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}
function getMarks(id = bookId) {
  return settings.marks[id] || [];  // чистый геттер — не плодим пустые записи в localStorage
}
function markList(id = bookId) {
  return settings.marks[id] || (settings.marks[id] = []);
}
function findMark(mid, id = bookId) {
  return getMarks(id).find(m => m.id === mid);
}
const isClip = m => m.start !== null && m.start !== undefined;   // вырезка = пометка с фрагментом

/* Три полки одной сущности (хозяин 13.12.2026, №110: «Слова · Заметки · Вопросы»).
   Данные не делятся — делится показ: слово = пометка с тегом «мои слова» (карточка слова),
   вопрос = отправленная автору (или уже с ответом), заметка — всё остальное, «для себя». */
const WORD_TAG = 'мои слова';
const isWordMark = m => (m.tags || []).includes(WORD_TAG);
function shelfOf(bid, m) {
  if (isWordMark(m)) return 'words';
  if (m.shared || replyOf(bid, m.id)) return 'questions';
  return 'notes';
}

/* Все пометки всех книг одним списком — основа раздела «Вырезки». Записи не копируются:
   возвращаются ссылки на те же объекты, чтобы правка из любого места меняла оригинал. */
function allMarks() {
  const out = [];
  for (const [id, list] of Object.entries(settings.marks || {})) {
    for (const m of list) out.push({ book: id, mark: m });
  }
  return out;
}
function bookTitleById(id) {
  const e = library.find(b => b.id === id);
  if (!e) return id;
  const t = e.title || {};
  return t.ru || Object.values(t)[0] || id;
}
// все теги, уже применённые хоть где-то — для подсказок и фильтра
function allTags() {
  const s = new Set();
  for (const { mark } of allMarks()) for (const t of mark.tags || []) s.add(t);
  for (const c of settings.collections || []) for (const t of c.tags || []) s.add(t);
  return [...s].sort((a, b) => a.localeCompare(b, 'ru'));
}

/* ===== пометки: нанесение на текущую главу ===== */
/* ===== сверка пометок с текстом =====
 * Пометка привязана дважды: якорем (сектор + смещения) и снимком фрагмента.
 * При переимпорте книги смещения уезжают, и якорь начинает указывать на другой
 * текст — раньше он молча красился не там. Для библиотеки, где цитаты идут в
 * разбор, покрасить не то хуже, чем не покрасить.
 *
 * Теперь перед покраской сверяем со снимком: сходится — красим; не сходится —
 * ищем снимок заново и перепривязываем, но ТОЛЬКО при точном совпадении, иначе
 * получим ту же тихую ошибку, но уже с нашей подписи. Не нашли — не красим и
 * помечаем `orphan`, чтобы расхождение было видно в списке, а не терялось.
 */
/* Огласовки, которые снимает режим «без ташкиля»: фатха/дамма/касра, их танвины,
   сукун и надстрочный алиф. ШАДДА (U+0651) НЕ входит — она различает породы
   глагола, и без неё текст читается уже неверно; то же правило выведено при
   работе над подстрочником (glossNormalizeBase). */
const ОГЛАСОВКИ = /[\u064B-\u0650\u0652\u0670]/g;

/**
 * Снять огласовки в уже построенном DOM — правим значения текстовых узлов
 * на месте. Оборачивать знаки в спаны нельзя: разрыв слова на инлайн-элементы
 * ломает связность арабской вязи, буквы встают в изолированных формах.
 * Данные книги при этом не меняются: на диске текст остаётся дословным.
 */
function снятьТашкиль(root) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (ОГЛАСОВКИ.test(n.nodeValue)) {
      ОГЛАСОВКИ.lastIndex = 0;
      n.nodeValue = n.nodeValue.replace(ОГЛАСОВКИ, '');
    }
    ОГЛАСОВКИ.lastIndex = 0;             // regex с /g — глобальный lastIndex
  }
}

const естьОгласовки = s => { ОГЛАСОВКИ.lastIndex = 0; return ОГЛАСОВКИ.test(s); };

/* Сверка снимков идёт БЕЗ огласовок: иначе переключение режима осиротило бы
   каждую пометку внутри арабской цитаты — снимок с огласовками, а текст уже без. */
const сжать = s => s.replace(ОГЛАСОВКИ, '').replace(/\s+/g, ' ').trim();

/** Сжатая строка + карта: индекс в сжатой → индекс в исходной. */
function сжатьСКартой(s) {
  let norm = '', пробел = false;
  const map = [];
  for (let i = 0; i < s.length; i++) {
    if (/\s/.test(s[i])) { пробел = true; continue; }
    if (естьОгласовки(s[i])) continue;   // см. сжать: сверка нечувствительна к ташкилю
    if (пробел && norm) { norm += ' '; map.push(i); }
    пробел = false;
    norm += s[i]; map.push(i);
  }
  return { norm, map };
}

/** Где в члене пары лежит снимок. null — точного совпадения нет. */
function найтиСнимок(member, снимок) {
  const { norm, map } = сжатьСКартой(member.textContent);
  const i = norm.indexOf(снимок);
  if (i < 0) return null;
  return { start: map[i], end: map[i + снимок.length - 1] + 1 };
}

/**
 * Сверка пометок главы со снимками — ОДИН раз на отрисовку главы, а не на
 * каждую покраску: поиск снимка перечитывает всю главу, а перекрашиваемся мы
 * часто (подстрочник, правка пометки, скролл). Первая версия делала сверку
 * внутри applyMarks и подвешивала вкладку на книге с потерянной пометкой.
 */
function сверитьПометки() {
  let изменено = false;
  const члены = {};   // язык -> члены главы, собираем лениво и один раз

  const главыВПотоке = new Set(
    [...stream.querySelectorAll('.pair')].map(el => Number(el.dataset.chapter)));

  for (const m of getMarks()) {
    if (!isClip(m) || !главыВПотоке.has(Number(m.chapter))) continue;
    if (!m.text) continue;              // у старых пометок снимка нет — сверять не с чем

    const свой = pairAt(m.chapter, m.sector)?.querySelector(`.member.lang-${m.lang}`);
    // снимок нормализуем ТОЖЕ: он сохранён с огласовками, а показанный текст
    // может быть уже без них — иначе переключение режима осиротило бы пометку
    const снимок = сжать(m.text);
    if (свой && сжать(свой.textContent.slice(m.start, m.end)) === снимок) {
      if (m.orphan) { delete m.orphan; изменено = true; }
      continue;                          // якорь цел
    }

    const ключ = m.chapter + '/' + m.lang;
    const список = члены[ключ] ||= [...stream.querySelectorAll(`.pair[data-chapter="${m.chapter}"]`)]
      .map(п => п.querySelector(`.member.lang-${m.lang}`)).filter(Boolean);
    let нашлось = false;
    for (const el of (свой ? [свой, ...список.filter(x => x !== свой)] : список)) {
      const место = найтиСнимок(el, снимок);
      if (!место) continue;
      const пара = el.closest('.pair');
      m.sector = пара?.dataset.id || m.sector;
      if (пара) m.chapter = chapterOf(пара);   // ищем в своей главе, но пусть будет явно
      m.start = место.start; m.end = место.end;
      m.moved = Date.now();
      delete m.orphan;
      нашлось = изменено = true;
      break;
    }
    if (!нашлось && !m.orphan) { m.orphan = true; изменено = true; }
  }
  if (изменено) saveSettings();
}

function applyMarks() {
  // закладки на сектор — метка на самой паре
  // вопрос ко всей статье (whole) — не закладка на её первом абзаце
  const закладки = new Set(getMarks().filter(m => !isClip(m) && !m.whole).map(m => m.chapter + ':' + m.sector));
  stream.querySelectorAll('.pair').forEach(el => {
    el.classList.toggle('bookmarked', закладки.has(el.dataset.chapter + ':' + el.dataset.id));
  });
  // вырезки — подкраска фрагмента внутри члена пары
  for (const m of getMarks()) {
    if (!isClip(m) || m.orphan) continue;
    const pairEl = pairAt(m.chapter, m.sector);
    const member = pairEl && pairEl.querySelector(`.member.lang-${m.lang}`);
    if (!member) continue;
    // сохранённое слово — тонкий пунктир, а не заливка: слов на странице много,
    // и синие плашки забивали бы и текст, и настоящие выделения
    const cls = isWordMark(m) ? 'hl hl-word'
      : 'hl hl-' + (m.color || DEFAULT_COLOR) + (m.note ? ' has-note' : '');
    highlightRange(member, m.start, m.end, cls, { mark: m.id });
  }
}

// перерисовать подкраску целиком: проще и надёжнее точечной вставки поверх пересечений
function repaintMarks() {
  // подстрочник снимаем ПЕРЕД перекраской: его обёртки слов режут диапазон
  // выделения на куски, и цельным <mark> он бы уже не обернулся
  stream.querySelectorAll('.member').forEach(m => glClear(m));
  stream.querySelectorAll('mark.hl').forEach(unwrap);
  applyMarks();
  applyGloss();
}

/* ===== пометки: создание и правка ===== */
// смещения выделения относительно textContent члена (как у поиска)
function selectionOffsets(member, range) {
  if (!member.contains(range.startContainer) || !member.contains(range.endContainer)) return null;
  const pre = range.cloneRange();
  pre.selectNodeContents(member);
  pre.setEnd(range.startContainer, range.startOffset);
  const start = pre.toString().length;
  const end = start + range.toString().length;
  return end > start ? { start, end } : null;
}

/* Выделенный фрагмент → новая пометка. Возвращает её или null.
   openNote — сразу открыть редактор заметки (путь «выделил и записал мысль»). */
function addRangeMark(color = DEFAULT_COLOR, openNote = false) {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  const startEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
  const member = startEl.closest('.member');
  const pairEl = member && member.closest('.pair');
  if (!member || !pairEl) return null;
  const off = selectionOffsets(member, range);
  if (!off) return null;
  const mark = {
    id: newMarkId(),
    chapter: chapterOf(pairEl),
    sector: pairEl.dataset.id,
    lang: member.getAttribute('lang'),
    start: off.start,
    end: off.end,
    color,
    note: '',
    tags: [],
    text: sel.toString().replace(/\s+/g, ' ').trim(),   // снимок — см. шапку «ПОМЕТКИ»
    page: pairEl.dataset.page ? Number(pairEl.dataset.page) : currentPage(),
    ts: Date.now(),
    edited: 0,
  };
  markList().push(mark);
  saveSettings();
  sel.removeAllRanges();
  hideSelToolbar();
  repaintMarks();
  buildMarkPanel();
  if (openNote) openMarkEditor(mark.id, { focusNote: true });
  else toast('Выделено');
  return mark;
}

// закладка на текущем месте — пометка без фрагмента
function toggleActiveBookmark() {
  if (!book || !activeEl) return;
  const secId = activeEl.dataset.id;
  const list = markList();
  const глава = chapterOf(activeEl);
  const i = list.findIndex(m => !isClip(m) && !m.whole && m.sector === secId && m.chapter === глава);
  if (i >= 0) list.splice(i, 1);
  else list.push({
    id: newMarkId(), chapter: глава, sector: secId, lang: null,
    start: null, end: null, color: null, note: '', tags: [],
    text: (activeEl.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 300),
    page: currentPage(), ts: Date.now(), edited: 0,
  });
  saveSettings();
  applyMarks();
  updateBookmarkBtn();
  buildMarkPanel();
  toast(i >= 0 ? 'Закладка снята' : 'Закладка добавлена');
}

function updateBookmarkBtn() {
  const btn = $('#btn-bookmark');
  const глава = activeEl ? chapterOf(activeEl) : chapterIndex;
  const on = !!(book && activeEl && getMarks().some(m => !isClip(m) && !m.whole && m.sector === activeEl.dataset.id && m.chapter === глава));
  btn.classList.toggle('active-mark', on);
  btn.title = on ? 'Убрать закладку' : 'Закладка на текущем месте';
}

function removeMark(mid) {
  const list = markList();
  const i = list.findIndex(m => m.id === mid);
  if (i < 0) return;
  list.splice(i, 1);
  // подчистить ссылки в сборниках, иначе там останутся мёртвые записи
  for (const c of settings.collections || []) {
    c.items = (c.items || []).filter(it => !(it.book === bookId && it.mark === mid));
  }
  saveSettings();
  repaintMarks();
  applyMarks();
  updateBookmarkBtn();
  buildMarkPanel();
}

function gotoSector(secId, chapter) {
  $('#toc').hidden = true;
  consumeOverlayMark();
  // абзац уже в потоке (та же глава книги или любой раздел статьи) — просто прокрутить
  if (inStream().includes(chapter) && pairAt(chapter, secId)) {
    settleBack().then(() => scrollToPair(secId, true, chapter));
    return;
  }
  loadChapter(chapter, secId);
}

/* Ссылка на абзац. `c` — номер главы с единицы: сектор `s004` есть в каждой главе, и без
   главы ссылка открывала первую главу, где такой сектор нашёлся, — обычно не ту. Старые
   ссылки без `c` работают как раньше (route → chapterOfSector). */
function shareSector(secId, chapter, bid = bookId) {
  const url = location.origin + location.pathname + '?book=' + encodeURIComponent(bid)
    + (Number.isInteger(chapter) ? '&c=' + (chapter + 1) : '') + '&s=' + encodeURIComponent(secId);
  if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => toast('Ссылка скопирована'), () => toast(url));
  else toast(url);
}

/* ===== редактор пометки ===== */
let editingMark = null;   // { book, id }

function openMarkEditor(mid, { focusNote = false, bookOf = bookId } = {}) {
  const m = findMark(mid, bookOf);
  if (!m) return;
  editingMark = { book: bookOf, id: mid };
  const box = $('#mark-editor');

  $('#mark-text').textContent = m.text || '(фрагмент не сохранён)';
  $('#mark-text').hidden = !m.text;
  $('#mark-where').textContent = markPlace(bookOf, m);
  $('#mark-note').value = m.note || '';
  $('#mark-tags').value = (m.tags || []).join(', ');
  renderMarkShare(bookOf, m);   // «Отправить автору» и ответ автора
  box.querySelector('h2').textContent = m.whole ? 'Вопрос автору' : 'Пометка';

  // палитра: у закладки цвета нет — красить нечего
  const pal = $('#mark-colors');
  pal.hidden = !isClip(m);
  pal.innerHTML = '';
  for (const c of MARK_COLORS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch sw-' + c.id + (m.color === c.id ? ' on' : '');
    b.title = c.name;
    b.addEventListener('click', () => {
      m.color = c.id; m.edited = Date.now();
      saveSettings(); repaintMarks(); openMarkEditor(mid, { bookOf });
    });
    pal.appendChild(b);
  }

  renderTagSuggest();
  renderCollectionPicker();
  openOverlay(box);
  if (focusNote) setTimeout(() => $('#mark-note').focus(), 60);
}

/* Вопрос ко всей статье, закрытый без текста, — не пометка: убираем молча. Зовётся при
   «Сохранить» с пустым полем и при любом закрытии окна (Esc, «назад», тап мимо). */
function dropEmptyAsk(force = false) {
  if (!editingMark) return;
  const m = findMark(editingMark.id, editingMark.book);
  if (!m || !m.whole || (m.note || '').trim()) return;
  if (!force && (m.shared || replyOf(editingMark.book, m.id))) return;   // уже отправленный — только по «Сохранить» с подтверждением
  const list = settings.marks[editingMark.book] || [];
  const i = list.indexOf(m);
  if (i >= 0) list.splice(i, 1);
  if (!list.length) delete settings.marks[editingMark.book];
  saveSettings();
  buildMarkPanel();
}
new MutationObserver(() => { if ($('#mark-editor').hidden) dropEmptyAsk(); })
  .observe($('#mark-editor'), { attributes: true, attributeFilter: ['hidden'] });

/* «Книга · Глава · стр. N» — источник вырезки, читаемый и вне книги.
   withBook: в списке вырезок название книги нужно ВСЕГДА (там вперемешку разные книги),
   а в панели внутри книги оно только шумит — и так понятно, где находишься. */
function markPlace(bid, m, withBook = false) {
  const parts = [];
  const e = library.find(b => b.id === bid);
  // в списке вырезок книги и статьи вперемешку — подпись типа сразу за названием
  if (withBook || bid !== bookId) { parts.push(bookTitleById(bid)); if (e) parts.push(kindLabel(e)); }
  if (bid === bookId && book && book.chapters[m.chapter]) parts.push(pickTitle(book.chapters[m.chapter].title));
  else parts.push((kindOf(e) === 'article' ? 'разд. ' : 'гл. ') + (m.chapter + 1));
  if (m.page != null) parts.push('стр. ' + m.page);
  return parts.join(' · ');
}

/* keepOpen — сохранить молча и не закрывать (перед уходом на вход через Google) */
function saveMarkEditor(keepOpen) {
  if (!editingMark) return;
  const m = findMark(editingMark.id, editingMark.book);
  if (!m) return;
  m.note = $('#mark-note').value.trim();
  if (m.whole && !m.note && keepOpen !== true) {
    if ((m.shared || replyOf(editingMark.book, m.id)) && !confirm('Текст вопроса пуст — удалить вопрос вместе с ответом автора?')) return;
    dropEmptyAsk(true); $('#mark-editor').hidden = true; consumeOverlayMark(); return;
  }
  if (m.note.length > NOTE_MAX && $('#mark-shared').checked) toast(`Автору уходит заметка до ${NOTE_MAX} знаков — эта длиннее и останется у вас`);
  const share = $('#mark-shared');
  if (!share.disabled && !!m.shared !== share.checked) {
    if (share.checked) m.shared = true; else delete m.shared;
  }
  m.tags = $('#mark-tags').value.split(',').map(s => s.trim()).filter(Boolean);
  m.edited = Date.now();
  saveSettings();
  if (editingMark.book === bookId) repaintMarks();
  buildMarkPanel();
  renderClips();
  if (keepOpen === true) return;
  $('#mark-editor').hidden = true;
  consumeOverlayMark();
  toast(m.shared && signedInNow() ? 'Сохранено и отправлено автору' : 'Сохранено');
}

// подсказки уже использованных тегов — чтобы теги не плодились опечатками
function renderTagSuggest() {
  const box = $('#mark-tag-suggest');
  box.innerHTML = '';
  const used = $('#mark-tags').value.split(',').map(s => s.trim()).filter(Boolean);
  const rest = allTags().filter(t => !used.includes(t)).slice(0, 12);
  box.hidden = !rest.length;
  for (const t of rest) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip tag-chip';
    b.textContent = t;
    b.addEventListener('click', () => {
      const cur = $('#mark-tags').value.split(',').map(s => s.trim()).filter(Boolean);
      cur.push(t);
      $('#mark-tags').value = cur.join(', ');
      renderTagSuggest();
    });
    box.appendChild(b);
  }
}

// в какие сборники входит эта пометка
function renderCollectionPicker() {
  const box = $('#mark-colls');
  box.innerHTML = '';
  if (!editingMark) return;
  for (const c of settings.collections || []) {
    const inIt = (c.items || []).some(it => it.book === editingMark.book && it.mark === editingMark.id);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (inIt ? ' on' : '');
    b.textContent = (inIt ? '✓ ' : '+ ') + c.name;
    b.addEventListener('click', () => {
      toggleInCollection(c.id, editingMark.book, editingMark.id);
      renderCollectionPicker();
    });
    box.appendChild(b);
  }
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'chip chip-new';
  add.textContent = '+ новый сборник';
  add.addEventListener('click', () => {
    const name = prompt('Название сборника:');
    if (!name || !name.trim()) return;
    const c = createCollection(name.trim());
    toggleInCollection(c.id, editingMark.book, editingMark.id);
    renderCollectionPicker();
  });
  box.appendChild(add);
}

/* ===== сборники ===== */
function createCollection(name) {
  const c = { id: 'c' + Date.now().toString(36), name, note: '', tags: [], items: [], ts: Date.now() };
  (settings.collections || (settings.collections = [])).push(c);
  saveSettings();
  return c;
}
function toggleInCollection(cid, bid, mid) {
  const c = (settings.collections || []).find(x => x.id === cid);
  if (!c) return;
  c.items = c.items || [];
  const i = c.items.findIndex(it => it.book === bid && it.mark === mid);
  if (i >= 0) c.items.splice(i, 1);
  else c.items.push({ book: bid, mark: mid });
  saveSettings();
  renderClips();
}

/* ===== панель пометок в оглавлении ===== */
function buildMarkPanel() {
  const section = $('#bm-section');
  const ul = $('#bm-list');
  if (!section || !ul) return;
  ul.innerHTML = '';
  const list = getMarks().slice().sort((a, b) => a.chapter - b.chapter || String(a.sector).localeCompare(String(b.sector)));
  section.hidden = list.length === 0;
  $('#bm-count').textContent = list.length ? String(list.length) : '';
  for (const m of list) ul.appendChild(markRow(m, bookId, { compact: true }));
}

/* Одна строка пометки. Используется и в панели книги, и в списке вырезок —
   разметка одна, чтобы вид пометки не разъезжался между двумя местами. */
function markRow(m, bid, { compact = false } = {}) {
  const li = document.createElement('li');
  li.className = 'bm-item mark-item' + (isClip(m) ? ' is-clip c-' + (m.color || DEFAULT_COLOR) : ' is-bm');

  const go = document.createElement('button');
  go.type = 'button';
  go.className = 'bm-go';

  const meta = document.createElement('span');
  meta.className = 'bm-meta';
  meta.textContent = markPlace(bid, m, !compact);
  go.appendChild(meta);

  // книгу переимпортировали, а снимок в тексте больше не находится: место
  // потеряно, но сама мысль сохранена — показываем это, а не молчим
  if (m.orphan) {
    const плашка = document.createElement('span');
    плашка.className = 'mark-orphan';
    плашка.textContent = 'текст изменился — место не найдено';
    go.appendChild(плашка);
  }

  if (isWordMark(m)) {
    // слово: «слово — перевод», под ним предложение, откуда оно (и его перевод, если есть)
    li.classList.add('is-word');
    const w = document.createElement('span');
    w.className = 'word-head';
    const b = document.createElement('b');
    b.textContent = m.text || '';
    w.appendChild(b);
    if (m.note) w.append(' — ' + m.note);
    go.appendChild(w);
    if (m.ctx && !compact) {
      const c = document.createElement('span');
      c.className = 'word-ctx';
      c.textContent = m.ctx;
      go.appendChild(c);
      if (m.ctxTr) {
        const t = document.createElement('span');
        t.className = 'word-ctx-tr';
        t.textContent = m.ctxTr;
        go.appendChild(t);
      }
    }
  } else {
    if (m.text) {
      const quote = document.createElement('span');
      quote.className = 'mark-quote';
      quote.textContent = compact ? m.text.slice(0, 160) : m.text;
      go.appendChild(quote);
    }
    if (m.note) {
      const note = document.createElement('span');
      note.className = 'bm-note';
      note.textContent = m.note;
      go.appendChild(note);
    }
  }
  const ответ = replyOf(bid, m.id);
  if (m.shared || ответ) {
    const s = document.createElement('span');
    s.className = 'mark-sent' + (ответ ? (ответ.status === 'rejected' ? ' is-no' : ' is-yes') : '');
    s.textContent = ответ
      ? 'Ответ автора: ' + (ответ.status === 'rejected' ? 'не принято' : 'принято') + (ответ.reply ? ' — ' + ответ.reply : '')
      : 'отправлено автору · ждёт ответа';
    go.appendChild(s);
  }
  const tagList = (m.tags || []).filter(t => t !== WORD_TAG);   // у слова его полка и так видна
  if (tagList.length) {
    const tags = document.createElement('span');
    tags.className = 'mark-tags';
    for (const t of tagList) {
      const s = document.createElement('span');
      s.className = 'mark-tag';
      s.textContent = t;
      tags.appendChild(s);
    }
    go.appendChild(tags);
  }
  go.addEventListener('click', async () => {
    // переход из окна «Мои пометки» — окно закрыть, иначе место открывалось у него под низом
    if (!$('#clips').hidden) { $('#clips').hidden = true; consumeOverlayMark(); await settleBack(); }
    if (bid === bookId) gotoSector(m.sector, m.chapter);
    else {
      // непубличные книги подгружаются следом за полкой — в первые секунды записи может не быть
      const запись = library.find(b => b.id === bid);
      if (запись) openBook(запись, { chapter: m.chapter, sector: m.sector });
      else toast('Эта книга ещё загружается — попробуйте через пару секунд');
    }
  });
  li.appendChild(go);

  const actions = document.createElement('span');
  actions.className = 'bm-actions';
  const edit = document.createElement('button');
  edit.type = 'button';
  edit.title = 'Заметка, цвет, теги, сборники';
  edit.appendChild(svgIco('pencil'));
  edit.addEventListener('click', () => openMarkEditor(m.id, { bookOf: bid }));
  const share = document.createElement('button');
  share.type = 'button';
  share.title = 'Скопировать ссылку';
  share.appendChild(svgIco('linkout'));
  share.addEventListener('click', () => shareSector(m.sector, m.chapter, bid));
  const del = document.createElement('button');
  del.type = 'button';
  del.title = 'Удалить';
  del.appendChild(svgIco('trash'));
  del.addEventListener('click', () => {
    if (bid === bookId) removeMark(m.id);
    else {
      const l = settings.marks[bid] || [];
      const i = l.findIndex(x => x.id === m.id);
      if (i >= 0) l.splice(i, 1);
      saveSettings();
    }
    renderClips();
    buildMarkPanel();
  });
  actions.append(edit, share, del);
  li.appendChild(actions);
  return li;
}

$('#btn-bookmark').addEventListener('click', toggleActiveBookmark);

/* ===== плавающая панель над выделением ===== */
/* На сенсорном экране панель — внизу экрана, а не над выделением: над выделением браузер
   рисует своё меню «Копировать / Поиск / Поделиться», и оно закрывало нашу панель целиком.
   Системное меню не сдвинуть, поэтому уходим мы (как панель режима перевода, `#mtsel-bar`). */
function showSelToolbar(range) {
  const bar = $('#sel-toolbar');
  bar.hidden = false;
  const bottom = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  bar.classList.toggle('sel-bottom', bottom);
  if (bottom) { bar.style.top = ''; bar.style.left = ''; return; }
  const r = range.getBoundingClientRect();
  bar.style.top = Math.max(4, r.top - bar.offsetHeight - 6) + 'px';
  bar.style.left = Math.min(window.innerWidth - bar.offsetWidth - 6,
    Math.max(6, r.left + r.width / 2 - bar.offsetWidth / 2)) + 'px';
}
function hideSelToolbar() { $('#sel-toolbar').hidden = true; }

document.addEventListener('selectionchange', () => {
  if (document.body.dataset.view !== 'reading') return;
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) { hideSelToolbar(); return; }
  const range = sel.getRangeAt(0);
  const member = (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement)
    .closest('.member');
  if (member && stream.contains(member) && member.contains(range.endContainer)) showSelToolbar(range);
  else hideSelToolbar();
});

/* Цветные кнопки панели выделения. mousedown/touchstart с preventDefault — иначе
   касание снимет выделение раньше, чем мы успеем его прочитать.

   ⚠️ Узла может не быть. Сборки нет, index.html и app.js — два отдельных файла, и
   браузер (или кеш) вполне может отдать их разных поколений: старая разметка + новый
   скрипт. Раньше это валило ВСЁ приложение — исключение на верхнем уровне обрывало
   выполнение файла, до init() дело не доходило, и вместо библиотеки был пустой экран.
   Поэтому привязки к необязательным узлам молча пропускаются: пропавшая кнопка —
   мелкая неприятность, пустая библиотека — поломка. */
function bindSelAction(el, fn) {
  if (!el) return;
  el.addEventListener('mousedown', e => { e.preventDefault(); fn(); });
  el.addEventListener('touchstart', e => { e.preventDefault(); fn(); }, { passive: false });
}
// то же и для обычных кнопок новых панелей
function bindClick(sel, fn) {
  const el = $(sel);
  if (el) el.addEventListener('click', fn);
}
(function buildSelPalette() {
  const pal = $('#sel-colors');
  if (!pal) return;
  for (const c of MARK_COLORS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch sw-' + c.id;
    b.title = 'Выделить: ' + c.name.toLowerCase();
    bindSelAction(b, () => addRangeMark(c.id, false));
    pal.appendChild(b);
  }
})();
bindSelAction($('#sel-note'), () => addRangeMark(DEFAULT_COLOR, true));

/* ===== машинный перевод выделенного =====
 * Показываем ТОЛЬКО карточкой поверх текста. В поток секторов машинный перевод
 * не попадает никогда: рядом стоит выверенный человеческий перевод, и на арабском
 * спутать их особенно дорого. Единственный мостик в книгу — кнопка «в заметку»,
 * которая кладёт текст в личную пометку пользователя, а не в текст книги.
 */
let mtPending = null;   // { text, from, to, result }

// куда переводим: второй язык книги, иначе русский
function mtTargetFor(from) {
  if (book && Array.isArray(book.languages)) {
    const other = book.languages.find(l => l !== from);
    if (other) return other;
  }
  return from === 'ru' ? 'en' : 'ru';
}

const mtProvider = () =>
  (mtAvailable().find(p => p.id === settings.mtProvider && p.ready) || {}).id
  || (mtAvailable().find(p => p.ready) || {}).id
  || 'mymemory';

/* ===== промпты перевода =====
 * Промпт — просьба ПОВЕРХ перевода: разобрать термины, дать примеры, объяснить
 * грамматику. Встроенные неизменяемы, свои живут в settings.mtPrompts (это не
 * секрет, поэтому им место именно в настройках и в резервной копии).
 *
 * `plain` особый: у него пустой текст, и тогда в системный промпт возвращается
 * строка «только перевод, без пояснений» (см. mtSystemPrompt в translate.js).
 */
const MT_PROMPTS_BUILTIN = [
  { id: 'plain', label: 'Точно', text: '' },
  {
    id: 'literal', label: 'Дословно',
    text: 'Дай два варианта, каждый со своей строки: сначала «Дословно:» — подстрочник, '
      + 'слово за словом, даже если звучит коряво; затем «Литературно:» — гладкий перевод.',
  },
  {
    id: 'explain', label: 'Подробно',
    text: 'После перевода добавь раздел «Разбор»: ключевые слова и термины, их корни '
      + 'и оттенки смысла, и почему выбран именно такой вариант перевода. Кратко, по пунктам.',
  },
  {
    id: 'examples', label: 'С примерами',
    text: 'После перевода добавь раздел «Примеры»: 2–3 других употребления ключевых слов '
      + 'и выражений этого фрагмента, каждое с переводом.',
  },
  {
    id: 'grammar', label: 'Грамматика',
    text: 'После перевода добавь раздел «Грамматика»: части речи, форма слова, падеж '
      + 'или огласовка окончания, синтаксическая роль. Только то, что есть во фрагменте.',
  },
];

const mtPromptAll = () => MT_PROMPTS_BUILTIN.concat(settings.mtPrompts || []);
const mtPromptById = id => mtPromptAll().find(p => p.id === id) || MT_PROMPTS_BUILTIN[0];
const mtPromptCur = () => mtPromptById(settings.mtPrompt || 'plain');

/* Чипсы выбора промпта. Живут в двух местах — в панели режима перевода (выбрать до
   запроса) и в карточке результата (переспросить иначе, не выделяя заново). */
function renderPromptChips(box, onPick) {
  if (!box) return;
  box.innerHTML = '';
  const curId = mtPromptCur().id;
  for (const p of mtPromptAll()) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mt-prompt' + (p.id === curId ? ' on' : '');
    b.textContent = p.label;
    b.title = p.text || 'Просто перевод, без пояснений';
    b.addEventListener('click', () => {
      settings.mtPrompt = p.id;
      saveSettings();
      onPick(p);
    });
    box.appendChild(b);
  }
}

/* Промпт понимают только ИИ-движки: MyMemory — словарь, у него нет куда положить
   просьбу. Молча отдать словарный перевод на просьбу «разбери грамматику» — обман,
   поэтому переключаем движок сами, а если ИИ не настроен — говорим прямо. */
function mtProviderForPrompt(promptId, current) {
  if (promptId === 'plain' || current !== 'mymemory') return current;
  const ai = mtAvailable().find(p => p.ready && p.id !== 'mymemory');
  if (ai) return ai.id;
  toast('Промпты работают только с ИИ — задайте ключ в настройках');
  return current;
}

/* Карточка результата встаёт ПОД абзацем, а не всплывашкой поверх текста: так её
   видно вместе с тем, что переводишь, и она ничего не заслоняет. Узел один и тот же,
   он просто переезжает в поток и обратно.
   ⚠️ Под абзацем — но НЕ внутри пары: машинный перевод по-прежнему не попадает в
   поток секторов (см. шапку translate.js). Его отделяют плашка «⚡ машинный перевод»,
   своя рамка и то, что он исчезает при закрытии и при смене главы — рядом с
   выверенным человеческим переводом спутать их нельзя. */
function placeMtCard(pairEl) {
  const card = $('#mt-card');
  if (pairEl && pairEl.parentNode === stream) {
    card.classList.add('mt-inline');
    /* Встаём ПОСЛЕ развёрнутых сносок этого абзаца, а не между ним и ими:
       toggleInlineFn ищет свою сноску, шагая по соседям и останавливаясь на первом
       не-.fn-inline. Влезь карточка в середину — повторный тап по ссылке не нашёл бы
       раскрытую сноску и открыл бы вторую такую же. */
    let anchor = pairEl;
    while (anchor.nextElementSibling && anchor.nextElementSibling.classList.contains('fn-inline')) {
      anchor = anchor.nextElementSibling;
    }
    anchor.insertAdjacentElement('afterend', card);
  } else {
    detachMtCard();   // абзац неизвестен (например, поиск) — прежнее поведение, поверх текста
  }
}

/* Вернуть карточку из потока в body. Обязательно ПЕРЕД перерисовкой главы:
   renderChapter чистит stream через innerHTML, и карточка вместе со всеми
   обработчиками была бы уничтожена — перевод перестал бы работать до перезагрузки. */
function detachMtCard() {
  const card = $('#mt-card');
  if (!card) return;
  card.classList.remove('mt-inline');
  if (card.parentNode !== document.body) document.body.appendChild(card);
}

function closeMt() {
  $('#mt-card').hidden = true;
  detachMtCard();
  if (mtModeOn()) $('#mtsel-bar').hidden = false;   // вернуть панель режима, если он ещё включён
}

/* Переводим СРАЗУ, без промежуточного меню выбора.
   Меню висело под панелью выделения — ровно там же, где браузер рисует своё
   «Копировать / Поиск / Поделиться», и системное перекрывало наше. Провайдер
   теперь переключается уже в карточке результата, а она прижата к низу экрана.
   Выделение снимаем первым делом: это и системное меню убирает. */
function startTranslate() {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return;
  const range = sel.getRangeAt(0);
  const el = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
  const member = el.closest('.member');
  if (!member) return;
  const from = member.getAttribute('lang') || (book && book.languages[0]) || 'en';
  mtPending = {
    text: sel.toString().trim(), from, to: mtTargetFor(from),
    pair: member.closest('.pair'), result: null,
  };
  runTranslate(mtProvider());
}

// переключатели провайдера внутри карточки
function renderMtProviders(active) {
  const box = $('#mt-providers');
  if (!box) return;
  box.innerHTML = '';
  for (const p of mtAvailable()) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mt-prov' + (p.id === active ? ' on' : '') + (p.ready ? '' : ' off');
    b.textContent = p.label;
    b.title = p.ready ? p.note : p.note + ' — не настроен';
    b.disabled = !p.ready || p.id === active;
    b.addEventListener('click', () => runTranslate(p.id));
    box.appendChild(b);
  }
}

async function runTranslate(providerId) {
  if (!mtPending) return;
  const { text, from, to } = mtPending;
  const prompt = mtPromptCur();
  providerId = mtProviderForPrompt(prompt.id, providerId);
  settings.mtProvider = providerId;
  saveSettings();
  // карточка встаёт под абзацем — панель режима внизу ей больше не мешает и остаётся
  // на месте: можно сразу выделять следующий фрагмент
  placeMtCard(mtPending.pair);
  if (mtModeOn()) $('#mtsel-bar').hidden = !$('#mt-card').classList.contains('mt-inline');

  // снять выделение сразу — заодно закрывается системное меню браузера
  hideSelToolbar();
  const s = window.getSelection();
  if (s) s.removeAllRanges();

  const body = $('#mt-body');
  const label = () => `${langName(from)} → ${langName(to)}`
    + (prompt.id === 'plain' ? '' : ' · ' + prompt.label);
  $('#mt-source').textContent = label();
  body.textContent = 'Перевожу…';
  body.classList.remove('mt-error');
  renderMtProviders(providerId);
  // смена промпта прямо в карточке — переспросить тем же выделением, не выделяя заново
  renderPromptChips($('#mt-prompts'), () => runTranslate(providerId));
  $('#mt-card').hidden = false;

  try {
    const r = await mtTranslate(text, from, to, providerId, {
      model: settings.mtModel, extra: prompt.text, promptId: prompt.id,
    });
    body.textContent = r.text;
    $('#mt-source').textContent = label() + (r.cached ? ' · из кэша' : '');
    mtPending.result = r.text;
    // ответ бывает длинным и уезжает за нижний край — подтянуть, но только если правда нужно
    if ($('#mt-card').classList.contains('mt-inline')) {
      $('#mt-card').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  } catch (err) {
    body.textContent = err.message;
    body.classList.add('mt-error');
    mtPending.result = null;
  }
  // провайдер мог погаснуть на неудаче (нет функции / нет ключа) — перерисуем
  renderMtProviders(providerId);
}

bindSelAction($('#sel-mt'), startTranslate);
bindClick('#mt-close', closeMt);
bindClick('#mt-copy', () => {
  const t = mtPending && mtPending.result;
  if (!t) return;
  if (navigator.clipboard) navigator.clipboard.writeText(t).then(() => toast('Скопировано'), () => toast('Не удалось'));
});
/* Единственный путь машинного перевода внутрь книги — личная пометка, и она
   честно подписана как машинная: своя мысль и машинный черновик не должны
   выглядеть одинаково, когда через полгода перечитываешь вырезки. */
bindClick('#mt-to-note', () => {
  const t = mtPending && mtPending.result;
  if (!t || !book) return;
  const list = markList();
  list.push({
    id: newMarkId(), chapter: chapterOf(activeEl), sector: activeEl ? activeEl.dataset.id : 's001',
    lang: mtPending.from, start: null, end: null, color: null,
    note: `[машинный перевод${mtPromptCur().id === 'plain' ? '' : ' · ' + mtPromptCur().label}] ` + t,
    tags: ['машинный перевод'],
    text: mtPending.text, page: currentPage(), ts: Date.now(), edited: 0,
  });
  saveSettings();
  applyMarks();
  buildMarkPanel();
  closeMt();
  toast('Сохранено в пометки');
});

/* ===== РЕЖИМ ПЕРЕВОДА: выделение без системного меню =====
 * Обычное выделение текста на телефоне бесполезно для перевода: браузер сам рисует
 * над ним «Копировать / Поиск / Поделиться», и это меню перекрывает нашу панель —
 * до кнопки перевода просто не дотянуться. Спорить с системным меню нельзя, его
 * не подвинуть и не убрать.
 *
 * Поэтому здесь системного выделения НЕТ ВОВСЕ: в режиме перевода текст получает
 * `user-select: none`, браузеру нечего показывать — и меню не появляется. Выделение
 * своё: тап по слову берёт слово, тап по второму слову растягивает до фразы, кнопка
 * берёт абзац целиком. Панель прижата к низу экрана, далеко от пальца и от текста.
 *
 * ⚠️ Не «чинить» это возвращением обычного выделения — оно и было причиной.
 */
const mtSel = { member: null, start: 0, end: 0, anchor: null, lastMember: null, lastTap: 0 };

const mtModeOn = () => document.body.dataset.mtmode === '1';

/* Символьное смещение точки экрана внутри члена пары. Смещения считаем по
   textContent — та же система координат, что у пометок и поиска. */
function caretOffset(member, x, y) {
  let node = null, off = 0;
  if (document.caretRangeFromPoint) {
    const r = document.caretRangeFromPoint(x, y);
    if (!r) return null;
    node = r.startContainer; off = r.startOffset;
  } else if (document.caretPositionFromPoint) {
    const p = document.caretPositionFromPoint(x, y);
    if (!p) return null;
    node = p.offsetNode; off = p.offset;
  } else return null;
  if (!node || !member.contains(node)) return null;
  if (node.nodeType !== 3) return null;
  const walker = document.createTreeWalker(member, NodeFilter.SHOW_TEXT);
  let pos = 0, n;
  while ((n = walker.nextNode())) {
    if (n === node) return pos + off;
    pos += n.nodeValue.length;
  }
  return null;
}

/* Границы слова вокруг позиции. Intl.Segmenter знает про арабскую вязь и огласовки
   куда лучше любой регулярки; запасной путь — на случай старых движков. Если палец
   попал в пробел или знак препинания, берём ближайшее слово, а не пустоту: иначе
   аккуратный тап по короткому слову часто не давал бы ничего. */
function wordAt(text, pos) {
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    const segs = [...new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text)]
      .filter(s => s.isWordLike);
    if (!segs.length) return null;
    let best = null, bestDist = Infinity;
    for (const s of segs) {
      const start = s.index, end = s.index + s.segment.length;
      if (pos >= start && pos < end) return { start, end };
      const d = pos < start ? start - pos : pos - end;
      if (d < bestDist) { bestDist = d; best = { start, end }; }
    }
    return bestDist <= 2 ? best : null;   // далеко от слов — считаем, что промах
  }
  const re = /[\p{L}\p{M}\p{N}_'’ـ-]+/gu;
  let m, best = null, bestDist = Infinity;
  while ((m = re.exec(text))) {
    const start = m.index, end = start + m[0].length;
    if (pos >= start && pos < end) return { start, end };
    const d = pos < start ? start - pos : pos - end;
    if (d < bestDist) { bestDist = d; best = { start, end }; }
  }
  return bestDist <= 2 ? best : null;
}

/* Подкраска диапазона по кускам текстовых узлов. Отдельно от highlightRange:
   тот зовёт surroundContents на весь диапазон и молча ничего не красит, стоит
   фразе пересечь <b> или ссылку на сноску — а невидимое выделение хуже, чем
   никакого. Здесь каждый кусок оборачивается в своём узле, так что пересечения
   разметки не мешают. */
function paintParts(root, start, end, cls, data) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const jobs = [];
  let pos = 0, n;
  while ((n = walker.nextNode())) {
    const len = n.nodeValue.length;
    const s = Math.max(start, pos), e = Math.min(end, pos + len);
    if (e > s) jobs.push({ node: n, s: s - pos, e: e - pos });
    pos += len;
    if (pos >= end) break;
  }
  let painted = 0;
  for (const j of jobs) {
    try {
      const r = document.createRange();
      r.setStart(j.node, j.s);
      r.setEnd(j.node, j.e);
      const mark = document.createElement('mark');
      mark.className = cls;
      if (data) Object.assign(mark.dataset, data);
      r.surroundContents(mark);
      painted++;
    } catch { /* кусок не обернулся — остальные всё равно покрасим */ }
  }
  return painted;
}

function paintMtSel() {
  stream.querySelectorAll('mark.mtsel').forEach(unwrap);
  if (!mtSel.member || mtSel.end <= mtSel.start) return;
  paintParts(mtSel.member, mtSel.start, mtSel.end, 'mtsel');
}

function mtSelText() {
  if (!mtSel.member || mtSel.end <= mtSel.start) return '';
  return mtSel.member.textContent.slice(mtSel.start, mtSel.end).replace(/\s+/g, ' ').trim();
}

function clearMtSel() {
  mtSel.member = null; mtSel.anchor = null; mtSel.start = 0; mtSel.end = 0;
  paintMtSel();
  updateMtSelBar();
}

function updateMtSelBar() {
  const prev = $('#mtsel-preview');
  if (!prev) return;
  const txt = mtSelText();
  prev.textContent = txt ? (txt.length > 100 ? txt.slice(0, 100) + '…' : txt)
    : 'Тап по слову — выделить. Тап по второму — вся фраза между ними.';
  prev.classList.toggle('mtsel-empty', !txt);
  $('#mtsel-go').disabled = !txt;
  $('#mtsel-clear').disabled = !txt;
}

/* Тап в режиме перевода. Capture + stopPropagation: ниже по дереву висит обычный
   обработчик чтения (раскрыть второй язык, открыть пометку), и в этом режиме он
   только мешал бы. */
stream.addEventListener('click', e => {
  if (!mtModeOn()) return;
  const member = e.target.closest && e.target.closest('.member');
  if (!member || !stream.contains(member)) return;
  e.preventDefault();
  e.stopPropagation();
  /* Двойной тап по тому же абзацу — весь абзац целиком. Кнопка «Весь абзац» в панели
     есть, но тянуться к ней ради самого частого действия неудобно. */
  const now = Date.now();
  if (mtSel.lastMember === member && now - (mtSel.lastTap || 0) < 400) {
    mtSel.lastTap = 0;
    mtSel.anchor = null;
    mtSel.start = 0;
    mtSel.end = member.textContent.length;
    paintMtSel();
    updateMtSelBar();
    return;
  }
  mtSel.lastMember = member;
  mtSel.lastTap = now;

  const off = caretOffset(member, e.clientX, e.clientY);
  if (off === null) return;
  const w = wordAt(member.textContent, off);
  if (!w) return;
  if (mtSel.member === member && mtSel.anchor) {
    // второй тап — растянуть от слова-якоря до этого слова (в любую сторону)
    mtSel.start = Math.min(mtSel.anchor.start, w.start);
    mtSel.end = Math.max(mtSel.anchor.end, w.end);
  } else {
    mtSel.member = member;
    mtSel.anchor = w;
    mtSel.start = w.start;
    mtSel.end = w.end;
  }
  paintMtSel();
  updateMtSelBar();
}, true);

// перерисовка нужна ради подсветки выбранного: сам выбор уже сохранён в settings
function refreshMtselPrompts() { renderPromptChips($('#mtsel-prompts'), refreshMtselPrompts); }

/* Пояс и подтяжки к `user-select: none`. В большинстве браузеров хватает и одного
   CSS, но в части webview (и в Firefox на Android) долгий тап всё равно запускает
   выделение и системное меню поверх нашей панели. Отменяем оба события в зародыше —
   и только в режиме перевода, чтобы обычное чтение с копированием не сломать. */
['selectstart', 'contextmenu'].forEach(ev => {
  stream.addEventListener(ev, e => { if (mtModeOn()) e.preventDefault(); });
});

function setMtMode(on) {
  if (on && !book) { toast('Сначала откройте книгу'); return; }
  if (on) document.body.dataset.mtmode = '1';
  else delete document.body.dataset.mtmode;
  $('#btn-mtmode').classList.toggle('on', on);
  $('#mtsel-bar').hidden = !on;
  clearMtSel();
  if (on) {
    hideSelToolbar();
    const s = window.getSelection();
    if (s) s.removeAllRanges();
    refreshMtselPrompts();
    toast('Тап по слову. Второй тап — до конца фразы');
  } else {
    closeMt();
  }
}

bindClick('#btn-mtmode', () => setMtMode(!mtModeOn()));
bindClick('#mtsel-off', () => setMtMode(false));
bindClick('#mtsel-clear', clearMtSel);
bindClick('#mtsel-all', () => {
  // абзац целиком: либо тот, где уже выделяли, либо текущий по прокрутке
  const member = mtSel.member || (activeEl && activeEl.querySelector('.member'));
  if (!member) { toast('Сначала тапните по абзацу'); return; }
  mtSel.member = member;
  mtSel.anchor = null;
  mtSel.start = 0;
  mtSel.end = member.textContent.length;
  paintMtSel();
  updateMtSelBar();
});
bindClick('#mtsel-go', () => {
  const text = mtSelText();
  if (!text) return;
  const from = mtSel.member.getAttribute('lang') || (book && book.languages[0]) || 'en';
  mtPending = {
    text, from, to: mtTargetFor(from),
    pair: mtSel.member.closest('.pair'), result: null,
  };
  runTranslate(mtProvider());
});

/* ===== ПОДСТРОЧНИК: перевод под словом =====
 * Механика — в gloss.js, формат — SPEC 3.4c. Глоссы приходят ВМЕСТЕ С КНИГОЙ
 * (`<книга>/gloss/<язык>/<глава>.md`), а не из встроенного словаря: словарь давал
 * перевод леммы, слепой к предложению, и на омонимах врал (см. шапку gloss.js).
 * Здесь только то, что знает про приложение: кнопка, настройки и наложение на
 * текущую главу.
 */

// языки книги, у которых есть слой подстрочника (book.json → "gloss": ["en"])
function glossLangs() {
  if (!book || !Array.isArray(book.gloss)) return [];
  return book.gloss.filter(l => book.languages.includes(l));
}

const glossKey = (lang, file) => `${bookId}/${lang}/${file}`;
const chapterFileOf = ci => (book && book.chapters[ci] && book.chapters[ci].file) || '';
const chapterFile = () => chapterFileOf(chapterIndex);

/* Подстрочник текущей главы. Грузится фоном: глава не должна его ждать, а когда
   файл приедет, подписи лягут на уже отрисованный текст. */
async function ensureGlossChapter() {
  const files = inStream().map(chapterFileOf).filter(Boolean);   // статья: главы всего потока
  const langs = glossLangs();
  if (!files.length || !langs.length) { updateGlossBtn(); return; }
  await Promise.all(files.flatMap(file => langs.map(l =>
    glLoadChapter(glossKey(l, file), `${base}gloss/${l}/${file}`, fetchBookText))));
  if (settings.gloss.on) applyGloss();
  updateGlossBtn();
  setupGlossSettings();
}

// подписи есть, если хоть у одного языка главы разобрался непустой файл
function glossReady() {
  return inStream().some(ci => glossLangs().some(l => {
    const m = glChapter(glossKey(l, chapterFileOf(ci)));
    return m && m.size > 0;
  }));
}

function updateGlossBtn() {
  const btn = $('#btn-gloss');
  if (!btn) return;
  btn.hidden = !glossLangs().length;
  btn.classList.toggle('on', !!settings.gloss.on);
}

// кегль и приглушённость — чистый CSS, перекладывать текст ради них незачем
function applyGlossStyle() {
  document.body.style.setProperty('--gl-size', settings.gloss.size + 'em');
  document.body.style.setProperty('--gl-dim', String(settings.gloss.dim));
}

function applyGloss() {
  const g = settings.gloss;
  document.body.toggleAttribute('data-gloss', !!g.on);
  // отметка «здесь подписи скрыты, а не отсутствуют» — нужна только когда отбор включён
  document.body.toggleAttribute('data-gloss-ok', !!(g.on && g.onlyVerified));
  applyGlossStyle();
  stream.querySelectorAll('.member').forEach(m => glClear(m));
  if (g.on && book) for (const ci of inStream()) {
    // подписи привязаны к сектору СВОЕЙ главы: `s003` в статье есть в каждом разделе
    const file = chapterFileOf(ci);
    for (const lang of glossLangs()) {
      const sectors = glChapter(glossKey(lang, file));
      if (!sectors) continue;
      for (const el of stream.querySelectorAll(`.pair[data-chapter="${ci}"]`)) {
        const sec = sectors.get(el.dataset.id);
        if (!sec) continue;
        /* Выверенность — на секторе. «Только выверенное» просто не рисует
           неподтверждённое: для тафсира гарантию даёт это, а не оформление.
           Пунктиром тут не обойтись — пока не выверено ничего, пунктир под каждой
           подписью это пунктир на всей странице, то есть шум. */
        el.classList.toggle('gl-unverified', !sec.verified);
        if (g.onlyVerified && !sec.verified) continue;
        const mem = el.querySelector('.member.lang-' + lang);
        if (mem) glApplyEntries(mem, sec.entries, { showFunction: g.func });
      }
    }
  }
  closeGlossPop();
  updateGlossBtn();
}

function setGlossMode(on) {
  if (on && !glossLangs().length) {
    toast(book ? 'У этой книги нет слоя подстрочника' : 'Сначала откройте книгу');
    return;
  }
  settings.gloss.on = !!on;
  saveSettings();
  applyGloss();
  setupGlossSettings();
  if (on && !glossReady()) toast('У этой главы подписи ещё не подготовлены');
}

bindClick('#btn-gloss', () => setGlossMode(!settings.gloss.on));

/* ===== УЧЕБНЫЕ ПОЯСНЕНИЯ (SPEC 3.4j) =====
 * В учебных книгах под абзацами стоят свёрнутые плашки: грамматика, живой язык, слова
 * главы, вопросы к главе… Это обычные callout’ы; какие из них учебный слой, книга
 * говорит в манифесте: "study": { "grammar": "Грамматика", … }. Читатель выключает их
 * кнопкой с лампочкой целиком или в настройках по видам — кому-то они не нужны.
 * Прячем стилем, не перерисовывая текст: правило действует и на главы, которые
 * дорисуются потом (лента статьи, следующая глава), и ничего не сдвигает в разметке.
 */

// настройки из хранилища или аккаунта: чужое и битое — к виду по умолчанию
function studySettings(v) {
  const s = Object.assign({}, DEFAULTS.study, v && typeof v === 'object' ? v : {});
  s.on = s.on !== false;
  s.off = Array.isArray(s.off) ? s.off.filter(t => typeof t === 'string') : [];
  return s;
}

// виды учебных плашек открытой книги — в порядке манифеста
function studyTypes() {
  const st = book && book.study;
  if (!st || typeof st !== 'object' || Array.isArray(st)) return [];
  return Object.keys(st).filter(t => /^[a-z][a-z0-9-]*$/.test(t));
}

const studyShown = () => settings.study.on && studyTypes().some(t => !settings.study.off.includes(t));

function applyStudy() {
  let el = document.getElementById('study-style');
  if (!el) {
    el = document.createElement('style');
    el.id = 'study-style';
    document.head.appendChild(el);
  }
  const types = studyTypes();
  const hide = settings.study.on ? types.filter(t => settings.study.off.includes(t)) : types;
  el.textContent = hide.length ? hide.map(t => `#stream .callout-${t}`).join(', ') + ' { display: none; }' : '';
  const btn = $('#btn-study');
  if (btn) {
    btn.hidden = !types.length;
    btn.classList.toggle('on', studyShown());
    btn.title = studyShown() ? 'Учебные пояснения показаны — скрыть' : 'Учебные пояснения скрыты — показать';
  }
  setupStudySettings();
}

function setStudyMode(on, { quiet = false } = {}) {
  if (!studyTypes().length) {
    toast(book ? 'В этой книге нет учебных пояснений' : 'Сначала откройте книгу');
    return;
  }
  settings.study.on = !!on;
  // включили, а все виды выключены по одному — показываем все, иначе кнопка «не работает»
  if (on && studyTypes().every(t => settings.study.off.includes(t))) settings.study.off = [];
  saveSettings();
  applyStudy();
  if (!quiet) toast(on ? 'Пояснения показаны' : 'Пояснения скрыты. Вернуть — та же кнопка с лампочкой');
}

bindClick('#btn-study', () => setStudyMode(!studyShown()));

/* ===== СЛОВО ПО КАСАНИЮ =====================================================
 * Касание слова изучаемого языка — карточка: перевод в этом месте, озвучка слова,
 * предложения и абзаца, «В мои слова». Как в Smart Book: простое касание, без режима
 * и без выделения. Простое касание целиком наше — системного меню браузера при нём не
 * бывает (оно приходит с долгим нажатием и выделением, см. «РЕЖИМ ПЕРЕВОДА»).
 *
 * - Касание мимо слов (поля, пробелы между строками) идёт дальше по обработчику:
 *   в одноязычном виде оно, как раньше, раскрывает второй язык. Поэтому попадание
 *   проверяется строго, по прямоугольникам самого слова (`pointOnRange`), а не
 *   «ближайшее слово», как в режиме перевода.
 * - Перевод: подпись подстрочника, если слово подписано (её дала книга); иначе
 *   выбранный движок перевода. ИИ получает и предложение — перевод нужен в этом месте,
 *   а не словарный; кэш поэтому различает предложения. Ответ подписан как машинный.
 * - Озвучка — голоса устройства (Web Speech API): бесплатно и без сети. Для английского
 *   они хорошие; для арабского зависят от телефона.
 * - «В мои слова» — обычная пометка с тегом «мои слова» и предложением в `ctx`: она
 *   сразу видна в «Вырезках», нового хранилища нет (BACKLOG, «Словарь слов с контекстом»).
 * - Подписанное слово подстрочника (span.gl) открывает ту же карточку: в строке длинная
 *   глосса срезается многоточием, а здесь видна целиком.
 */
const wordCard = { open: false, member: null, start: 0, end: 0, lang: '', word: '', sentence: '', translation: '' };
let glPop = null;   // прежнее имя: открыта ли карточка (его проверяют и другие места)

function wordTapOn(lang) {
  const mode = settings.wordTap || 'auto';
  if (mode === 'off' || !lang || lang === 'ru') return false;
  return mode === 'all' || lang !== 'ar';
}

// текстовые смещения внутри члена пары → Range (та же система координат, что у пометок)
function rangeAtOffsets(root, start, end) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const r = document.createRange();
  let pos = 0, started = false, n;
  while ((n = walker.nextNode())) {
    const len = n.nodeValue.length;
    if (!started && start <= pos + len) { r.setStart(n, start - pos); started = true; }
    if (started && end <= pos + len) { r.setEnd(n, end - pos); return r; }
    pos += len;
  }
  return null;
}

function pointOnRange(r, x, y) {
  for (const q of r.getClientRects()) {
    if (x >= q.left - 3 && x <= q.right + 3 && y >= q.top - 3 && y <= q.bottom + 3) return true;
  }
  return false;
}

// предложение со словом и где оно начинается в тексте абзаца (чтобы выделить слово)
function sentenceSpan(text, pos, lang) {
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    for (const s of new Intl.Segmenter(lang || undefined, { granularity: 'sentence' }).segment(text)) {
      if (pos >= s.index && pos < s.index + s.segment.length) {
        const lead = s.segment.length - s.segment.trimStart().length;
        return { text: s.segment.trim(), start: s.index + lead };
      }
    }
  }
  const lead = text.length - text.trimStart().length;
  return { text: text.trim(), start: lead };
}

function sentenceAround(text, pos, lang) {
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    for (const s of new Intl.Segmenter(lang || undefined, { granularity: 'sentence' }).segment(text)) {
      if (pos >= s.index && pos < s.index + s.segment.length) return s.segment.trim();
    }
  }
  return text.trim();
}

function wordTapCard(e) {
  if (!window.getSelection().isCollapsed) return false;
  const member = e.target.closest('.member');
  if (!member || !stream.contains(member)) return false;
  if (!wordTapOn(member.getAttribute('lang'))) return false;
  if (e.target.closest('a, button, figure, .callout, .slides')) return false;
  const off = caretOffset(member, e.clientX, e.clientY);
  if (off === null) return false;
  const w = wordAt(member.textContent, off);
  if (!w) return false;
  const r = rangeAtOffsets(member, w.start, w.end);
  if (!r || !pointOnRange(r, e.clientX, e.clientY)) return false;
  openWordCard(member, w.start, w.end, null, r.getBoundingClientRect());
  return true;
}

function openGlossPop(span) {
  const member = span.closest('.member');
  const r = document.createRange();
  r.selectNodeContents(span);
  const off = member && selectionOffsets(member, r);
  if (!off) return;
  openWordCard(member, off.start, off.end, span.dataset.g, span.getBoundingClientRect());
}

function openWordCard(member, start, end, gloss, rect) {
  if (!$('#gl-pop-mt')) return;   // старая разметка из кеша: карточки нового вида в ней нет
  const text = member.textContent;
  const lang = member.getAttribute('lang') || displayLangs()[0];
  const sp = sentenceSpan(text, start, lang);
  Object.assign(wordCard, {
    open: true, member, start, end, lang,
    word: text.slice(start, end).replace(/[^\p{L}\p{M}\p{N}'’-]+$/u, ''),
    sentence: sp.text,
    sentStart: sp.start,
    translation: gloss || '',
    sentTr: '',
    aiP: null,    // один запрос к своему серверу на карточку: и слово, и предложение
  });
  glPop = wordCard;
  wordCard.openedAt = Date.now();   // касание, открывшее карточку, не должно её же и закрыть
  const ipa = $('#gl-pop-ipa');
  if (ipa) { ipa.hidden = true; ipa.textContent = ''; }
  renderSentenceSrc();
  $('#gl-pop-word').textContent = wordCard.word;
  $('#gl-pop-word').setAttribute('lang', lang);
  $('#gl-pop-gloss').textContent = gloss || '';
  $('#gl-pop-gloss').hidden = !gloss;
  $('#gl-pop-mt').hidden = !!gloss;
  // словарь — всем и сразу; «в этом месте» решает translateWord, глядя на его ответ
  const me = { member, start };
  if ($('#gl-pop-dict')) $('#gl-pop-dict').hidden = true;
  wordCard.dictP = dictLookup(lang, wordCard.word).then(d => {
    if (wordCard.member === me.member && wordCard.start === me.start) {
      renderDict(d);
      if (ipa && d && d.t) { ipa.textContent = `[${d.t}]`; ipa.hidden = false; }
      fitCard();
    }
    return d;
  }, () => null);
  if (!gloss) translateWord();
  fillSentence();
  $('#gl-pop-slow').setAttribute('aria-pressed', String(!!settings.ttsSlow));
  const save = $('#gl-pop-save');
  save.disabled = false;
  save.textContent = 'В мои слова';
  // одноязычный режим: раньше любое касание абзаца раскрывало перевод, теперь
  // касание слова открывает карточку — перевод абзаца остаётся в одно нажатие отсюда
  const peek = $('#gl-pop-peek'), pairEl = member.closest('.pair');
  if (peek) {
    peek.hidden = !(settings.visibility !== 'both' && pairEl && pairEl.querySelectorAll('.member').length > 1);
    peek.textContent = pairEl && pairEl.classList.contains('peek') ? 'Скрыть перевод' : 'Перевод абзаца';
  }

  const pop = $('#gl-pop');
  pop.hidden = false;
  // измерять можно только показанным: у скрытого нет ни ширины, ни высоты
  const w = pop.offsetWidth, h = pop.offsetHeight;
  const left = Math.max(8, Math.min(window.innerWidth - w - 8, rect.left + rect.width / 2 - w / 2));
  const below = rect.bottom + 8 + h < window.innerHeight;
  pop.style.left = (left + window.scrollX) + 'px';
  pop.style.top = ((below ? rect.bottom + 8 : Math.max(8, rect.top - h - 8)) + window.scrollY) + 'px';

  if (!settings.wordTapHint && settings.visibility !== 'both') {
    settings.wordTapHint = true;
    saveSettings();
    toast('Перевод абзаца — кнопкой в карточке или касанием мимо слов');
  }
}

function showWordMt(text, note, retry) {
  const box = $('#gl-pop-mt');
  box.textContent = '';
  box.classList.toggle('gl-pop-err', !!retry);
  const t = document.createElement('span');
  t.textContent = text;
  box.appendChild(t);
  if (note) {
    const s = document.createElement('small');
    s.textContent = note;
    box.appendChild(s);
  }
  if (retry) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = 'Повторить';
    b.addEventListener('click', () => translateWord());
    box.appendChild(b);
  }
  fitCard();
}

/* Сбой сети браузер называет по-своему: Chrome — «Failed to fetch», Firefox —
   «NetworkError…», Safari — «Load failed». Читателю это ничего не говорит. */
const isNetErr = err => err instanceof TypeError
  || /failed to fetch|networkerror|load failed|abort/i.test(String(err && err.message));
const pause = ms => new Promise(r => setTimeout(r, ms));

async function translateWord() {
  const c = { ...wordCard };
  const to = 'ru';
  if (c.lang === to) { $('#gl-pop-mt').hidden = true; return; }
  const stale = () => wordCard.member !== c.member || wordCard.start !== c.start;   // карточку уже сменили
  showWordMt('Перевожу…');
  /* 1. Свой сервер: ИИ видит предложение — тем, кому хозяин открыл (семья, тест, подписка).
        Не пустил (403) — запоминаем до конца сессии; потолок на сегодня (429) или сбой —
        молча идём дальше, к словарю и бесплатному переводчику. */
  const st = await aiWordStatus();
  if (stale()) return;
  if (st.ai) {
    try {
      const r = await aiWordOnce();
      if (stale()) return;
      wordCard.translation = r.t;
      showWordAi(r);
      return;
    } catch (err) {
      if (stale()) return;
      if (err.status === 403 && aiWord.st) aiWord.st = { ...aiWord.st, ai: false };
    }
  }
  /* 2. Словарь знает слово — его значений и довольно: MyMemory на отдельных словах путает
        (untidy → «грязный», the → «когда:»), и его догадка рядом со словарём только сбивает. */
  const d = await c.dictP;
  if (stale()) return;
  if (d) {
    $('#gl-pop-mt').hidden = true;
    if (!wordCard.translation) wordCard.translation = dictFirst(d);
    return;
  }
  const viaAi = id => mtTranslate(c.word, c.lang, to, id, {
    model: settings.mtModel,
    extra: `Это слово из предложения: «${c.sentence}». Переведи слово именно в этом месте, `
      + 'одним–тремя словами; если словарная форма другая — добавь её в скобках. Без пояснений.',
    promptId: 'w' + hashId(c.sentence).toString(36),
  });
  const viaMm = () => mtTranslate(c.word, c.lang, to, 'mymemory');
  /* Порядок попыток. На телефоне MyMemory однажды ответил голым «Failed to fetch»
     (02.12.2026): связь мигнула или сервис не пустил адрес — так что одна неудача ещё
     не повод сдаваться. Выбран ИИ — он первым, MyMemory запасным; выбран MyMemory —
     повтор через паузу, потом ИИ, если он доступен. */
  const sel = settings.mtProvider;
  const aiIds = ['openrouter', 'claude'].filter(id => MT_PROVIDERS[id] && MT_PROVIDERS[id].available());
  const mm = { mm: true, run: viaMm };
  const tries = sel !== 'mymemory' && aiIds.includes(sel)
    ? [{ run: () => viaAi(sel) }, mm]
    : [mm, { mm: true, run: () => pause(1200).then(viaMm) }, ...aiIds.map(id => ({ run: () => viaAi(id) }))];
  // MyMemory на редкое слово возвращает его же («pall» → «pall») — это не перевод
  const bare = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  let last = null, echo = false;
  for (const t of tries) {
    if (t.mm && echo) continue;   // повтор отдал бы то же самое из кеша
    try {
      const r = await t.run();
      if (stale()) return;
      if (bare(r.text) === bare(c.word)) { echo = true; last = null; continue; }
      wordCard.translation = r.text;
      showWordMt(r.text, `машинный перевод · ${r.provider.label}`);
      return;
    } catch (err) {
      last = err;
      if (stale()) return;
    }
  }
  if (echo) { showWordMt('Бесплатный переводчик этого слова не знает.'); $('#gl-pop-mt').classList.add('gl-pop-err'); return; }
  showWordMt(isNetErr(last)
    ? 'Переводчик не ответил: нет связи с сервисом. Если включён VPN — попробуйте без него.'
    : 'Не удалось перевести: ' + (last && last.message || 'неизвестная ошибка'), '', true);
}

/* ── ИИ-перевод слова через свой сервер (служба perevod, 04.12.2026) ─────────────────────
   Ключ модели живёт только на сервере; читалка шлёт слово, предложение и пропуск вошедшего
   (токен Supabase). Кого пускать, решает хозяин на странице «Доступ к ИИ-переводу».
   Код службы и порядок выкладки — ~/projects/work/server/perevod. */
const WORD_API = 'https://perevod.159-195-81-115.sslip.io';
let aiWord = { uid: null, at: 0, st: null };

async function wordApi(path, body, ms) {
  const token = window.SB && typeof SB.accessToken === 'function' ? await SB.accessToken() : null;
  if (!token) { const e = new Error('Войдите в читалку'); e.status = 401; throw e; }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms || 15000);
  let res;
  try {
    res = await fetch(WORD_API + path, {
      method: body ? 'POST' : 'GET',
      headers: body ? { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }
        : { Authorization: 'Bearer ' + token },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctl.signal,
    });
  } finally { clearTimeout(timer); }
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok) {
    const e = new Error((data && data.error) || `Сервер ответил ${res.status}`);
    e.status = res.status;
    throw e;
  }
  return data;
}

/* Хозяин проверяет, что видят читатели без доступа, не выходя из аккаунта (06.12.2026):
   переключатель на странице «Доступ к ИИ-переводу», хранится только на этом устройстве. */
const AS_GUEST_KEY = 'chitalka:aiAsGuest';
function aiAsGuest() {
  try { return localStorage.getItem(AS_GUEST_KEY) === '1'; } catch { return false; }
}
const guestView = st => (st && st.admin && aiAsGuest() ? { ...st, ai: false, asGuest: true } : st);

// что сервер думает о вошедшем: открыт ли ИИ, хозяин ли — на полчаса и до смены аккаунта
async function aiWordStatus(force) {
  const none = { ai: false, admin: false };
  if (!backendReady() || !(await SB.isSignedIn())) return none;
  const user = await SB.currentUser();
  const uid = user && user.id;
  if (!force && aiWord.st && aiWord.uid === uid && Date.now() - aiWord.at < 30 * 60e3) return guestView(aiWord.st);
  // слово и предложение спрашивают одновременно — второй ждёт ответа первого
  if (!force && aiWord.pending && aiWord.uid === uid) return aiWord.pending.then(guestView, () => none);
  try {
    aiWord = { ...aiWord, uid, pending: wordApi('/me', null, 8000) };
    const st = await aiWord.pending;
    aiWord = { uid, at: Date.now(), st };
    return guestView(st);
  } catch {
    aiWord = { ...aiWord, pending: null };
    // сервер молчит — не держим это полчаса: попробуем на следующем слове
    return none;
  }
}

const aiWordAsk = c => wordApi('/slovo', { word: c.word, sentence: c.sentence, lang: c.lang }, 20000);
// слово и предложение спрашиваются одним запросом: кто первый попросил, тот и запустил
function aiWordOnce() {
  if (!wordCard.aiP) wordCard.aiP = aiWordAsk({ ...wordCard });
  return wordCard.aiP;
}

function showWordAi(r) {
  const box = $('#gl-pop-mt');
  box.textContent = '';
  box.classList.remove('gl-pop-err');
  const t = document.createElement('span');
  t.textContent = r.t;
  box.appendChild(t);
  for (const [label, val] of [['словарная форма', r.f], ['оборот', r.o]]) {
    if (!val || val.toLowerCase() === wordCard.word.toLowerCase()) continue;
    const line = document.createElement('div');
    line.className = 'gl-pop-extra';
    line.textContent = `${label}: ${val}`;
    box.appendChild(line);
  }
  const s = document.createElement('small');
  s.textContent = 'ИИ · с учётом предложения';
  box.appendChild(s);
  box.hidden = false;
  fitCard();
}

/* ── Словарь из Викисловаря (slovar/en-ru, CC BY-SA 4.0; сборка — tools/slovar-build.py) ──
   Разложен по файлам по первым двум буквам слова, файл грузится при первом касании и
   остаётся в кеше воркера. Значения не знают предложения — показываются списком, как в
   бумажном словаре; выбор за читателем. Подстрочнику словарь не годится (там одна подпись
   и она обязана подходить к месту), карточке — годится. */
const DICT_DIRS = { en: 'slovar/en-ru/' };
const dictShards = new Map();

function dictShardKey(h) {
  const a = h[0] || '', b = h[1] || '';
  if (!/[a-z]/.test(a)) return '_';
  return a + (/[a-z]/.test(b) ? b : '_');
}

function dictShard(lang, key) {
  const id = lang + ':' + key;
  if (!dictShards.has(id)) {
    dictShards.set(id, fetch(DICT_DIRS[lang] + key + '.json')
      .then(r => (r.ok ? r.json() : null))
      .catch(() => { dictShards.delete(id); return null; }));   // нет сети — спросим в другой раз
  }
  return dictShards.get(id);
}

/* Формы, которых нет в словаре отдельной статьёй: offices → office, gnawing → gnaw,
   dreadfully → dreadful. И британское написание: у Викисловаря русские переводы стоят при
   американском (colour → color, grey → gray, realise → realize, centre → center). */
function britishToUs(w) {
  const out = [];
  const add = v => { if (v !== w) out.push(v); };
  add(w.replace(/our/, 'or'));
  add(w.replace(/is(e|es|ed|ing|ation|ations)$/, 'iz$1'));
  add(w.replace(/ys(e|es|ed|ing)$/, 'yz$1'));
  add(w.replace(/tre(s?)$/, 'ter$1'));
  add(w.replace(/ll(ed|ing|er|ers)$/, 'l$1'));
  add(w.replace(/^grey/, 'gray'));
  add(w.replace(/ogue(s?)$/, 'og$1'));
  return out;
}
function suffixLemmas(w) {
  const out = [];
  const cut = (n, add = '') => out.push(w.slice(0, -n) + add);
  if (w.endsWith("'s")) cut(2);
  if (w.endsWith('ies')) cut(3, 'y');
  if (w.endsWith('es')) cut(2);
  if (w.endsWith('s') && !w.endsWith('ss')) cut(1);
  if (w.endsWith('ied')) cut(3, 'y');
  if (w.endsWith('ed')) { cut(2); cut(1); if (/(.)\1ed$/.test(w)) cut(3); }
  if (w.endsWith('ing')) { cut(3); cut(3, 'e'); if (/(.)\1ing$/.test(w)) cut(4); }
  if (w.endsWith('er')) { cut(2); cut(1); }
  if (w.endsWith('est')) { cut(3); cut(2); }
  if (w.endsWith('ily')) cut(3, 'y');
  if (w.endsWith('ly')) cut(2);
  return out;
}
function guessLemmas(w) {
  const us = britishToUs(w);
  const all = [...us, ...suffixLemmas(w), ...us.flatMap(suffixLemmas)];
  return [...new Set(all)].filter(x => x.length > 1 && x !== w);
}

/* Сокращения: в Викисловаре у них нет русских переводов, а читателю нужно одно — как
   они раскрываются. «Cade's» сюда не попадает: притяжательное 's снимает guessLemmas. */
const CONTRACTIONS = {
  "won't": 'will not', "can't": 'cannot', "shan't": 'shall not', "ain't": 'am not / is not / are not',
  "let's": 'let us — давай(те)', "i'm": 'I am', "y'all": 'you all',
};
const S_IS = new Set(['it', 'he', 'she', 'that', 'what', 'there', 'here', 'who', 'where', 'how', 'when', 'why', 'everyone', 'nobody', 'somebody', 'someone', 'everything', 'nothing', 'something']);
function contraction(w) {
  if (CONTRACTIONS[w]) return `${w} = ${CONTRACTIONS[w]}`;
  let m;
  if ((m = w.match(/^(.+)n't$/))) return `${w} = ${m[1]} not («не»)`;
  if ((m = w.match(/^(.+)'ll$/))) return `${w} = ${m[1]} will (будущее время)`;
  if ((m = w.match(/^(.+)'re$/))) return `${w} = ${m[1]} are`;
  if ((m = w.match(/^(.+)'ve$/))) return `${w} = ${m[1]} have`;
  if ((m = w.match(/^(.+)'d$/))) return `${w} = ${m[1]} would / ${m[1]} had`;
  if ((m = w.match(/^(.+)'s$/)) && S_IS.has(m[1])) return `${w} = ${m[1]} is / ${m[1]} has`;
  return '';
}

async function dictLookup(lang, word) {
  if (!DICT_DIRS[lang]) return null;
  const w = String(word || '').toLowerCase().replace(/’/g, "'").replace(/^[^a-z]+|[^a-z]+$/g, '');
  if (!w) return null;
  if (lang === 'en') {
    const note = contraction(w);
    if (note) return { note, s: [] };
  }
  const get = async h => {
    const s = await dictShard(lang, dictShardKey(h));
    return (s && s.w && s.w[h]) || null;
  };
  // транскрипция — только своя у самого слова; у угаданной формы (offices) её нет,
  // зато есть у леммы, и она показывается при ней: «offices → office [ˈɒfɪs]»
  for (const head of [w, ...guessLemmas(w)]) {
    const e = await get(head);
    if (!e) continue;
    const from = head !== w ? w : '';
    const t = from ? '' : (e.t || '');
    // форма слова: took → take (сборка сводит цепочки, так что лемма — статья со значениями)
    if (e.l && e.l !== head) {
      const le = await get(e.l);
      if (!e.s && le && le.s) return { head: e.l, from: w, s: le.s, t, lt: le.t || '' };
      // своё значение и ещё форма: left — «левый» и прошедшее от leave «уйти»
      if (e.s) return { head, from, s: e.s, lemma: e.l, ls: le && le.s, t, lt: from ? (e.t || '') : '' };
      continue;
    }
    if (e.s) return { head, from, s: e.s, t, lt: from ? (e.t || '') : '' };
  }
  return null;
}

function dictFirst(d) {
  const g = d && d.s && d.s.find(x => x.r && x.r.length);
  return g ? g.r[0] : '';
}

function renderDict(d) {
  const box = $('#gl-pop-dict');
  if (!box) return;
  box.textContent = '';
  if (!d || ((!d.s || !d.s.length) && !d.note)) { box.hidden = true; return; }
  if (d.note) {
    const n = document.createElement('div');
    n.className = 'gl-dict-line';
    n.textContent = d.note;
    box.appendChild(n);
  }
  if (d.from) {
    const h = document.createElement('div');
    h.className = 'gl-dict-head';
    h.textContent = `${d.from} → ${d.head}` + (d.lt ? ` [${d.lt}]` : '');
    h.setAttribute('lang', 'en');
    box.appendChild(h);
  }
  // значения по частям речи: «прил. неопрятный, неаккуратный; захламлённый»
  const byPos = new Map();
  for (const g of d.s) {
    if (!g.r || !g.r.length) continue;
    if (!byPos.has(g.p || '')) byPos.set(g.p || '', []);
    byPos.get(g.p || '').push(g.r.join(', '));
  }
  let lines = 0;
  for (const [p, sets] of byPos) {
    if (lines++ >= 4) break;
    const line = document.createElement('div');
    line.className = 'gl-dict-line';
    if (p) {
      const i = document.createElement('i');
      i.textContent = p + ' ';
      line.appendChild(i);
    }
    line.appendChild(document.createTextNode(sets.slice(0, 4).join('; ')));
    box.appendChild(line);
  }
  if (d.lemma && d.ls && d.ls.length) {
    const line = document.createElement('div');
    line.className = 'gl-dict-line';
    const i = document.createElement('i');
    i.textContent = `форма слова ${d.lemma}: `;
    line.appendChild(i);
    line.appendChild(document.createTextNode(d.ls.slice(0, 2).map(g => g.r.join(', ')).join('; ')));
    box.appendChild(line);
  }
  const s = document.createElement('small');
  s.textContent = d.s && d.s.length ? 'словарь · Викисловарь' : 'сокращение';
  box.appendChild(s);
  box.hidden = false;
}

function closeGlossPop() {
  const pop = $('#gl-pop');
  if (pop) pop.hidden = true;
  wordCard.open = false;
  glPop = null;
}

/* Озвучка. Голос — по языку текста; нет голоса для языка — браузер возьмёт какой
   есть, поэтому один раз честно говорим об этом. */
const TTS_LANG = { en: 'en-US', ru: 'ru-RU', ar: 'ar-SA', fr: 'fr-FR', de: 'de-DE', tr: 'tr-TR', fa: 'fa-IR' };
let ttsWarned = {};

function ttsStop() {
  if ('speechSynthesis' in window) speechSynthesis.cancel();
}

function speakText(text, lang) {
  if (!('speechSynthesis' in window)) { toast('Озвучка в этом браузере не поддерживается'); return; }
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = TTS_LANG[lang] || lang;
  u.rate = settings.ttsSlow ? 0.65 : 0.95;
  const voices = speechSynthesis.getVoices();
  const voice = voices.find(v => v.lang === u.lang)
    || voices.find(v => v.lang && v.lang.toLowerCase().startsWith(lang));
  if (voice) u.voice = voice;
  else if (voices.length && !ttsWarned[lang]) {
    ttsWarned[lang] = true;
    toast(`На этом устройстве нет голоса: ${langName(lang).toLowerCase()}`);
  }
  speechSynthesis.speak(u);
}

bindClick('#gl-pop-say', () => wordCard.open && speakText(wordCard.word, wordCard.lang));
bindClick('#gl-pop-sent', () => wordCard.open && speakText(wordCard.sentence, wordCard.lang));
bindClick('#gl-pop-para', () => wordCard.open && speakText(wordCard.member.textContent.trim(), wordCard.lang));
bindClick('#gl-pop-peek', () => {
  const pairEl = wordCard.open && wordCard.member.closest('.pair');
  if (!pairEl) return;
  pairEl.classList.toggle('peek');
  closeGlossPop();
});
bindClick('#gl-pop-slow', () => {
  settings.ttsSlow = !settings.ttsSlow;
  saveSettings();
  $('#gl-pop-slow').setAttribute('aria-pressed', String(settings.ttsSlow));
});
bindClick('#gl-pop-save', () => {
  const c = wordCard;
  const pairEl = c.member && c.member.closest('.pair');
  if (!c.open || !pairEl || !book) return;
  markList().push({
    id: newMarkId(),
    chapter: chapterOf(pairEl),
    sector: pairEl.dataset.id,
    lang: c.lang,
    start: c.start,
    end: c.end,
    color: 'blue',
    note: c.translation,
    tags: ['мои слова'],
    text: c.word,
    ctx: c.sentence,   // предложение, откуда слово: для будущего повторения
    ctxTr: c.sentTr || '',   // и его перевод, если был
    page: pairEl.dataset.page ? Number(pairEl.dataset.page) : currentPage(),
    ts: Date.now(),
    edited: 0,
  });
  saveSettings();
  repaintMarks();
  buildMarkPanel();
  const btn = $('#gl-pop-save');
  btn.disabled = true;
  btn.textContent = 'Сохранено';
  toast('Слово сохранено — оно в ✂ › «Слова»');
});
/* Закрытие (хозяин 06.12.2026: «кнопка закрыть часто внизу, далеко пальцем тянуться»):
   касание мимо карточки или по её тексту и пустому месту. Кнопки внутри работают как кнопки,
   выделенный в карточке текст (скопировать перевод) её не закрывает. Касание, которое
   карточку открыло (или открыло новую на другом слове), до сюда доходит тем же событием —
   его пропускаем по времени открытия. */
bindClick('#gl-pop-close', closeGlossPop);   // старая разметка из кеша
document.addEventListener('click', e => {
  if (!glPop) return;
  if (Date.now() - (wordCard.openedAt || 0) < 400) return;
  const inPop = e.target.closest('#gl-pop');
  if (inPop) {
    if (e.target.closest('button, a, input, select, textarea')) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && inPop.contains(sel.anchorNode)) return;
  }
  closeGlossPop();
});

// карточка выросла (словарь, перевод предложения) и ушла за низ экрана — поднять
function fitCard() {
  const pop = $('#gl-pop');
  if (!pop || pop.hidden) return;
  const r = pop.getBoundingClientRect();
  const bottomGap = window.matchMedia && window.matchMedia('(pointer: coarse)').matches ? 64 : 8;
  const over = r.bottom - (window.innerHeight - bottomGap);
  if (over > 0) pop.style.top = (parseFloat(pop.style.top) - Math.min(over, Math.max(0, r.top - 8))) + 'px';
}

/* Предложение в карточке (хозяин 06.12.2026: «Предложение — лишнее нажатие… при нажатии
   на любое слово всегда приводится полностью предложение, где слово выделено жирным»).
   Сверху — само предложение со словом, под ним — перевод:
   1. из книги, если у неё есть пары предложений (bookSentence — режим «по предложениям»);
   2. кому открыт ИИ — тем же запросом, что слово (/slovo отдаёт и «s» с **словом**);
   3. свой ключ OpenRouter — им; иначе MyMemory (на предложениях он хорош). Слово в
      машинном переводе выделяем догадкой по словарю (boldGuess) — где нашлось. */
function renderSentenceSrc() {
  const box = $('#gl-pop-fraza'), src = $('#gl-sent-text'), tr = $('#gl-sent-tr');
  if (!box || !src || !tr) return;
  const c = wordCard;
  src.textContent = '';
  src.setAttribute('lang', c.lang);
  const rel = c.start - (c.sentStart || 0);
  if (rel >= 0 && rel + c.word.length <= c.sentence.length && c.sentence.substr(rel, c.word.length) === c.word) {
    src.appendChild(document.createTextNode(c.sentence.slice(0, rel)));
    const b = document.createElement('b');
    b.textContent = c.word;
    src.appendChild(b);
    src.appendChild(document.createTextNode(c.sentence.slice(rel + c.word.length)));
  } else {
    src.textContent = c.sentence;
  }
  tr.textContent = '';
  tr.className = '';
  box.hidden = c.sentence.trim() === c.word.trim();   // «предложение» из одного слова (заголовок) не повторяем
}

// текст со **звёздочками** → узлы с <b>
function setSentTr(text, note, cls) {
  const tr = $('#gl-sent-tr');
  if (!tr) return;
  tr.textContent = '';
  tr.className = cls || '';
  const parts = String(text || '').split(/\*\*(.+?)\*\*/);
  parts.forEach((p, i) => {
    if (!p) return;
    if (i % 2) { const b = document.createElement('b'); b.textContent = p; tr.appendChild(b); }
    else tr.appendChild(document.createTextNode(p));
  });
  if (note) {
    const sm = document.createElement('small');
    sm.textContent = note;
    tr.appendChild(sm);
  }
  wordCard.sentTr = String(text || '').replace(/\*\*/g, '');
  fitCard();
}

// где в машинном переводе предложения наше слово: ищем русские слова из словаря по основе
function boldGuess(tr, d, wordTr) {
  const cands = [];
  if (wordTr) cands.push(...String(wordTr).split(/[,;]/));
  if (d && d.s) for (const g of d.s) cands.push(...(g.r || []));
  const esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const cand of cands) {
    for (const w of cand.trim().split(/\s+/)) {
      if (w.length < 4) continue;
      const stem = w.toLowerCase().slice(0, Math.max(4, w.length - 2));
      const m = tr.match(new RegExp('(^|[^\\p{L}])(' + esc(stem) + '\\p{L}*)', 'iu'));
      if (m) {
        const at = m.index + m[1].length;
        return tr.slice(0, at) + '**' + m[2] + '**' + tr.slice(at + m[2].length);
      }
    }
  }
  return tr;
}

// перевод предложения из самой книги — появится вместе с парами предложений (режим «по предложениям»)
function bookSentence(c) {
  return typeof bookSentencePair === 'function' ? bookSentencePair(c) : null;
}

async function fillSentence() {
  const box = $('#gl-pop-fraza');
  if (!box || box.hidden) return;
  const c = { ...wordCard };
  const stale = () => wordCard.member !== c.member || wordCard.start !== c.start || !wordCard.open;
  const fromBook = bookSentence(c);
  if (fromBook) {
    setSentTr(fromBook, 'перевод из книги');
    // слово в переводе книги — по переводу слова (подпись, ИИ) и словарю, когда приедут
    const d = await c.dictP;
    if (stale()) return;
    let wt = wordCard.translation;
    if (!wt) {
      const st = await aiWordStatus();
      if (stale()) return;
      if (st.ai && wordCard.aiP) {
        try { const r = await wordCard.aiP; if (stale()) return; wt = r.t; } catch { /* без выделения */ }
      }
    }
    setSentTr(boldGuess(fromBook, d, wt), 'перевод из книги');
    return;
  }
  if (c.lang === 'ru') return;
  setSentTr('Перевожу предложение…', '', 'gl-sent-wait');
  const st = await aiWordStatus();
  if (stale()) return;
  if (st.ai) {
    try {
      const r = await aiWordOnce();
      if (stale()) return;
      if (r && r.s) { setSentTr(r.s, 'ИИ · перевод предложения'); return; }
      const f = await wordApi('/fraza', { text: c.sentence, lang: c.lang }, 20000);
      if (stale()) return;
      setSentTr(f.t, 'ИИ · перевод предложения');
      return;
    } catch (err) {
      if (stale()) return;
      if (err.status === 403 && aiWord.st) aiWord.st = { ...aiWord.st, ai: false };
    }
  }
  const sel = settings.mtProvider;
  const tries = [];
  if (sel !== 'mymemory' && MT_PROVIDERS[sel] && MT_PROVIDERS[sel].available()) {
    tries.push(() => mtTranslate(c.sentence, c.lang, 'ru', sel, { model: settings.mtModel }));
  }
  tries.push(() => mtTranslate(c.sentence, c.lang, 'ru', 'mymemory'),
    () => pause(1200).then(() => mtTranslate(c.sentence, c.lang, 'ru', 'mymemory')));
  let last = null;
  for (const t of tries) {
    try {
      const r = await t();
      if (stale()) return;
      const d = await c.dictP;
      if (stale()) return;
      setSentTr(boldGuess(r.text, d, wordCard.translation), `машинный перевод · ${r.provider.label}`);
      return;
    } catch (err) {
      last = err;
      if (stale()) return;
    }
  }
  setSentTr(isNetErr(last) ? 'Перевод предложения не пришёл: нет связи с сервисом.'
    : 'Не удалось перевести предложение.', '', 'gl-pop-err');
}
bindClick('#gl-pop-x', closeGlossPop);

/* ===== ПО ПРЕДЛОЖЕНИЯМ (06.12.2026) =====================================
 * Хозяин: «кому-то удобнее читать по предложениям… параллельный перевод по предложениям».
 * Пары предложений кладёт в книгу tools/align-sentences.py: `align/<глава>.json`, на каждый
 * абзац — начала пар с обеих сторон (первые буквы, без пробелов и знаков). Книга объявляет их
 * полем book.json "align": ["en", "ru"].
 * Показ: абзац режется по этим началам на <span class="snt"> — текст члена пары не меняется,
 * поэтому пометки, подписи под словами, карточка слова и поиск работают как раньше. Член пары
 * и его <p> становятся display: contents, и строки ложатся в сетку пары: на компьютере две
 * колонки строка в строку, на телефоне предложение, под ним перевод. Не нашлось начало, у
 * абзаца несколько <p> — абзац остаётся целым. Перевод предложения в карточке слова берётся
 * из той же пары и в режиме «по абзацам» (bookSentencePair).
 */
const alignData = new Map();   // `${bookId}/${файл главы}` → {s: {sid: [[начало_o, начало_t], …]}}
const alignKey = file => `${bookId}/${file}`;

function alignLangs() {
  if (!book || !Array.isArray(book.align) || book.align.length !== 2) return null;
  return book.align.every(l => book.languages.includes(l)) ? book.align : null;
}
const sentOn = () => settings.parallelBy === 'sent' && !!alignLangs();

function updateSentSetting() {
  const w = $('#set-sent-wrap');
  if (w) w.hidden = !alignLangs();
}

async function ensureAlignChapter() {
  updateSentSetting();
  if (!alignLangs()) return;
  const files = inStream().map(chapterFileOf).filter(Boolean);
  let fresh = false;
  await Promise.all(files.map(async file => {
    const k = alignKey(file);
    if (alignData.has(k)) return;
    alignData.set(k, null);
    try {
      alignData.set(k, JSON.parse(await fetchBookText(`${base}align/${file.replace(/\.md$/, '')}.json`)));
      fresh = true;
    } catch { alignData.delete(k); }   // нет файла или сети — абзацы останутся целыми
  }));
  if (fresh && sentOn()) applySentences();
}

function alignBeads(pairEl) {
  const data = alignData.get(alignKey(chapterFileOf(Number(pairEl.dataset.chapter))));
  const beads = data && data.s && data.s[pairEl.dataset.id];
  return beads && beads.length ? beads : null;
}

// единственный абзац члена пары (несколько — не режем)
function soleP(member) {
  const ps = member ? [...member.children].filter(el => el.tagName === 'P') : [];
  return ps.length === 1 ? ps[0] : null;
}

// текст абзаца плоской строкой и как найти по номеру буквы её узел
function flatText(p) {
  const nodes = [];
  let text = '';
  const tw = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = tw.nextNode())) { nodes.push([n, text.length]); text += n.data; }
  const nodeAt = i => {
    for (let k = nodes.length - 1; k >= 0; k--) if (nodes[k][1] <= i) return [nodes[k][0], i - nodes[k][1]];
    return null;
  };
  return { text, nodeAt };
}

/* Где в тексте абзаца начинается каждая пара. Ищем начало по буквам и цифрам, затем
   отступаем назад через кавычку или тире перед первой буквой: «"Sit down» режется перед
   кавычкой, а не после неё. → [плоский номер], null — если хоть одно начало не нашлось. */
function findCuts(text, anchors) {
  let norm = '';
  const map = [];
  for (let i = 0; i < text.length; i++) {
    if (!/[\p{L}\p{N}]/u.test(text[i])) continue;
    for (const c of text[i].toLowerCase()) { norm += c; map.push(i); }
  }
  const cuts = [];
  let from = 0;
  for (let k = 0; k < anchors.length; k++) {
    const a = anchors[k];
    const pos = a ? norm.indexOf(a, from) : -1;
    if (pos < 0) return null;
    let c = map[pos];
    while (c > 0 && !/\s/.test(text[c - 1]) && !/[\p{L}\p{N}]/u.test(text[c - 1])) c--;
    cuts.push(k === 0 ? 0 : c);
    from = pos + 1;
  }
  return cuts;
}

function wrapSentences(pairEl) {
  const langs = alignLangs(), beads = langs && alignBeads(pairEl);
  if (!beads || beads.length < 2) return false;   // одна пара на абзац — резать нечего
  const sides = langs.map((l, i) => {
    const member = pairEl.querySelector(`.member.lang-${l}`);
    const p = soleP(member);
    if (!p) return null;
    const ft = flatText(p);
    const cuts = findCuts(ft.text, beads.map(b => b[i]));
    return cuts && { member, p, ft, cuts };
  });
  if (!sides[0] || !sides[1]) return false;
  const n = beads.length;
  sides.forEach((sd, i) => {
    // с конца к началу: так уже найденные места в тексте остаются верными
    const pts = sd.cuts.map(c => sd.ft.nodeAt(c));
    let next = null;
    for (let k = n - 1; k >= 0; k--) {
      const r = document.createRange();
      if (k === 0 || !pts[k]) r.setStart(sd.p, 0); else r.setStart(pts[k][0], pts[k][1]);
      if (next) r.setEndBefore(next); else r.setEnd(sd.p, sd.p.childNodes.length);
      const span = document.createElement('span');
      span.className = 'snt ' + (i ? 'snt-t' : 'snt-o');
      span.dataset.k = String(k);
      span.style.setProperty('--rd', String(k + 1));
      span.style.setProperty('--rs', String(2 * k + 1 + i));
      span.appendChild(r.extractContents());
      r.insertNode(span);
      next = span;
    }
  });
  // плашки и картинки — после всех строк, во всю ширину, по порядку
  let extra = 0;
  for (const sd of sides) {
    for (const el of sd.member.children) {
      if (el === sd.p) continue;
      el.classList.add('snt-x');
      el.style.setProperty('--rd', String(n + 1 + extra));
      el.style.setProperty('--rs', String(2 * n + 1 + extra));
      extra++;
    }
  }
  pairEl.classList.add('snt');
  return true;
}

function unwrapSentences(pairEl) {
  pairEl.querySelectorAll('span.snt').forEach(s => s.replaceWith(...s.childNodes));
  pairEl.querySelectorAll('.snt-x').forEach(el => {
    el.classList.remove('snt-x');
    el.style.removeProperty('--rd');
    el.style.removeProperty('--rs');
  });
  pairEl.querySelectorAll('.member > p').forEach(p => p.normalize());
  pairEl.classList.remove('snt');
}

// только обернуть или снять — без пометок и подписей (для renderChapter, где они идут следом)
function layoutSentences() {
  stream.querySelectorAll('.pair.snt').forEach(unwrapSentences);
  if (!sentOn()) return;
  stream.querySelectorAll('.pair').forEach(p => { if (!p.classList.contains('is-footnote')) wrapSentences(p); });
}

// смена режима или приезд пар: пометки и подписи снять, перестроить, положить обратно
function applySentences() {
  if (!stream || !book) return;
  if (!sentOn() && !stream.querySelector('.pair.snt')) return;
  stream.querySelectorAll('.member').forEach(m => glClear(m));
  stream.querySelectorAll('mark.hl').forEach(unwrap);
  layoutSentences();
  applyMarks();
  applyGloss();
}

/* Перевод предложения из самой книги — для карточки слова, в любом режиме. Абзац из одного
   предложения с обеих сторон — перевод весь абзац; иначе — пара по началам. */
function bookSentencePair(c) {
  const langs = alignLangs();
  if (!langs || c.lang !== langs[0] || !c.member) return null;
  const pairEl = c.member.closest('.pair');
  const other = pairEl && pairEl.querySelector(`.member.lang-${langs[1]}`);
  const p = soleP(c.member), q = soleP(other);
  if (!p || !q) return null;
  const pt = flatText(p), qt = flatText(q);
  // где абзац начинается в тексте члена пары (перед ним может быть номер, заголовок)
  const r = document.createRange();
  r.setStart(c.member, 0);
  r.setEndBefore(p);
  const base0 = r.toString().length;
  const pos = c.start - base0;
  const beads = alignBeads(pairEl);
  if (!beads) {
    // одно предложение с обеих сторон — переводом служит весь абзац
    const one = (t, l) => sentenceSpan(t, 0, l).text.length >= t.trim().length - 1;
    return one(pt.text, langs[0]) && one(qt.text, langs[1]) ? qt.text.trim() : null;
  }
  const co = findCuts(pt.text, beads.map(b => b[0]));
  const ct = findCuts(qt.text, beads.map(b => b[1]));
  if (!co || !ct) return null;
  let k = 0;
  while (k + 1 < co.length && co[k + 1] <= pos) k++;
  return qt.text.slice(ct[k], k + 1 < ct.length ? ct[k + 1] : qt.text.length).trim() || null;
}

/* ===== ГЛОССАРИЙ (SPEC 3.4f) ==============================================
 * Ссылка мастера [`термин`](glossary.md#якорь) рисуется парсером кнопкой .gterm.
 * Словарь — glossary.json книги (поле book.glossary): { entries: { якорь: { term, md } } }.
 * Нет словаря — кнопка остаётся обычным словом (CSS по body.has-glossary).
 * В статье бывают ссылки на другие термины: переход внутри плашки, «← назад» по цепочке.
 */
let termDict = null;
let termTrail = [];
async function loadGlossary() {
  termDict = null;
  document.body.classList.remove('has-glossary');
  if (!book || !book.glossary) return;
  const forBook = bookId;
  try {
    const j = JSON.parse(await fetchBookText(base + book.glossary));
    if (bookId !== forBook) return;   // пока грузили, открыли другую книгу
    termDict = j.entries || {};
    document.body.classList.add('has-glossary');
  } catch (err) {
    console.warn(`Глоссарий книги «${forBook}» не загрузился: ${err.message}`);
  }
}
function termHtml(md) {
  // статья — абзацы через пустую строку, внутри — тот же markdown, что в секторе
  return String(md || '').split(/\n\s*\n/).map(p => p.trim()).filter(Boolean)
    .map(p => renderBlocks(p.split('\n'), base).join('')).join('');
}
function showTerm(anchor) {
  const e = termDict && termDict[anchor];
  $('#term-pop-title').textContent = e ? e.term : anchor;
  $('#term-pop-body').innerHTML = e ? termHtml(e.md) : '<p class="term-missing">Статьи нет в глоссарии книги.</p>';
  $('#term-pop-back').hidden = termTrail.length < 2;
}
function openTermPop(anchor, btn) {
  const pop = $('#term-pop');
  if (btn) termTrail = [];
  termTrail.push(anchor);
  showTerm(anchor);
  pop.hidden = false;
  if (!btn) return;   // переход внутри плашки — место прежнее
  placeTermPop(pop, btn.getBoundingClientRect());
}
/* Плашка привязана к экрану (position: fixed): статья бывает длинной, и если её
   ставить в координатах страницы, она уезжает за верхнюю панель. Под словом, если
   влезает, иначе над ним; не влезает нигде — высота урезается до большего из мест. */
function placeTermPop(pop, r) {
  const top0 = ($('#topbar') ? $('#topbar').getBoundingClientRect().bottom : 0) + 8;
  const bb = $('#bottombar');
  const bottom0 = window.innerHeight - (bb && !bb.hidden ? bb.getBoundingClientRect().height : 0) - 8;
  const below = bottom0 - (r.bottom + 8), above = (r.top - 8) - top0;
  pop.style.maxHeight = Math.max(160, below, above) + 'px';
  const w = pop.offsetWidth, h = pop.offsetHeight;
  const top = h <= below ? r.bottom + 8 : h <= above ? r.top - 8 - h : (below >= above ? r.bottom + 8 : top0);
  pop.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
  pop.style.top = Math.max(top0, top) + 'px';
}
function closeTermPop() {
  $('#term-pop').hidden = true;
  termTrail = [];
}
$('#term-pop').addEventListener('click', e => {
  const t = e.target.closest('button.gterm');
  if (t) { e.stopPropagation(); openTermPop(t.dataset.g, null); }
});
bindClick('#term-pop-close', closeTermPop);
bindClick('#term-pop-back', () => { termTrail.pop(); showTerm(termTrail[termTrail.length - 1]); });
document.addEventListener('click', e => {
  if (!$('#term-pop').hidden && !e.target.closest('#term-pop') && !e.target.closest('button.gterm')) closeTermPop();
});

/* ===== ШАРХ У АБЗАЦА (SPEC 3.4g) ==========================================
 * book.sharh — id одноязычной книги шарха. Значок 💡 у абзаца открывает её главу
 * в боковой панели: место в тексте остаётся, «Открыть в книге шарха» ведёт к ней целиком.
 * Глава ищется по названию (подпись ссылки в мастере ↔ title или key главы, sharhKey).
 */
const sharhBooks = new Map();   // id → { entry, base, manifest }
const sharhChapters = new Map(); // id/file → pairs
async function sharhBook(id) {
  if (sharhBooks.has(id)) return sharhBooks.get(id);
  // книга шарха может не стоять на полке — тогда ищем её по обычному пути books/<id>/
  const entry = library.find(b => b.id === id) || { id, base: 'books/' + id + '/' };
  const b = entry.base.endsWith('/') ? entry.base : entry.base + '/';
  const manifest = JSON.parse(await fetchBookText(b + 'book.json', entry.private === true));
  const v = { entry, base: b, manifest };
  sharhBooks.set(id, v);
  return v;
}
function sharhChapterOf(manifest, title) {
  const k = sharhKey(title);
  return manifest.chapters.findIndex(ch => ch.file &&
    (sharhKey(pickTitle(ch.title)) === k || (ch.key && sharhKey(ch.key) === k)));
}
async function sharhPairs(sb, ci) {
  const ch = sb.manifest.chapters[ci];
  const key = sb.entry.id + '/' + ch.file;
  if (!sharhChapters.has(key)) {
    const texts = {};
    await Promise.all(sb.manifest.languages.map(async lang => {
      try { texts[lang] = await fetchBookText(`${sb.base}${lang}/${ch.file}`, sb.entry.private === true); }
      catch { texts[lang] = ''; }
    }));
    sharhChapters.set(key, buildChapter(texts, sb.manifest.languages, { base: sb.base }).pairs);
  }
  return sharhChapters.get(key);
}
let sharhIsOtvet = false;   // открытая статья — ответ составителя («Ответ:»), а не шарх
let sharhOrigin = null;   // абзац, от которого открыт шарх: туда вернёт «назад» из книги шарха
function openSharhFor(btn) {
  const pairEl = btn.closest('.pair');
  const pair = pairEl && pairsOf(chapterOf(pairEl)).find(p => p.type === 'text' && p.id === pairEl.dataset.id);
  if (!pair || !pair.sharh || !pair.sharh.length) return;
  sharhOrigin = { book: bookId, chapter: chapterOf(pairEl), sector: pair.id };
  const tabs = $('#sharh-tabs');
  tabs.innerHTML = '';
  tabs.hidden = pair.sharh.length < 2;
  pair.sharh.forEach((t, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = t;
    b.addEventListener('click', () => showSharh(t, b));
    tabs.appendChild(b);
    if (i === 0) setTimeout(() => showSharh(t, b));
  });
  const ответы = !!pair.otvet;
  sharhIsOtvet = ответы;
  $('#sharh-panel').classList.toggle('is-otvet', !!ответы);
  $('#sharh-open').textContent = ответы ? 'Открыть в книге ответов →' : 'Открыть в книге шарха →';
  openOverlay($('#sharh-panel'));
}
async function showSharh(title, tab) {
  document.querySelectorAll('#sharh-tabs button').forEach(b => b.classList.toggle('on', b === tab));
  const body = $('#sharh-body');
  const open = $('#sharh-open');
  $('#sharh-title').textContent = title;
  body.innerHTML = '<p class="sharh-wait">Загрузка…</p>';
  open.hidden = true;
  const forBook = book && book.sharh;
  try {
    const sb = await sharhBook(forBook);
    const ci = sharhChapterOf(sb.manifest, title);
    if (ci < 0) { body.innerHTML = '<p class="sharh-wait">Статья «' + escapeHtml(title) + '» в книге ' + (sharhIsOtvet ? 'ответов' : 'шарха') + ' не найдена.</p>'; return; }
    $('#sharh-title').textContent = pickTitle(sb.manifest.chapters[ci].title) || title;
    const ps = await sharhPairs(sb, ci);
    const lang = sb.manifest.languages[0];
    let html = '', fnDone = false;
    for (const p of ps) {
      if (p.type === 'footnote' && !fnDone) { html += '<h3 class="fn-divider">Сноски</h3>'; fnDone = true; }
      if (p[lang] == null) continue;
      html += p.type === 'footnote'
        ? '<div class="sharh-fn" data-fn="' + p.id.slice(2) + '"><b>[' + p.id.slice(2) + ']</b> ' + p[lang] + '</div>'
        : '<div class="sharh-par">' + p[lang] + '</div>';
    }
    body.innerHTML = html;
    // статья шарха — русская, но с арабскими цитатами: такой абзац читается справа налево
    body.querySelectorAll('p, blockquote').forEach(el => {
      const letters = [...el.textContent].filter(ch => /\p{L}/u.test(ch));
      if (letters.length && letters.filter(ch => /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/.test(ch)).length / letters.length > 0.7) el.dir = 'rtl';
    });
    body.scrollTop = 0;
    $('#sharh-panel .sheet').scrollTop = 0;
    open.hidden = false;
    open.onclick = () => {
      $('#sharh-panel').hidden = true;
      // маркер панели в истории заменяем адресом книги шарха: «назад» из неё вернёт к
      // тексту. Через consumeOverlayMark нельзя — его отложенный history.back() съел бы
      // только что положенный адрес шарха
      const url = '?book=' + encodeURIComponent(sb.entry.id);
      // место в тексте — ровно абзац со значком (позиция по прокрутке могла не успеть записаться)
      if (sharhOrigin && sharhOrigin.book === bookId) {
        setLast(bookId, { chapter: sharhOrigin.chapter, sector: sharhOrigin.sector, ts: Date.now() });
        saveSettings();
      }
      if (overlayMark && !anyPopupOpen()) { overlayMark = false; history.replaceState({}, '', url); }
      else navPush(url);
      openBook(sb.entry, { chapter: ci });
    };
  } catch (err) {
    body.innerHTML = '<p class="sharh-wait">Книга шарха не открылась: ' + escapeHtml(err.message) + '</p>';
  }
}
// внутри панели: сноска — прыжок к её тексту внизу статьи, термин — плашка глоссария
$('#sharh-body').addEventListener('click', e => {
  const ref = e.target.closest('.fnref');
  if (ref) {
    const fn = $('#sharh-body').querySelector('.sharh-fn[data-fn="' + ref.dataset.fn + '"]');
    if (fn) { fn.scrollIntoView({ behavior: 'smooth', block: 'center' }); flash(fn); }
    return;
  }
  const term = e.target.closest('button.gterm');
  if (term && termDict) openTermPop(term.dataset.g, term);
});
bindClick('#sharh-close', () => { $('#sharh-panel').hidden = true; consumeOverlayMark(); });

/* ── настройки подстрочника ──────────────────────────────────────────────── */

// блок «Учебные пояснения» в настройках — только у книг, где они есть
function setupStudySettings() {
  const wrap = $('#set-study');
  if (!wrap) return;
  wrap.innerHTML = '';
  const types = studyTypes();
  if (!types.length) return;

  const group = document.createElement('div');
  group.className = 'font-group';
  const head = document.createElement('div');
  head.className = 'font-lang';
  head.textContent = 'Учебные пояснения';
  group.appendChild(head);

  const row = (text, checked, onChange, sub) => {
    const label = document.createElement('label');
    label.className = 'row' + (sub ? ' study-sub' : '');
    label.append(text);
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = checked;
    cb.addEventListener('change', () => onChange(cb.checked));
    label.appendChild(cb);
    return label;
  };
  group.appendChild(row('Показывать пояснения', !!settings.study.on, v => setStudyMode(v, { quiet: true })));
  if (settings.study.on) {
    for (const t of types) {
      group.appendChild(row(String(book.study[t] || t), !settings.study.off.includes(t), v => {
        const off = new Set(settings.study.off);
        if (v) off.delete(t); else off.add(t);
        settings.study.off = [...off];
        saveSettings();
        applyStudy();
      }, true));
    }
  }

  const info = document.createElement('p');
  info.className = 'set-hint';
  info.textContent = 'Свёрнутые плашки под абзацами. Выбор общий для всех учебных книг; '
    + 'быстро скрыть и вернуть все — кнопка с лампочкой вверху.';
  group.appendChild(info);
  wrap.appendChild(group);
}

function setupGlossSettings() {
  const wrap = $('#set-gloss');
  if (!wrap) return;
  wrap.innerHTML = '';

  const group = document.createElement('div');
  group.className = 'font-group';
  const head = document.createElement('div');
  head.className = 'font-lang';
  head.textContent = 'Подстрочник';
  group.appendChild(head);

  const langs = glossLangs();
  if (!book || !langs.length) {
    const hint = document.createElement('p');
    hint.className = 'set-hint';
    hint.textContent = book
      ? 'У этой книги нет слоя подстрочника: подписи поставляются вместе с книгой.'
      : 'Откройте книгу — подстрочник зависит от её содержимого.';
    group.appendChild(hint);
    wrap.appendChild(group);
    return;
  }

  const on = document.createElement('label');
  on.className = 'row';
  on.append('Показывать перевод под словом');
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = !!settings.gloss.on;
  cb.addEventListener('change', () => setGlossMode(cb.checked));
  on.appendChild(cb);
  group.appendChild(on);

  const func = document.createElement('label');
  func.className = 'row';
  func.append('Подписывать служебные слова');
  const fcb = document.createElement('input');
  fcb.type = 'checkbox';
  fcb.checked = !!settings.gloss.func;
  fcb.addEventListener('change', () => {
    settings.gloss.func = fcb.checked;
    saveSettings();
    applyGloss();
  });
  func.appendChild(fcb);
  group.appendChild(func);

  const ver = document.createElement('label');
  ver.className = 'row';
  ver.append('Только выверенное человеком');
  const vcb = document.createElement('input');
  vcb.type = 'checkbox';
  vcb.checked = !!settings.gloss.onlyVerified;
  vcb.addEventListener('change', () => {
    settings.gloss.onlyVerified = vcb.checked;
    saveSettings();
    applyGloss();
    setupGlossSettings();
  });
  ver.appendChild(vcb);
  group.appendChild(ver);

  group.appendChild(makeSlider('Кегль перевода', settings.gloss.size, 0.45, 0.9, 0.01,
    v => Math.round(v * 100) + '%',
    v => { settings.gloss.size = v; applyGlossStyle(); }));
  group.appendChild(makeSlider('Приглушённость', settings.gloss.dim, 0.25, 1, 0.05,
    v => Math.round(v * 100) + '%',
    v => { settings.gloss.dim = v; applyGlossStyle(); }));

  const info = document.createElement('p');
  info.className = 'set-hint';
  const file = chapterFile();
  const counts = langs.map(l => {
    const m = glChapter(glossKey(l, file));
    if (!m) return `${langName(l)}: нет`;
    let ok = 0;
    for (const sec of m.values()) if (sec.verified) ok++;
    return `${langName(l)}: ${m.size} секторов, выверено ${ok}`;
  });
  info.textContent = glossReady()
    ? `В этой главе — ${counts.join('; ')}.`
    : 'В этой главе подписей пока нет — подготовьте их генератором (tools/gloss-book.js).';
  group.appendChild(info);

  wrap.appendChild(group);
}

/* ===== настройка перевода через ИИ (ключ OpenRouter + модель) =====
 * Ключ читателя, а не библиотеки: живёт в localStorage этого браузера, в экспорт
 * настроек не попадает (см. translate.js). Модель выбирается из ЖИВОГО каталога
 * OpenRouter — захардкоженный список моделей протухает к следующему их релизу.
 */
let mtModelCache = null;   // список моделей за сессию: каталог большой, тянуть его на каждое открытие незачем

/* Список желаемых моделей — ИМЕННО перечислением, а не регуляркой по имени:
   регулярка «любой anthropic/claude-opus» в алфавитном каталоге выберет
   claude-opus-4 ($15/$75 за миллион) вместо свежего и втрое более дешёвого.
   Список сверяется с живым каталогом: чего в нём нет — то и не предлагаем,
   так что устаревшая строка отсюда молча пропускается, а не ломает выбор. */
const MT_MODEL_PREF = [
  'anthropic/claude-sonnet-5',      // рабочая лошадка: качество почти опусное, цена вчетверо ниже
  'anthropic/claude-opus-5',        // когда важнее точность, чем цена
  'google/gemini-3.1-pro-preview',
  'anthropic/claude-haiku-4.5',     // быстро и дёшево
  'google/gemini-3.6-flash',
  'deepseek/deepseek-v3.2',         // самый дешёвый из вменяемых
];

function mtKeyStateText() {
  const k = orKey();
  return k
    ? `Ключ сохранён (…${k.slice(-6)}). Перевод через ИИ доступен на этом устройстве.`
    : 'Ключ не задан — в карточке перевода доступен только бесплатный движок.';
}

function renderMtKeyState() {
  $('#mt-key-state').textContent = mtKeyStateText();
  $('#mt-key').value = '';
  $('#mt-key').placeholder = orKey() ? 'ключ сохранён — вставьте новый, чтобы заменить' : 'sk-or-v1-…';
}

function mtModelLabel(m) {
  const price = m.outM ? ` · $${m.inM}/$${m.outM} за 1M` : ' · бесплатно';
  return m.name + price;
}

function renderMtModelState() {
  const cur = settings.mtModel;
  const box = $('#mt-model-state');
  if (!cur) { box.textContent = 'Модель не выбрана — перевод через ИИ не запустится.'; return; }
  const known = mtModelCache && mtModelCache.find(m => m.id === cur);
  box.textContent = known
    ? `Переводит: ${mtModelLabel(known)}`
    : `Переводит: ${cur}` + (mtModelCache ? ' — такой модели нет в каталоге OpenRouter, проверьте написание' : '');
}

function setMtModel(id) {
  settings.mtModel = id.trim();
  saveSettings();
  $('#mt-model').value = settings.mtModel;
  renderMtModelState();
}

/* Быстрый выбор строится из того же каталога: несколько знакомых имён, чтобы не
   печатать id руками, но без вида «вот эти модели одобрены» — список открыт. */
function renderMtQuick() {
  const box = $('#mt-model-quick');
  box.innerHTML = '';
  if (!mtModelCache) return;
  const picked = MT_MODEL_PREF.map(id => mtModelCache.find(x => x.id === id)).filter(Boolean);
  for (const m of picked) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (m.id === settings.mtModel ? ' on' : '');
    b.textContent = m.name;
    b.title = m.id + (m.outM ? ` — $${m.inM}/$${m.outM} за 1M токенов` : '');
    b.addEventListener('click', () => { setMtModel(m.id); renderMtQuick(); });
    box.appendChild(b);
  }
}

async function loadMtModels(force) {
  if (mtModelCache && !force) { renderMtQuick(); renderMtModelState(); return; }
  const state = $('#mt-model-state');
  state.textContent = 'Загружаю список моделей…';
  try {
    mtModelCache = await mtModels();
  } catch (err) {
    state.textContent = 'Список моделей не загрузился (' + err.message + '). Id модели можно вписать вручную.';
    return;
  }
  const dl = $('#mt-model-list');
  dl.innerHTML = '';
  for (const m of mtModelCache) {
    const o = document.createElement('option');
    o.value = m.id;
    o.label = mtModelLabel(m);
    dl.appendChild(o);
  }
  // первый заход: подставить разумную модель, чтобы не заставлять выбирать вслепую
  if (!settings.mtModel) {
    const first = MT_MODEL_PREF.find(id => mtModelCache.some(x => x.id === id));
    if (first) { settings.mtModel = first; saveSettings(); }
  }
  $('#mt-model').value = settings.mtModel;
  renderMtQuick();
  renderMtModelState();
}

/* Свои промпты: встроенные показываем только для справки (их текст полезно
   подсмотреть, сочиняя свой), редактируются и удаляются лишь пользовательские. */
function renderMtPromptList() {
  const list = $('#mt-prompt-list');
  if (!list) return;
  list.innerHTML = '';
  for (const p of mtPromptAll()) {
    const own = (settings.mtPrompts || []).some(x => x.id === p.id);
    const li = document.createElement('li');
    li.className = 'mt-prompt-item' + (own ? '' : ' built-in');
    const head = document.createElement('div');
    head.className = 'mt-prompt-name';
    head.textContent = p.label + (own ? '' : ' · встроенный');
    const body = document.createElement('div');
    body.className = 'mt-prompt-text';
    body.textContent = p.text || 'Просто перевод, без пояснений.';
    li.append(head, body);
    if (own) {
      const actions = document.createElement('div');
      actions.className = 'mt-prompt-actions';
      const edit = document.createElement('button');
      edit.type = 'button';
      icoLabel(edit, 'pencil', 'Править');
      edit.addEventListener('click', () => {
        $('#mt-prompt-name').value = p.label;
        $('#mt-prompt-text').value = p.text;
        $('#mt-prompt-form').dataset.editing = p.id;
        $('#mt-prompt-name').focus();
      });
      const del = document.createElement('button');
      del.type = 'button';
      icoLabel(del, 'trash', 'Удалить');
      del.addEventListener('click', () => {
        settings.mtPrompts = (settings.mtPrompts || []).filter(x => x.id !== p.id);
        // выбранным был именно он — вернуться к обычному переводу, а не к пустоте
        if (settings.mtPrompt === p.id) settings.mtPrompt = 'plain';
        saveSettings();
        renderMtPromptList();
        refreshMtselPrompts();
      });
      actions.append(edit, del);
      li.appendChild(actions);
    }
    list.appendChild(li);
  }
}

if ($('#mt-prompt-form')) {
  $('#mt-prompt-form').addEventListener('submit', e => {
    e.preventDefault();
    const label = $('#mt-prompt-name').value.trim();
    const text = $('#mt-prompt-text').value.trim();
    if (!label || !text) { toast('Нужны и название, и текст промпта'); return; }
    const editing = $('#mt-prompt-form').dataset.editing;
    settings.mtPrompts = settings.mtPrompts || [];
    if (editing) {
      const p = settings.mtPrompts.find(x => x.id === editing);
      if (p) { p.label = label; p.text = text; }
      delete $('#mt-prompt-form').dataset.editing;
    } else {
      settings.mtPrompts.push({ id: 'u' + Date.now().toString(36), label, text });
    }
    saveSettings();
    $('#mt-prompt-name').value = '';
    $('#mt-prompt-text').value = '';
    renderMtPromptList();
    refreshMtselPrompts();
    toast('Промпт сохранён');
  });
}

function openMtSetup() {
  $('#settings').hidden = true;
  renderMtKeyState();
  $('#mt-model').value = settings.mtModel;
  renderMtPromptList();
  openOverlay($('#mtset'));
  loadMtModels(false);
}

bindClick('#btn-mtset', openMtSetup);
bindClick('#mt-key-save', () => {
  const v = $('#mt-key').value.trim();
  if (!v) { toast('Поле пустое'); return; }
  orKeySet(v);
  renderMtKeyState();
  toast('Ключ сохранён');
});
bindClick('#mt-key-clear', () => {
  orKeySet('');
  renderMtKeyState();
  toast('Ключ удалён');
});
bindClick('#mt-model-reload', () => loadMtModels(true));
if ($('#mt-model')) {
  $('#mt-model').addEventListener('change', e => { setMtModel(e.target.value); renderMtQuick(); });
}

/* ===== ВЫРЕЗКИ: сквозной свод пометок по всем книгам =====
 * Полка отвечает на вопрос «что почитать», вырезки — на вопрос «что я об этом думал».
 * Поэтому это отдельный раздел, а не вкладка внутри книги: мысль по теме почти всегда
 * собирается из разных книг, и держать её запертой в одной — значит не дать её собрать.
 * Ничего своего этот раздел не хранит: он рисует те же объекты пометок, что и книга.
 */
const clipsUI = { tab: 'notes', book: '', tag: '', color: '', q: '', coll: null };
const CLIP_TABS = ['words', 'notes', 'questions', 'colls'];

function openClips(tab) {
  hideClipsMenu();
  $('#settings').hidden = true;
  clipsUI.coll = null;
  clipsUI.tab = CLIP_TABS.includes(tab) ? tab : 'notes';
  clipsUI.book = clipsUI.tag = clipsUI.color = clipsUI.q = '';
  if ($('#clips-q')) $('#clips-q').value = '';
  // показать ПЕРЕД отрисовкой: renderClips ничего не делает, пока панель скрыта
  // (эта же проверка бережёт от лишней работы при правке пометки из книги)
  openOverlay($('#clips'));
  renderClips();
  // редактор ли вошедший — узнаём один раз; ответ меняет полку «Вопросы»
  if (editorKnown === null && backendReady() && signedInNow())
    isNoteEditor().then(да => { if (да && clipsUI.tab === 'questions') renderClips(); });
}

function clipMatches(bid, m) {
  if (shelfOf(bid, m) !== clipsUI.tab) return false;
  if (clipsUI.book && bid !== clipsUI.book) return false;
  if (clipsUI.tag && !(m.tags || []).includes(clipsUI.tag)) return false;
  if (clipsUI.color && (m.color || '') !== clipsUI.color) return false;
  if (clipsUI.q) {
    const q = clipsUI.q.toLowerCase();
    if (!((m.text || '') + ' ' + (m.note || '') + ' ' + (m.ctx || '')).toLowerCase().includes(q)) return false;
  }
  return true;
}

function renderClips() {
  const box = $('#clips-body');
  if (!box || $('#clips').hidden) return;
  box.innerHTML = '';
  const counts = shelfCounts();
  for (const t of CLIP_TABS) {
    const b = $('#clips-tab-' + t);
    b.classList.toggle('on', clipsUI.tab === t);
    b.querySelector('.tab-n').textContent = counts[t] ? String(counts[t]) : '';
  }
  const listTab = clipsUI.tab !== 'colls';
  $('#clips-filters').hidden = !listTab;
  $('#clips-q').hidden = !listTab;
  $('#clips-q').placeholder = clipsUI.tab === 'words' ? 'Искать слово, перевод, предложение…'
    : clipsUI.tab === 'questions' ? 'Искать в вопросах…' : 'Искать в заметках…';

  if (clipsUI.tab === 'colls') return renderCollectionsList(box);
  renderClipFilters();

  // хозяину (редактору) свои вопросы задавать некому — полка ведёт к вопросам читателей
  if (clipsUI.tab === 'questions' && editorKnown) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip clips-inbox';
    icoLabel(b, 'mail', 'Вопросы читателей ›');
    b.addEventListener('click', () => { $('#clips').hidden = true; openInbox(); });
    box.appendChild(b);
  }

  const rows = allMarks()
    .filter(x => clipMatches(x.book, x.mark))
    .sort((a, b) => (b.mark.ts || 0) - (a.mark.ts || 0));

  const n = rows.length;
  $('#clips-count').textContent = !n ? ''
    : clipsUI.tab === 'words' ? `${n} ${plural(n, 'слово', 'слова', 'слов')}`
    : clipsUI.tab === 'questions' ? `${n} ${plural(n, 'вопрос', 'вопроса', 'вопросов')}`
    : `${n} ${plural(n, 'заметка', 'заметки', 'заметок')}`;

  if (!n) {
    const p = document.createElement('p');
    p.className = 'clips-empty';
    p.textContent = counts[clipsUI.tab] ? 'Под фильтр ничего не попало.'
      : clipsUI.tab === 'words' ? 'Слов пока нет. В книге с подстрочником коснитесь слова и нажмите «В мои слова».'
      : clipsUI.tab === 'questions' ? (editorKnown ? 'Своих вопросов нет — вы автор. Вопросы читателей — по кнопке выше.'
        : 'Вопросов автору пока нет. Выделите фрагмент, напишите заметку и поставьте галочку «Отправить автору».')
      : 'Пока пусто. Выделите фрагмент в книге и запишите мысль — она появится здесь.';
    box.appendChild(p);
    return;
  }
  const ul = document.createElement('ul');
  ul.className = 'clip-list';
  for (const { book: bid, mark } of rows) ul.appendChild(markRow(mark, bid));
  box.appendChild(ul);
}

// сколько пометок на каждой полке (для вкладок и выпадашки ✂)
function shelfCounts() {
  const c = { words: 0, notes: 0, questions: 0, colls: (settings.collections || []).length };
  for (const { book: bid, mark } of allMarks()) c[shelfOf(bid, mark)]++;
  return c;
}

// строка фильтров: книга, тег, цвет. Показываем только значения, встречающиеся на этой полке
function renderClipFilters() {
  const box = $('#clips-filters');
  box.innerHTML = '';

  const here = allMarks().filter(x => shelfOf(x.book, x.mark) === clipsUI.tab);
  const bookIds = [...new Set(here.map(x => x.book))];
  if (bookIds.length > 1 || clipsUI.book)
    box.appendChild(selectFilter('Откуда', bookIds.map(id => [id, bookTitleById(id)]), clipsUI.book, v => { clipsUI.book = v; renderClips(); }));
  const tags = [...new Set(here.flatMap(x => x.mark.tags || []))].filter(t => t !== WORD_TAG).sort((a, b) => a.localeCompare(b, 'ru'));
  if (tags.length) box.appendChild(selectFilter('Тег', tags.map(t => [t, t]), clipsUI.tag, v => { clipsUI.tag = v; renderClips(); }));
  const colors = clipsUI.tab === 'words' ? [] : [...new Set(here.map(x => x.mark.color).filter(Boolean))];
  if (colors.length) {
    const names = new Map(MARK_COLORS.map(c => [c.id, c.name]));
    box.appendChild(selectFilter('Цвет', colors.map(c => [c, names.get(c) || c]), clipsUI.color, v => { clipsUI.color = v; renderClips(); }));
  }
  if (clipsUI.book || clipsUI.tag || clipsUI.color || clipsUI.q) {
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'chip';
    reset.textContent = '✕ сбросить';
    reset.addEventListener('click', () => {
      clipsUI.book = clipsUI.tag = clipsUI.color = clipsUI.q = '';
      $('#clips-q').value = '';
      renderClips();
    });
    box.appendChild(reset);
  }
}

function selectFilter(label, pairs, value, onChange) {
  const wrap = document.createElement('label');
  wrap.className = 'clip-filter';
  wrap.append(label);
  const sel = document.createElement('select');
  const any = document.createElement('option');
  any.value = ''; any.textContent = 'все';
  sel.appendChild(any);
  for (const [v, t] of pairs) {
    const o = document.createElement('option');
    o.value = v; o.textContent = t;
    if (v === value) o.selected = true;
    sel.appendChild(o);
  }
  sel.addEventListener('change', () => onChange(sel.value));
  wrap.appendChild(sel);
  return wrap;
}

/* ===== сборники: список и просмотр ===== */
function renderCollectionsList(box) {
  const colls = settings.collections || [];
  $('#clips-count').textContent = colls.length
    ? `${colls.length} ${plural(colls.length, 'сборник', 'сборника', 'сборников')}`
    : '';

  if (clipsUI.coll) {
    const c = colls.find(x => x.id === clipsUI.coll);
    if (!c) { clipsUI.coll = null; return renderCollectionsList(box); }
    return renderOneCollection(box, c);
  }

  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'primary coll-new';
  add.textContent = '+ Новый сборник';
  add.addEventListener('click', () => {
    const name = prompt('Название сборника:');
    if (name && name.trim()) { createCollection(name.trim()); renderClips(); }
  });
  box.appendChild(add);

  if (!colls.length) {
    const p = document.createElement('p');
    p.className = 'clips-empty';
    p.textContent = 'Сборник — это подборка вырезок по теме, собранная из разных книг.';
    box.appendChild(p);
    return;
  }
  const ul = document.createElement('ul');
  ul.className = 'coll-list';
  for (const c of colls) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'coll-open';
    const n = document.createElement('b');
    n.textContent = c.name;
    const cnt = document.createElement('span');
    cnt.className = 'coll-count';
    cnt.textContent = `${(c.items || []).length}`;
    b.append(n, cnt);
    b.addEventListener('click', () => { clipsUI.coll = c.id; renderClips(); });
    li.appendChild(b);
    ul.appendChild(li);
  }
  box.appendChild(ul);
}

function renderOneCollection(box, c) {
  const head = document.createElement('div');
  head.className = 'coll-head';
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'chip';
  back.textContent = '‹ все сборники';
  back.addEventListener('click', () => { clipsUI.coll = null; renderClips(); });
  const title = document.createElement('h3');
  title.textContent = c.name;
  head.append(back, title);

  const tools = document.createElement('div');
  tools.className = 'coll-tools';
  const rename = document.createElement('button');
  rename.type = 'button'; rename.className = 'chip'; icoLabel(rename, 'pencil', 'переименовать');
  rename.addEventListener('click', () => {
    const n = prompt('Название сборника:', c.name);
    if (n && n.trim()) { c.name = n.trim(); saveSettings(); renderClips(); }
  });
  const copy = document.createElement('button');
  copy.type = 'button'; copy.className = 'chip'; icoLabel(copy, 'copy', 'скопировать как текст');
  copy.addEventListener('click', () => copyCollection(c));
  const del = document.createElement('button');
  del.type = 'button'; del.className = 'chip'; icoLabel(del, 'trash', 'удалить сборник');
  del.addEventListener('click', () => {
    if (!confirm(`Удалить сборник «${c.name}»? Сами вырезки останутся.`)) return;
    settings.collections = (settings.collections || []).filter(x => x.id !== c.id);
    saveSettings();
    clipsUI.coll = null;
    renderClips();
  });
  tools.append(rename, copy, del);
  head.appendChild(tools);
  box.appendChild(head);

  const items = (c.items || [])
    .map(it => ({ book: it.book, mark: findMark(it.mark, it.book) }))
    .filter(x => x.mark);   // пометку могли удалить — мёртвые ссылки просто не рисуем
  if (!items.length) {
    const p = document.createElement('p');
    p.className = 'clips-empty';
    p.append('Пусто. Откройте вырезку (', svgIco('pencil'), ') и добавьте её в этот сборник.');
    box.appendChild(p);
    return;
  }
  const ul = document.createElement('ul');
  ul.className = 'clip-list';
  for (const { book: bid, mark } of items) ul.appendChild(markRow(mark, bid));
  box.appendChild(ul);
}

/* Сборник → markdown в буфер обмена: подборка нужна не только внутри библиотеки,
   а и в заметках, в статье, в разговоре. Формат тот же, что понимает Вычитка. */
function copyCollection(c) {
  const lines = ['# ' + c.name, ''];
  for (const it of c.items || []) {
    const m = findMark(it.mark, it.book);
    if (!m) continue;
    lines.push('> ' + (m.text || '(фрагмент не сохранён)'));
    lines.push('');
    lines.push('— *' + bookTitleById(it.book) + '*' + (m.page != null ? ', стр. ' + m.page : ''));
    if (m.note) lines.push('', m.note);
    if ((m.tags || []).length) lines.push('', m.tags.map(t => '#' + t.replace(/\s+/g, '-')).join(' '));
    lines.push('', '---', '');
  }
  const text = lines.join('\n');
  if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => toast('Сборник скопирован'), () => toast('Не удалось скопировать'));
  else toast('Буфер обмена недоступен');
}

for (const t of CLIP_TABS) bindClick('#clips-tab-' + t, () => {
  if (clipsUI.tab !== t) clipsUI.book = clipsUI.tag = clipsUI.color = '';   // у полок разные значения фильтров
  clipsUI.tab = t; clipsUI.coll = null; renderClips();
});
if ($('#clips-q')) $('#clips-q').addEventListener('input', e => { clipsUI.q = e.target.value.trim(); renderClips(); });

/* ✂ в шапке — выпадашка «Слова · Заметки · Вопросы · Сборники» (хозяин 13.12.2026: четыре
   кнопки в шапку не влезут). Каждая открывает то же окно сразу на своей полке. */
function showClipsMenu() {
  const menu = $('#clips-menu'), btn = $('#btn-clips');
  const c = shelfCounts();
  menu.querySelectorAll('[data-tab]').forEach(b => {
    b.querySelector('.tab-n').textContent = c[b.dataset.tab] ? String(c[b.dataset.tab]) : '';
  });
  menu.hidden = false;
  btn.setAttribute('aria-expanded', 'true');
  const r = btn.getBoundingClientRect();
  menu.style.top = Math.round(r.bottom + 4) + 'px';
  menu.style.left = Math.round(Math.max(6, Math.min(window.innerWidth - menu.offsetWidth - 6, r.left + r.width / 2 - menu.offsetWidth / 2))) + 'px';
  const first = menu.querySelector('button');
  if (first) first.focus({ preventScroll: true });
}
function hideClipsMenu() {
  const menu = $('#clips-menu');
  if (!menu || menu.hidden) return false;
  menu.hidden = true;
  $('#btn-clips').setAttribute('aria-expanded', 'false');
  return true;
}
bindClick('#btn-clips', () => { if (!hideClipsMenu()) showClipsMenu(); });
if ($('#clips-menu')) {
  $('#clips-menu').addEventListener('click', e => {
    const b = e.target.closest('[data-tab]');
    if (b) openClips(b.dataset.tab);
  });
  // тап мимо меню закрывает его; по самой ✂ — её обработчик (иначе меню закрылось бы и тут же открылось)
  document.addEventListener('pointerdown', e => {
    if (e.target.closest('#clips-menu, #btn-clips')) return;
    hideClipsMenu();
  }, true);
  window.addEventListener('resize', hideClipsMenu);
}
bindClick('#mark-save', saveMarkEditor);
bindClick('#mark-delete', () => {
  if (!editingMark) return;
  const { book: bid, id } = editingMark;
  if (bid === bookId) removeMark(id);
  else {
    const l = settings.marks[bid] || [];
    const i = l.findIndex(x => x.id === id);
    if (i >= 0) l.splice(i, 1);
    saveSettings();
  }
  $('#mark-editor').hidden = true;
  consumeOverlayMark();
  renderClips();
  buildMarkPanel();
});
if ($('#mark-tags')) $('#mark-tags').addEventListener('input', renderTagSuggest);

/* «Сообщить об ошибке» (письмом) убрана 30.11.2026: ошибка, вопрос и возражение — это заметка
   с галочкой «Отправить автору» (renderMarkShare). Письмо осталось запасным путём без входа. */

async function gotoPage(n) {
  // сначала то, что уже в потоке: глава книги или все разделы статьи
  for (const ci of inStream()) {
    const local = pairsOf(ci).find(p => p.page === n);
    if (local) { scrollToPair(local.id, true, ci); return; }
  }
  // нумерация сквозная по тому — ищем по остальным главам
  for (let i = 0; i < book.chapters.length; i++) {
    if (inStream().includes(i) || !chHasFile(book.chapters[i])) continue;
    let data;
    try { data = await loadChapterData(i); } catch { continue; }
    const hit = data.pairs.find(p => p.page === n);
    if (hit) {
      await loadChapter(i, hit.id);
      return;
    }
  }
  toast(`Страница ${n} не найдена`);
}

/* Значки интерфейса — линейные SVG из спрайта в index.html (<symbol id="i-имя">), а не эмодзи:
   эмодзи каждый телефон рисует по-своему — цветными, разного размера и толщины (14.11.2026).
   Размер и контур задаёт класс .ico (style.css); цвет — цвет текста вокруг. */
function svgIco(name) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'ico');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(NS, 'use');
  use.setAttribute('href', '#i-' + name);
  svg.appendChild(use);
  return svg;
}
// «значок + подпись» в кнопке или плашке; прежнее содержимое узла заменяется
function icoLabel(el, name, text) {
  el.textContent = '';
  el.append(svgIco(name), ' ' + text);
  return el;
}

/* Простой текст вне потока секторов (аннотация на карточке книги): саляват ﷺ оборачиваем в
   тот же span.slw, что ставит inlineMd в parser.js. Без него знак берётся из случайного
   системного шрифта и налезает на соседние строки — в тексте глав это починено 14.11.2026,
   а аннотация шла мимо inlineMd. В арабском тексте знак не трогаем (mostlyArabic). */
function setTextSlw(el, text) {
  const s = String(text == null ? '' : text);
  el.textContent = '';
  if (!s.includes('ﷺ') || mostlyArabic(s)) { el.textContent = s; return; }
  s.split('ﷺ').forEach((part, i) => {
    if (i) {
      const sp = document.createElement('span');
      sp.className = 'slw'; sp.textContent = 'ﷺ';
      el.appendChild(sp);
    }
    if (part) el.append(part);
  });
}

/* `action` = { label, run } — сообщение с кнопкой: висит дольше и ждёт нажатия. */
function toast(msg, action) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.setAttribute('role', 'status');
  t.textContent = msg;
  if (action) {
    t.classList.add('has-action');
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = action.label;
    b.addEventListener('click', () => { t.remove(); action.run(); });
    t.appendChild(b);
  }
  document.body.appendChild(t);
  setTimeout(() => t.remove(), action ? 12000 : 2500);
  return t;
}

/* ===== скан страницы / иллюстрация ===== */
// один полноэкранный просмотр на оба случая: скан целой страницы и картинка в тексте
// (тап по фигуре). Заодно бесплатно достаются Esc и системная «назад» — они уже
// навешены на #img-overlay через openOverlay.
function showImage(src) {
  const img = $('#img-scan');
  img.src = src;
  img.classList.remove('zoom');
  openOverlay($('#img-overlay'));
}

function openScan() {
  const p = currentPage();
  if (p == null || !book.hasImages) return;
  showImage(base + book.imagePattern.replace('{page}', p));
}

$('#btn-scan').addEventListener('click', openScan);
$('#img-overlay').addEventListener('click', e => {
  if (e.target.id === 'img-scan') e.target.classList.toggle('zoom');
  else { $('#img-overlay').hidden = true; consumeOverlayMark(); }
});

/* ===== панель валидатора ===== */
function renderDebug() {
  const btn = $('#btn-warn');
  // значок валидатора — инструмент автора, не для читателя: только в debug и при варнингах
  btn.hidden = !settings.debug || warnings.length === 0;
  icoLabel(btn, 'alert', String(warnings.length));
  const panel = $('#debug-panel');
  panel.innerHTML = '';
  // панель валидатора — только в debug И только когда есть что показать
  // (зелёную «ошибок не найдено» не рисуем — она лишь занимала место)
  if (!settings.debug || !warnings.length) { panel.hidden = true; return; }
  panel.hidden = false;
  const head = document.createElement('div');
  head.className = 'bad';
  head.textContent = `Ошибки контракта (${warnings.length}):`;
  panel.appendChild(head);
  const ul = document.createElement('ul');
  for (const w of warnings) {
    const li = document.createElement('li');
    li.textContent = w;
    ul.appendChild(li);
  }
  panel.appendChild(ul);
}

$('#btn-warn').addEventListener('click', () => {
  settings.debug = true;
  $('#set-debug').checked = true;
  saveSettings();
  renderDebug();
});

/* ===== тема и раскладка ===== */
const THEME_COLORS = { light: '#f4f1e8', sepia: '#eaddc2', dark: '#222326' };
const darkMq = window.matchMedia('(prefers-color-scheme: dark)');
function resolvedTheme() {
  return settings.theme === 'auto' ? (darkMq.matches ? 'dark' : 'light') : settings.theme;
}
function applyTheme() {
  const t = resolvedTheme();
  document.body.dataset.theme = t;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta && THEME_COLORS[t]) meta.content = THEME_COLORS[t];
}
darkMq.addEventListener('change', () => { if (settings.theme === 'auto') applyTheme(); });

const landscapeMq = window.matchMedia('(orientation: landscape)');
function applyLayout() {
  document.body.dataset.layout =
    settings.layout === 'auto' ? (landscapeMq.matches ? 'h' : 'v') : settings.layout;
}
landscapeMq.addEventListener('change', applyLayout);

/* ===== шрифты: размер и гарнитура на каждый язык ===== */
function fontChoicesFor(lang) {
  return FONT_CHOICES[book.rtl.includes(lang) ? 'rtl' : 'ltr'];
}

function ensureFontDefaults() {
  for (const lang of book.languages) {
    const cur = settings.fonts[lang] || {};
    const rtl = book.rtl.includes(lang);
    settings.fonts[lang] = {
      family: cur.family || fontChoicesFor(lang)[0].stack,
      size: typeof cur.size === 'number' ? cur.size : (rtl ? 1.35 : 1),     // арабский крупнее
      line: typeof cur.line === 'number' ? cur.line : (rtl ? 1.95 : 1.65),  // и просторнее
    };
  }
}

// один <style> с правилами .member.lang-XX, приоритетнее style.css (добавлен позже в head)
function applyFonts() {
  if (!book) return;
  let css = '';
  for (const lang of book.languages) {
    const f = settings.fonts[lang];
    if (f) css += `.member.lang-${lang}{font-family:${f.family};font-size:${f.size}em;line-height:${f.line};}\n`;
  }
  // ширина колонок (две колонки): доля оригинала vs перевода
  const [orig, trans] = book.languages;
  const r = settings.colRatio;
  css += `body[data-layout="h"] .pair>.member.lang-${orig}{flex-grow:${r};}\n`;
  if (trans) css += `body[data-layout="h"] .pair>.member.lang-${trans}{flex-grow:${(2 - r).toFixed(2)};}\n`;
  let el = document.getElementById('dyn-fonts');
  if (!el) {
    el = document.createElement('style');
    el.id = 'dyn-fonts';
    document.head.appendChild(el);
  }
  el.textContent = css;
  document.body.style.setProperty('--read-pad', settings.margin + 'rem');
  // RTL-язык справа имеет смысл только если в книге есть rtl-язык
  document.body.toggleAttribute('data-colrtl', !!settings.colRtl && book.rtl.length > 0);
}

// контролы строятся под языки текущей книги (rtl/ltr → разный список гарнитур)
function setupFontSettings() {
  const wrap = $('#set-fonts');
  wrap.innerHTML = '';
  for (const lang of book.languages) {
    const f = settings.fonts[lang];
    const group = document.createElement('div');
    group.className = 'font-group';
    const head = document.createElement('div');
    head.className = 'font-lang';
    head.textContent = `${langName(lang)} (${lang.toUpperCase()})`;
    group.appendChild(head);

    const famLabel = document.createElement('label');
    famLabel.append('Шрифт');
    const sel = document.createElement('select');
    for (const ch of fontChoicesFor(lang)) {
      const o = document.createElement('option');
      o.value = ch.stack;
      o.textContent = ch.label;
      sel.appendChild(o);
    }
    sel.value = f.family;
    if (sel.selectedIndex < 0) { sel.selectedIndex = 0; settings.fonts[lang].family = sel.value; applyFonts(); }
    sel.addEventListener('change', () => {
      settings.fonts[lang].family = sel.value;
      saveSettings();
      applyFonts();
    });
    famLabel.appendChild(sel);
    group.appendChild(famLabel);

    group.appendChild(makeSlider('Размер', f.size, 0.7, 2.4, 0.05,
      v => Math.round(v * 100) + '%',
      v => { settings.fonts[lang].size = v; applyFonts(); }));
    group.appendChild(makeSlider('Интервал', f.line, 1.1, 2.6, 0.05,
      v => v.toFixed(2),
      v => { settings.fonts[lang].line = v; applyFonts(); }));

    wrap.appendChild(group);
  }

  // общие поля колонки чтения
  const mg = document.createElement('div');
  mg.className = 'font-group';
  const mh = document.createElement('div');
  mh.className = 'font-lang';
  mh.textContent = 'Поля страницы';
  mg.appendChild(mh);
  mg.appendChild(makeSlider('Ширина полей', settings.margin, 0.2, 3, 0.1,
    v => v.toFixed(1) + ' rem',
    v => { settings.margin = v; applyFonts(); }));
  wrap.appendChild(mg);

  // настройки режима «две колонки»
  const cg = document.createElement('div');
  cg.className = 'font-group';
  const ch = document.createElement('div');
  ch.className = 'font-lang';
  ch.textContent = 'Две колонки';
  cg.appendChild(ch);
  cg.appendChild(makeSlider('Ширина: ориг./перевод', settings.colRatio, 0.5, 1.5, 0.05,
    v => `${v.toFixed(2)} / ${(2 - v).toFixed(2)}`,
    v => { settings.colRatio = v; applyFonts(); }));
  if (book.rtl.length) {
    const lbl = document.createElement('label');
    lbl.className = 'row';
    lbl.append('RTL-язык справа');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = !!settings.colRtl;
    cb.addEventListener('change', () => { settings.colRtl = cb.checked; saveSettings(); applyFonts(); });
    lbl.appendChild(cb);
    cg.appendChild(lbl);
  }
  wrap.appendChild(cg);

  /* Ташкиль. Группу строим всегда, а показываем по факту: есть ли огласовки
     в отрисованной главе (см. renderChapter). Судить здесь по `pairs` нельзя —
     панель строится при открытии книги, когда глава ещё не загружена. */
  {
    const tg = document.createElement('div');
    tg.id = 'set-tashkil';
    tg.hidden = true;
    tg.className = 'font-group';
    const th = document.createElement('div');
    th.className = 'font-lang';
    th.textContent = 'Арабский';
    tg.appendChild(th);
    const lbl = document.createElement('label');
    lbl.className = 'row';
    lbl.append('Без огласовок (ташкиля)');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = !!settings.noTashkil;
    cb.addEventListener('change', () => {
      settings.noTashkil = cb.checked;
      saveSettings();
      renderChapter();          // снятие идёт при отрисовке — перерисовываем главу
    });
    lbl.appendChild(cb);
    tg.appendChild(lbl);
    const hint = document.createElement('div');
    hint.className = 'font-hint';
    hint.textContent = 'Шадда остаётся: она различает породы. Текст книги не меняется — только показ.';
    tg.appendChild(hint);
    wrap.appendChild(tg);
  }
}

// слайдер с живой подписью значения; onInput применяет, change сохраняет
function makeSlider(caption, value, min, max, step, fmt, onInput) {
  const label = document.createElement('label');
  label.append(caption);
  const rng = document.createElement('input');
  rng.type = 'range';
  rng.min = String(min);
  rng.max = String(max);
  rng.step = String(step);
  rng.value = String(value);
  const val = document.createElement('span');
  val.className = 'font-size-val';
  const show = () => { val.textContent = fmt(Number(rng.value)); };
  show();
  rng.addEventListener('input', () => { onInput(Number(rng.value)); show(); });
  rng.addEventListener('change', saveSettings);
  label.append(rng, val);
  return label;
}

/* ===== настройки: панель ===== */
function applyAlign() {
  document.body.dataset.align = settings.align;
}

function syncSettingControls() {
  $('#set-theme').value = settings.theme;
  $('#set-layout').value = settings.layout;
  $('#set-fnmode').value = settings.fnMode;
  $('#set-hl').value = settings.hlActive || 'auto';
  $('#set-order').value = settings.swap ? '1' : '0';
  $('#set-align').value = settings.align;
  $('#set-goal').value = String(goalMin());
  if ($('#set-wordtap')) $('#set-wordtap').value = settings.wordTap || 'auto';
  if ($('#set-sent')) $('#set-sent').value = settings.parallelBy || 'para';
  $('#set-debug').checked = settings.debug;
}

function bindSettings() {
  const theme = $('#set-theme');
  const layout = $('#set-layout');
  const fnmode = $('#set-fnmode');
  const order = $('#set-order');
  const align = $('#set-align');
  const debug = $('#set-debug');
  syncSettingControls();
  theme.addEventListener('change', () => { settings.theme = theme.value; saveSettings(); applyTheme(); });
  layout.addEventListener('change', () => { settings.layout = layout.value; saveSettings(); applyLayout(); updateActive(); });
  fnmode.addEventListener('change', () => { settings.fnMode = fnmode.value; saveSettings(); });
  const hl = $('#set-hl');
  hl.addEventListener('change', () => { settings.hlActive = hl.value; saveSettings(); applyHlMode(); });
  align.addEventListener('change', () => { settings.align = align.value; saveSettings(); applyAlign(); });
  $('#set-reset').addEventListener('click', () => {
    settings.fonts = {};
    settings.margin = DEFAULTS.margin;
    settings.colRatio = DEFAULTS.colRatio;
    settings.align = DEFAULTS.align;
    saveSettings();
    if (book) { ensureFontDefaults(); applyFonts(); setupFontSettings(); }
    applyAlign();
    syncSettingControls();
    toast('Оформление сброшено к значениям по умолчанию');
  });
  order.addEventListener('change', () => {
    settings.swap = order.value === '1';
    saveSettings();
    if (book) { renderChapter(); updateActive(); }
  });
  debug.addEventListener('change', () => { settings.debug = debug.checked; saveSettings(); renderDebug(); });
}

/* ===== резервная копия настроек и закладок ===== */
function exportSettings() {
  const blob = new Blob([JSON.stringify(goalBackup(settings), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `chitalka-backup-${stamp}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function importSettings(file) {
  const reader = new FileReader();
  reader.onload = () => {
    let data;
    try { data = JSON.parse(reader.result); } catch { toast('Не удалось прочитать файл'); return; }
    if (!data || typeof data !== 'object') { toast('Файл не похож на резервную копию'); return; }
    goalRestore(data);   // журнал минут — в свой ключ, не в settings (копии до v96 его не несут)
    Object.assign(settings, data);
    syncForgetSeen();   // копия заменила пометки: отсутствующее в ней — не «удалённое», в аккаунте оно цело
    saveSettings();
    applyTheme();
    applyLayout();
    applyAlign();
    syncSettingControls();
    goalChanged();
    if (book) {
      // видимость из бэкапа могла быть с языком другой книги — иначе глава станет пустой
      if (!['both', ...book.languages, ...(book.languages.length > 1 ? book.languages.map(l => 'quiz:' + l) : [])].includes(settings.visibility)) settings.visibility = 'both';
      ensureFontDefaults();
      applyFonts();
      setupFontSettings();
      buildMarkPanel();
      renderChapter();
      updateActive();
    }
    toast('Импортировано');
  };
  reader.readAsText(file);
}

$('#btn-help').addEventListener('click', () => { $('#settings').hidden = true; openOverlay($('#help')); });
$('#btn-about').addEventListener('click', () => { $('#settings').hidden = true; openOverlay($('#about')); });

/* ===== статистика чтения ===== */
function localDay(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function recordReadDay() {
  const today = localDay(new Date());
  if (!settings.readDays.includes(today)) settings.readDays.push(today);
}
function readingStreak() {
  const set = new Set(settings.readDays || []);
  const d = new Date();
  if (!set.has(localDay(d))) d.setDate(d.getDate() - 1); // сегодня ещё не читал — считаем от вчера
  let s = 0;
  while (set.has(localDay(d))) { s++; d.setDate(d.getDate() - 1); }
  return s;
}
function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

function buildStats() {
  const rows = [
    ['Дней подряд', `${readingStreak()}`],
    ['Дней с чтением', `${(settings.readDays || []).length}`],
    ['Книг начато', `${library.filter(e => getLast(e.id)).length} из ${library.length}`],
    ['Закладок', `${allMarks().filter(x => !isClip(x.mark)).length}`],
    ['Вырезок', `${allMarks().filter(x => isClip(x.mark)).length}`],
    ['С заметкой', `${allMarks().filter(x => x.mark.note).length}`],
    ['Сборников', `${(settings.collections || []).length}`],
  ];
  const box = $('#stats-body');
  box.innerHTML = '';
  goalStatsInto(box);   // «Цель на день»: сегодня, неделя, серия — только при включённой цели
  for (const [k, v] of rows) {
    const row = document.createElement('div');
    row.className = 'stat-row';
    const key = document.createElement('span');
    key.textContent = k;
    const val = document.createElement('b');
    val.textContent = v;
    row.append(key, val);
    box.appendChild(row);
  }
  const streak = readingStreak();
  const note = document.createElement('p');
  note.className = 'stat-note';
  note.textContent = streak > 0
    ? `${streak} ${plural(streak, 'день', 'дня', 'дней')} подряд — так держать!`
    : 'Почитайте сегодня, чтобы начать серию.';
  box.appendChild(note);
}

$('#btn-stats').addEventListener('click', () => { $('#settings').hidden = true; buildStats(); openOverlay($('#stats')); });

/* ===== ЦЕЛЬ НА ДЕНЬ (2026-11-30, sw v96) =====
 * Дневная норма чтения (settings.dailyGoal, минут: 0 — выключена, иначе GOAL_CHOICES) и честный
 * учёт времени по дням. ⚠ Выключена — блок молчит: ни таймера, ни слушателей, ни узлов на
 * полке и в статистике, журнал не читается. В путь прокрутки (queueActive) добавлено одно
 * сравнение, чтений раскладки здесь нет нигде.
 *
 * Время идёт, только когда разом: (1) на экране чтение — книга, статья, а поверх них комикс или
 * «Ясный разбор» (body[data-view=reading]); (2) вкладка видима; (3) читатель что-то делал —
 * листал, касался, нажимал клавишу — не дольше GOAL_IDLE назад. Засчитывается отрезок до
 * «последнее действие + GOAL_IDLE», поэтому отошедший от экрана получает не больше полутора
 * минут, сколько бы вкладка ни стояла открытой, а проспавший таймер лишнего не насчитает.
 * Карточка книги, полка, поиск с полки — не чтение.
 *
 * Журнал — свой ключ localStorage (GOAL_KEY), а не settings: тик раз в 15 с переписывает пару
 * килобайт журнала, а saveSettings сериализует все настройки вместе с пометками. Журнал
 * читается заново на каждом тике — две вкладки не затирают минуты друг друга. Вкладка
 * скрылась или закрывается (visibilitychange, pagehide) — хвост записывается сразу. В
 * резервную копию журнал уходит полем goalLog (goalBackup), при импорте сливается по дням,
 * большее из двух (goalRestore): копия с другого устройства не стирает сегодняшние минуты. */
const GOAL_KEY = 'chitalka:goal';   // { d: { 'ГГГГ-ММ-ДД': секунд }, ok: { 'ГГГГ-ММ-ДД': выполненная цель, мин } }
const GOAL_CHOICES = [5, 10, 15, 20, 30];
const GOAL_TICK = 15000;     // мс: тик, пока открыт текст и вкладка видима
const GOAL_IDLE = 90000;     // мс без действий читателя — счёт замирает
const GOAL_KEEP = 90;        // дней хранятся минуты
const GOAL_KEEP_OK = 400;    // дней хранятся отметки «выполнена» — по ним серия, она бывает длиннее
const GOAL_ACTS = ['pointerdown', 'keydown'];      // прокрутку отмечает queueActive
const GOAL_OPT = { capture: true, passive: true };
let goalTimer = 0;       // setInterval счёта: есть, только пока идёт счёт
let goalWatch = false;   // слушатели видимости навешаны: цель включена и открыт текст
let goalAct = 0;         // последнее действие читателя, Date.now()
let goalFrom = 0;        // с этого мгновения время ещё не засчитано
let goalStripEl = null;  // полоска дня на полке

function goalMin() {
  const m = Number(settings.dailyGoal);
  return GOAL_CHOICES.includes(m) ? m : 0;
}
function goalRead() {
  let g = null;
  try { g = JSON.parse(localStorage.getItem(GOAL_KEY) || 'null'); } catch { /* приватный режим, битая запись */ }
  if (!g || typeof g !== 'object') g = {};
  if (!g.d || typeof g.d !== 'object') g.d = {};
  if (!g.ok || typeof g.ok !== 'object') g.ok = {};
  return g;
}
function goalWrite(g) {
  const край = дней => { const x = new Date(); x.setDate(x.getDate() - дней); return localDay(x); };
  const d0 = край(GOAL_KEEP), ok0 = край(GOAL_KEEP_OK);   // 'ГГГГ-ММ-ДД' сравниваются как строки
  for (const k of Object.keys(g.d)) if (k < d0) delete g.d[k];
  for (const k of Object.keys(g.ok)) if (k < ok0) delete g.ok[k];
  try { localStorage.setItem(GOAL_KEY, JSON.stringify({ d: g.d, ok: g.ok })); } catch { /* без журнала — читать не мешаем */ }
}
// день засчитан: цель тогда выполнили; сегодня — ещё и если минут уже не меньше нынешней цели
function goalMet(g, day) {
  return !!g.ok[day] || (day === localDay(new Date()) && (g.d[day] || 0) >= goalMin() * 60);
}
// дней подряд с выполненной целью; сегодня, пока цель не выполнена, серию не рвёт
function goalStreak(g) {
  const d = new Date();
  if (!goalMet(g, localDay(d))) d.setDate(d.getDate() - 1);
  let n = 0;
  while (goalMet(g, localDay(d)) && n <= GOAL_KEEP_OK) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
// цель выполнена сейчас — отметить день; true — сказать читателю (раз в день, при поднятой цели — снова)
function goalCheck(g, day) {
  const цель = goalMin();
  if (!цель || (g.d[day] || 0) < цель * 60 || g.ok[day] >= цель) return false;
  g.ok[day] = цель;
  return true;
}
function goalCheer(g) {
  const n = goalStreak(g);
  // тихое сообщение снизу на пару секунд: текст не перекрывает и нажатий не перехватывает
  toast('Цель на сегодня выполнена' + (n > 1 ? ` · ${n} ${plural(n, 'день', 'дня', 'дней')} подряд` : ''))
    .classList.add('toast-soft');
}

function goalTick() {
  const now = Date.now();
  const мс = Math.min(now, goalAct + GOAL_IDLE) - goalFrom;
  goalFrom = now;
  // читатель бездействует; текст записи ещё не на экране (грузится) или не загрузился
  if (мс <= 0 || !streamOf) return;
  const g = goalRead();
  const day = localDay(new Date(now));
  g.d[day] = Math.round((Number(g.d[day]) || 0) + мс / 1000);
  const сказать = goalCheck(g, day);
  goalWrite(g);
  if (сказать) goalCheer(g);
}
function goalTouch() { goalAct = Date.now(); }
// счёт идёт, только пока цель включена, открыт текст и вкладка видима; зовут вход и выход из чтения
function goalSync() {
  const следить = goalMin() > 0 && document.body.dataset.view === 'reading';
  if (следить !== goalWatch) {
    goalWatch = следить;
    const как = следить ? 'addEventListener' : 'removeEventListener';
    document[как]('visibilitychange', goalSync);
    window[как]('pageshow', goalSync);   // возврат из кеша страниц (bfcache)
    window[как]('pagehide', goalStop);
  }
  const идёт = следить && document.visibilityState === 'visible';
  if (идёт && !goalTimer) {
    goalAct = goalFrom = Date.now();   // открыть текст, вернуться во вкладку — тоже действие
    goalTimer = setInterval(goalTick, GOAL_TICK);
    for (const t of GOAL_ACTS) document.addEventListener(t, goalTouch, GOAL_OPT);
  } else if (!идёт && goalTimer) goalStop();
}
function goalStop() {
  if (!goalTimer) return;
  goalTick();   // недосчитанный хвост — сразу: вкладку могут больше не открыть
  clearInterval(goalTimer);
  goalTimer = 0;
  for (const t of GOAL_ACTS) document.removeEventListener(t, goalTouch, GOAL_OPT);
}
// цель сменили (настройки, импорт копии): счёт, полоска на полке и, если уже набрано, поздравление
function goalChanged() {
  goalSync();
  goalStripRefresh();
  if (!goalMin()) return;
  const g = goalRead();
  if (goalCheck(g, localDay(new Date()))) { goalWrite(g); goalCheer(g); }
}

const goalOpenStats = () => { buildStats(); openOverlay($('#stats')); };

/* Полоска дня на полке: «Сегодня: 6 из 10 мин», полоса, серия. Рисуется из журнала синхронно
   (один разбор пары килобайт), панель полки не трогает; нажатие — окно статистики. */
function goalStrip() {
  const цель = goalMin();
  if (!цель) return null;
  const g = goalRead();
  const day = localDay(new Date());
  const сек = g.d[day] || 0;
  const готово = сек >= цель * 60;   // по нынешней цели: подняли её — снова «из»; в серии день уже засчитан
  const n = goalStreak(g);
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'goal-day' + (готово ? ' done' : '');
  b.title = 'Цель на день — статистика чтения';
  const line = document.createElement('span');
  line.className = 'goal-line';
  const t = document.createElement('span');
  t.className = 'goal-text';
  t.append(svgIco(готово ? 'check' : 'target'), готово
    ? ` Цель выполнена · ${Math.floor(сек / 60)} мин`
    : ` Сегодня: ${Math.floor(сек / 60)} из ${цель} мин`);
  line.appendChild(t);
  if (n > 1) {
    const s = document.createElement('span');
    s.className = 'goal-streak';
    s.textContent = `${n} ${plural(n, 'день', 'дня', 'дней')} подряд`;
    line.appendChild(s);
  }
  b.append(line, readBar(сек / (цель * 60) * 100));
  b.addEventListener('click', goalOpenStats);
  return b;
}
function goalStripInto(host) {
  goalStripEl = goalStrip();
  if (goalStripEl) host.appendChild(goalStripEl);
}
// на месте, не перерисовывая полку: полоска — первая на полке (renderLibrary)
function goalStripRefresh() {
  if (!onShelf) return;
  const было = goalStripEl && goalStripEl.isConnected ? goalStripEl : null;
  goalStripEl = goalStrip();
  if (было && goalStripEl) было.replaceWith(goalStripEl);
  else if (было) было.remove();
  else if (goalStripEl) stream.prepend(goalStripEl);
}

/* В окне статистики: цель, сегодня, серия и последние 7 дней столбиками. */
const GOAL_WD = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
function goalStatsInto(box) {
  const цель = goalMin();
  if (!цель) return;
  if (goalTimer) goalTick();   // окно открыли посреди чтения — показать и последние секунды
  const g = goalRead();
  const сегодня = localDay(new Date());
  const сек = g.d[сегодня] || 0;
  const n = goalStreak(g);
  const sec = document.createElement('section');
  sec.className = 'goal-stats';
  const строка = (k, v) => {
    const row = document.createElement('div');
    row.className = 'stat-row';
    const key = document.createElement('span');
    key.textContent = k;
    const val = document.createElement('b');
    val.textContent = v;
    row.append(key, val);
    sec.appendChild(row);
  };
  строка('Цель на день', `${цель} мин`);
  строка('Сегодня', сек >= цель * 60 ? `${Math.floor(сек / 60)} мин · выполнена` : `${Math.floor(сек / 60)} из ${цель} мин`);
  строка('Цель выполнена подряд', `${n} ${plural(n, 'день', 'дня', 'дней')}`);
  // неделя: столбик — минуты дня, пунктир — уровень цели
  const дни = [];
  for (let i = 6; i >= 0; i--) {
    const x = new Date();
    x.setDate(x.getDate() - i);
    const k = localDay(x);
    дни.push({ k, wd: GOAL_WD[x.getDay()], сек: g.d[k] || 0, ok: goalMet(g, k), сегодня: i === 0 });
  }
  const потолок = Math.max(цель * 60, ...дни.map(d => d.сек)) * 1.1;   // запас сверху: пунктир цели не прилипает к краю
  const week = document.createElement('div');
  week.className = 'goal-week';
  week.style.setProperty('--gw-goal', (цель * 60 / потолок * 100).toFixed(1) + '%');
  week.setAttribute('role', 'img');
  week.setAttribute('aria-label', 'Последние 7 дней: ' + дни.map(d => `${d.wd} ${Math.floor(d.сек / 60)} мин`).join(', '));
  for (const d of дни) {
    const col = document.createElement('div');
    col.className = 'gw-day' + (d.ok ? ' ok' : '') + (d.сегодня ? ' today' : '');
    const мин = document.createElement('span');
    мин.className = 'gw-n';
    мин.textContent = d.сек >= 60 ? String(Math.floor(d.сек / 60)) : '';
    const bar = document.createElement('span');
    bar.className = 'gw-col';
    const fill = document.createElement('i');
    fill.style.height = (d.сек / потолок * 100).toFixed(1) + '%';
    bar.appendChild(fill);
    const wd = document.createElement('span');
    wd.className = 'gw-wd';
    wd.textContent = d.wd;
    col.append(мин, bar, wd);
    week.appendChild(col);
  }
  sec.appendChild(week);
  const всего = Math.floor(дни.reduce((s, d) => s + d.сек, 0) / 60);
  const сделано = дни.filter(d => d.ok).length;
  const итог = document.createElement('p');
  итог.className = 'stat-note goal-note';
  итог.textContent = `За 7 дней — ${всего} мин, цель выполнена ${сделано} из 7 дней. `
    + 'Считается время, пока открыт текст и вы его читаете — листаете, касаетесь экрана; '
    + 'полторы минуты без действий — счёт замирает.';
  sec.appendChild(итог);
  box.appendChild(sec);
}

// резервная копия: журнал — полем goalLog рядом с настройками (в самих settings его нет)
function goalBackup(s) {
  if (goalTimer) goalTick();
  const g = goalRead();
  if (!Object.keys(g.d).length && !Object.keys(g.ok).length) return s;
  return Object.assign({}, s, { goalLog: { d: g.d, ok: g.ok } });
}
function goalRestore(data) {
  const log = data.goalLog;
  delete data.goalLog;   // в settings журналу не место
  if (!log || typeof log !== 'object') return;
  const g = goalRead();
  const день = k => /^\d{4}-\d\d-\d\d$/.test(k);
  for (const [k, v] of Object.entries(log.d || {})) if (день(k) && Number(v) > 0) g.d[k] = Math.max(g.d[k] || 0, Math.round(Number(v)));
  for (const [k, v] of Object.entries(log.ok || {})) if (день(k) && GOAL_CHOICES.includes(Number(v))) g.ok[k] = Math.max(g.ok[k] || 0, Number(v));
  goalWrite(g);
}

$('#set-goal').addEventListener('change', e => {
  settings.dailyGoal = Number(e.target.value) || 0;
  saveSettings();
  goalChanged();
});

// с проверкой узла: при старой разметке из кеша его нет (см. bindSelAction)
if ($('#set-sent')) $('#set-sent').addEventListener('change', e => {
  settings.parallelBy = e.target.value;
  saveSettings();
  applySentences();
  updateActive();
});
if ($('#set-wordtap')) $('#set-wordtap').addEventListener('change', e => {
  settings.wordTap = e.target.value;
  saveSettings();
  if (settings.wordTap === 'off') closeGlossPop();
});

$('#set-export').addEventListener('click', exportSettings);
$('#set-import-btn').addEventListener('click', () => $('#set-import').click());
$('#set-import').addEventListener('change', e => {
  const file = e.target.files[0];
  if (file) importSettings(file);
  e.target.value = '';
});

/* ===== прочие обработчики ===== */
/* системная «назад» (мобайл) закрывает открытую панель, а не уходит из книги:
   при открытии панели кладём в историю маркер; popstate с маркером = закрыть панель */
let overlayMark = false;   // наш маркер лежит в истории
let suppressPop = false;   // свой history.back() при закрытии из UI — съесть без route()
function openOverlay(el) {
  restoreOwn(el);   // чужое (автозаполнение без события) — прочь, см. guardAutofill
  el.hidden = false;
  if (!overlayMark) { overlayMark = true; flushShelfUrl(); history.pushState({ overlay: true }, ''); }
}
// вызвать после закрытия панели из UI (Esc, тап мимо, выбор пункта) — убрать маркер
let backDone = null;       // обещание: наш history.back() отработал (popstate пришёл)
let backResolve = null;
function consumeOverlayMark() {
  if (overlayMark && !anyPopupOpen()) {
    overlayMark = false; suppressPop = true;
    // запасной таймер: если popstate не придёт вовсе, ждущие прокрутки не должны зависнуть
    backDone = new Promise(res => { backResolve = res; setTimeout(res, 500); });
    history.back();
  }
}
/* Дождаться, пока отработает наш history.back(). Нужно тому, кто закрыл панель и сразу
   прокручивает к месту В ТОМ ЖЕ потоке (раздел статьи из оглавления, пометка, попадание
   поиска): шаг назад по истории происходит чуть позже и обрывает начатую плавную
   прокрутку — страница замирала на полпути или не двигалась вовсе, через раз. Пока
   переход означал перерисовку главы, этого не было видно. */
async function settleBack() {
  const p = backDone;
  if (!p) return;
  await p;
  if (backDone === p) backDone = null;
}
$('#btn-toc').addEventListener('click', () => {
  if (!document.body.classList.contains('toc-ready')) return;   // запись ещё грузится: оглавление было бы от прежней
  openOverlay($('#toc'));
  fillPageRanges();
});
// название раздела в шапке — тоже вход в оглавление: его видно, а значок среди семи других легко не заметить
$('#chapter-title').addEventListener('click', () => {
  if (!book || !document.body.classList.contains('toc-ready')) return;
  openOverlay($('#toc'));
  fillPageRanges();
});
/* Высота шапки — в переменную --topbar-h. На узком экране в чтении шапка в две строки
   (значки и название раздела), а при крупном шрифте в браузере или лишнем значке — и в три.
   Отступ текста и цели переходов (style.css) берут высоту отсюда, а не из подогнанного
   числа: иначе начало текста и найденный абзац уходят под шапку.
   Наблюдатель сообщает о новой высоте только к следующему кадру, а прокрутка к сохранённому
   месту идёт сразу за сменой экрана — поэтому при смене экрана (полка ↔ чтение) меряем сами. */
function syncTopbar() {
  document.documentElement.style.setProperty('--topbar-h', $('#topbar').offsetHeight + 'px');
}
if (window.ResizeObserver) new ResizeObserver(syncTopbar).observe($('#topbar'));
window.addEventListener('resize', syncTopbar);
syncTopbar();

/* ===== автозаполнение браузера — не в наши поля =====
   Браузер, сохранивший для сайта почту (её вводят при входе), сам подставляет её в текстовое
   поле, которое сочтёт «логином», — в том числе в скрытое. Первым пострадало поле поиска на
   полке (полка «пустела», см. renderLibrary), 15.11.2026 — фильтр оглавления: Edge на
   телефоне вписал туда почту, и вместо разделов читатель видел «Глав по запросу "почта" нет»,
   причём у статьи фильтр скрыт, и стереть его было нечем.

   Правило одно на все свои поля: у поля есть СВОЁ значение — то, что набрал читатель, пока
   поле было в фокусе, или положил сам код. Событие ввода в поле без фокуса пришло не от
   читателя: возвращаем своё значение и до обработчиков событие не пускаем. Читатель вводит
   только в поле с фокусом (клавиатура, вставка, голос, выбор из списка).

   ⚠ Судим только `input`, не `change`. `change` приходит, когда читатель УХОДИТ из поля, и
   фокуса на поле в этот миг уже нет (document.activeElement — body). Первая версия мерила
   оба события одной меркой и стирала набранное при первом касании мимо поля: запрос поиска,
   теги пометки, название промпта, модель. Поймано проверкой до выкладки, см. CHANGELOG. */
const valueProp = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
const ownValue = new WeakMap();   // поле → своё значение
let foreignFill = null;           // поле, куда только что писал браузер: его `change` тоже не наш
function guardAutofill(input) {
  if (!(input instanceof HTMLInputElement) || ownValue.has(input)) return;
  input.setAttribute('autocomplete', 'off');
  ownValue.set(input, input.value);
  /* Код кладёт значение присваиванием (`поле.value = …`) — запоминаем и его как своё.
     Браузер пишет в поле мимо этого сеттера, поэтому подстановку с набором не спутать. */
  Object.defineProperty(input, 'value', {
    configurable: true,
    get() { return valueProp.get.call(this); },
    set(v) { valueProp.set.call(this, v); ownValue.set(this, valueProp.get.call(this)); },
  });
}
/* На захвате у документа: раньше обработчиков самого поля, в каком бы порядке их ни вешали
   (старые браузеры зовут слушателей цели по порядку регистрации, не глядя на захват). */
document.addEventListener('input', e => {
  const el = e.target;
  if (!ownValue.has(el)) return;
  const сейчас = valueProp.get.call(el);
  // пустое значение — не подстановка: это читатель стёр поле (крестик у поля поиска)
  if (document.activeElement === el || !сейчас) { ownValue.set(el, сейчас); return; }
  valueProp.set.call(el, ownValue.get(el));
  e.stopImmediatePropagation();
  foreignFill = el;
  setTimeout(() => { if (foreignFill === el) foreignFill = null; }, 0);
}, true);
// вслед за подстановкой браузер шлёт и `change` (в том же такте) — он тоже не от читателя
document.addEventListener('change', e => {
  if (e.target === foreignFill) e.stopImmediatePropagation();
}, true);
/* Браузер умеет заполнить поле и молча, без события. Поэтому, показывая панель, приводим её
   поля к своему значению (зовёт openOverlay). */
function restoreOwn(root) {
  for (const el of root.querySelectorAll('input')) {
    if (ownValue.has(el) && document.activeElement !== el && valueProp.get.call(el) !== ownValue.get(el))
      valueProp.set.call(el, ownValue.get(el));
  }
}
/* #acc-email здесь нет намеренно: это и есть поле входа, почту в него браузер подставляет
   по делу. Поле поиска на полке создаётся по нажатию и защищается там же (renderLibrary). */
['#toc-filter', '#search-input', '#clips-q', '#mark-tags', '#mt-prompt-name', '#mt-model', '#mt-key'].forEach(sel => guardAutofill($(sel)));

if ($('#toc-filter')) {
  let tocTimer = null;
  $('#toc-filter').addEventListener('input', e => {
    tocQuery = e.target.value.trim();
    clearTimeout(tocTimer);
    tocTimer = setTimeout(() => { renderTocList(); fillPageRanges(); }, 100);
  });
}
$('#btn-settings').addEventListener('click', () => { openOverlay($('#settings')); });
document.querySelectorAll('.overlay').forEach(ov => {
  ov.addEventListener('click', e => { if (e.target === ov) { ov.hidden = true; consumeOverlayMark(); } });
});
$('#btn-vis').addEventListener('click', () => { if (book) cycleVisibility(); });
$('#btn-prev').addEventListener('click', () => { const p = book && nextReadable(chapterIndex, -1); if (p >= 0) loadChapter(p); });
$('#btn-next').addEventListener('click', () => { const n = book && nextReadable(chapterIndex, 1); if (n >= 0) loadChapter(n); });
$('#page-indicator').addEventListener('click', () => {
  const p = $('#page-popover');
  p.hidden = !p.hidden;
  if (!p.hidden) $('#page-input').focus();
});
$('#page-form').addEventListener('submit', e => {
  e.preventDefault();
  const n = Number($('#page-input').value);
  $('#page-popover').hidden = true;
  if (n >= 1) gotoPage(n);
});

/* ===== клавиатура: стрелки — главы, Esc — закрыть ===== */
function anyPopupOpen() {
  return [...document.querySelectorAll('.overlay')].some(o => !o.hidden) || !$('#comic').hidden || !$('#razbor').hidden || !$('#term-pop').hidden ||
    !$('#img-overlay').hidden || !$('#page-popover').hidden || !$('#clips-menu').hidden;
}
function closeTopPopup() {
  if ($('#gl-pop') && !$('#gl-pop').hidden) { closeGlossPop(); return true; }
  if (!$('#term-pop').hidden) { closeTermPop(); return true; }
  if (!$('#razbor').hidden) { closeRazbor(false); return true; }
  if (!$('#comic').hidden) { closeComic(false); return true; }
  if (!$('#img-overlay').hidden) { $('#img-overlay').hidden = true; return true; }
  if (!$('#page-popover').hidden) { $('#page-popover').hidden = true; return true; }
  if (hideClipsMenu()) return true;
  let closed = false;
  document.querySelectorAll('.overlay').forEach(ov => { if (!ov.hidden) { ov.hidden = true; closed = true; } });
  return closed;
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (closeTopPopup()) { consumeOverlayMark(); return; }
    if (mtModeOn()) setMtMode(false);
    return;
  }
  const tag = (e.target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (document.body.dataset.view !== 'reading' || !book || singlePage || anyPopupOpen()) return;
  if (e.key === 'ArrowRight') {
    const n = nextReadable(chapterIndex, 1); if (n >= 0) { loadChapter(n); e.preventDefault(); }
  } else if (e.key === 'ArrowLeft') {
    const p = nextReadable(chapterIndex, -1); if (p >= 0) { loadChapter(p); e.preventDefault(); }
  }
});

/* ===== свайп влево/вправо — смена глав (тач) =====
 * Внутри блока со своей горизонтальной прокруткой (таблица, блок формул) жест сперва
 * принадлежит блоку: пока таблице есть куда ехать, главы не листаются. Дошли до края —
 * следующий свайп уже меняет главу. Полностью запретить нельзя: глава «Сводная таблица»
 * почти целиком одна таблица, и из неё было бы не выйти. */
function scrollerAt(node) {
  for (let el = node instanceof Element ? node : null; el && el !== document.body; el = el.parentElement) {
    if (el.scrollWidth <= el.clientWidth + 1) continue;
    const ox = getComputedStyle(el).overflowX;
    if (ox === 'auto' || ox === 'scroll') return el;
  }
  return null;
}
// сколько осталось прокрутки в каждую сторону; в RTL scrollLeft отрицателен
function scrollRoom(el) {
  const max = el.scrollWidth - el.clientWidth;
  const fromStart = el.scrollLeft >= 0 ? el.scrollLeft : max + el.scrollLeft;
  return { left: fromStart, right: max - fromStart };
}

let swipeX = null, swipeY = null, swipeT = 0, swipeRoom = null;
document.addEventListener('touchstart', e => {
  if (e.touches.length !== 1) { swipeX = null; return; }
  // листалка: жест целиком её — даже на последнем кадре главу не перелистываем
  if (e.target.closest && e.target.closest('.slides')) { swipeX = null; return; }
  swipeX = e.touches[0].clientX;
  swipeY = e.touches[0].clientY;
  swipeT = Date.now();
  // запас меряем в НАЧАЛЕ жеста: тот же свайп, что прокрутил таблицу, не должен ещё и
  // пролистнуть главу, даже если к концу жеста таблица доехала до упора
  const sc = scrollerAt(e.target);
  swipeRoom = sc ? scrollRoom(sc) : null;
}, { passive: true });
document.addEventListener('touchend', e => {
  if (swipeX == null) return;
  const t = e.changedTouches[0];
  const dx = t.clientX - swipeX, dy = t.clientY - swipeY, dt = Date.now() - swipeT;
  const room = swipeRoom;
  swipeX = null; swipeRoom = null;
  if (document.body.dataset.view !== 'reading' || !book || singlePage || anyPopupOpen()) return;
  if (dt > 600 || Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 2) return; // не горизонтальный свайп
  // палец влево — содержимое едет влево, значит прокрутка вправо; и наоборот
  if (room && (dx < 0 ? room.right : room.left) > 1) return;
  if (dx < 0) { const n = nextReadable(chapterIndex, 1); if (n >= 0) loadChapter(n); }
  else { const p = nextReadable(chapterIndex, -1); if (p >= 0) loadChapter(p); }
}, { passive: true });

/* ===== поиск по книге ===== */
// диакритика/татвиль арабского — убираем при поиске
const AR_DIACRITICS = /[ؐ-ًؚ-ٰٟۖ-ۜ۟-۪ۨ-ۭـ]/;
const AR_FOLD = { 'آ': 'ا', 'أ': 'ا', 'إ': 'ا', 'ى': 'ي', 'ئ': 'ي', 'ؤ': 'و', 'ة': 'ه' };
function foldChar(ch) {
  if (AR_FOLD[ch]) return AR_FOLD[ch];
  return ch.toLowerCase().replace('ё', 'е');
}
/* Свёртка буквы — чистая функция, а текста в библиотеке мегабайты: ответ на каждую букву
   запоминаем. И огласовку ищем регулярным выражением только там, где она возможна: весь
   набор AR_DIACRITICS лежит в U+0610…U+06ED, русской и английской букве проверка не нужна. */
const свёрнуто = new Map();
function fold(ch) {
  let f = свёрнуто.get(ch);
  if (f === undefined) { f = foldChar(ch); свёрнуто.set(ch, f); }
  return f;
}
const выкинуть = ch => { const c = ch.charCodeAt(0); return c >= 0x0610 && c <= 0x06ED && AR_DIACRITICS.test(ch); };

// нормализованная строка + карта: норм-индекс → исходный индекс (для сниппета)
function normalizeWithMap(str) {
  let norm = '';
  const map = [];
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (выкинуть(ch)) continue; // огласовки/татвиль выкидываем
    const f = fold(ch);
    norm += f;
    // свёртка изредка даёт два знака вместо одного («İ» → «i» с точкой): карта обязана
    // оставаться той же длины, что и строка, иначе смещения уедут до конца сектора
    for (let k = 0; k < f.length; k++) map.push(i);
  }
  return { norm, map };
}
/* То же без карты. Обязана давать РОВНО ту же строку, что normalizeWithMap: поиск сравнивает
   по этой, а смещения найденного переводит картой той. Карта — массив на каждый знак текста;
   держать её для всей библиотеки нельзя, поэтому её строят только найденному сектору. */
function normalize(str) {
  let norm = '';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (!выкинуть(ch)) norm += fold(ch);
  }
  return norm;
}

// ── оценка совпадения ─────────────────────────────────────────────────────
// Раньше искали подстроку: запрос «الرضا بالكفر» не находил место, где между
// словами стоит номер сноски или вводное слово, — а в изданных текстах это
// сплошь и рядом. Теперь ищем слова и оцениваем, насколько кучно они легли:
// точная фраза > по порядку и рядом > рядом в любом порядке > большинство слов.
// Порядок надбавок взят у البحث الإجمالي Шамили.
const СЛОВО = /[\p{L}\p{N}]+/gu;
const РЯДОМ = 8;                                   // слов между крайними — ещё «рядом»
const ВЕС = { фраза: 8, порядок: 4, рядом: 2, вместе: 1.5, часть: 1 };

function токены(норм) {
  const из = [];
  for (const m of норм.matchAll(СЛОВО)) из.push({ w: m[0], от: m.index, до: m.index + m[0].length });
  return из;
}

// Слово запроса засчитывается и как часть слова текста — так вело себя
// прежнее подстрочное сравнение, и терять эту широту не хочется.
// Для одно-двухбуквенных требуем точного совпадения, иначе «من» найдётся везде.
const подходит = (слово, что) => что === слово || (слово.length >= 3 && что.includes(слово));

function местаСлов(тк, запрос) {
  return запрос.map(с => {
    const где = [];
    for (let i = 0; i < тк.length; i++) if (подходит(с, тк[i].w)) где.push(i);
    return где;
  });
}

/** Кратчайший отрезок, где слова идут по порядку. null — такого нет. */
function поПорядку(места) {
  let лучший = null;
  for (const начало of места[0]) {
    let текущий = начало;
    let ладно = true;
    for (let k = 1; k < места.length; k++) {
      const дальше = места[k].find(i => i > текущий);
      if (дальше === undefined) { ладно = false; break; }
      текущий = дальше;
    }
    if (ладно && (!лучший || текущий - начало < лучший.до - лучший.от))
      лучший = { от: начало, до: текущий };
  }
  return лучший;
}

/** Кратчайший отрезок, где встречаются все слова — порядок неважен. */
function вЛюбомПорядке(места) {
  const все = [];
  места.forEach((где, k) => где.forEach(i => все.push({ i, k })));
  все.sort((a, b) => a.i - b.i);
  const счёт = new Map();
  let лучший = null, левый = 0, разных = 0;
  for (let правый = 0; правый < все.length; правый++) {
    const k = все[правый].k;
    счёт.set(k, (счёт.get(k) || 0) + 1);
    if (счёт.get(k) === 1) разных++;
    while (разных === места.length) {
      const ширина = все[правый].i - все[левый].i;
      if (!лучший || ширина < лучший.до - лучший.от)
        лучший = { от: все[левый].i, до: все[правый].i };
      const ушёл = все[левый].k;
      счёт.set(ушёл, счёт.get(ушёл) - 1);
      if (счёт.get(ушёл) === 0) разных--;
      левый++;
    }
  }
  return лучший;
}

/** Одно слово для подсветки у слабых совпадений: самое длинное из найденных. */
function якорноеСлово(тк, места, запрос) {
  let лучшее = null;
  места.forEach((где, k) => {
    if (!где.length) return;
    if (!лучшее || запрос[k].length > запрос[лучшее.k].length) лучшее = { k, i: где[0] };
  });
  const т = тк[лучшее.i];
  return { от: т.от, до: т.до };
}

/**
 * Насколько текст отвечает запросу. Возвращает {вес, от, до} в координатах
 * нормализованной строки либо null, если совпадения нет.
 */
function оценить(норм, запрос) {
  const тк = токены(норм);
  if (!тк.length) return null;
  const места = местаСлов(тк, запрос);
  const найдено = места.filter(где => где.length).length;
  if (!найдено) return null;

  const отрезок = (от, до) => ({ от: тк[от].от, до: тк[до].до });
  let вес, границы;

  if (найдено < запрос.length) {
    // не все слова — годится, только если нашлась хотя бы половина
    if (найдено * 2 < запрос.length) return null;
    const первое = места.findIndex(где => где.length);
    const последнее = места.length - 1 - [...места].reverse().findIndex(где => где.length);
    вес = ВЕС.часть;
    const хвост = места[последнее];   // не .at(-1): его нет в Safari до iOS 15.4
    границы = отрезок(места[первое][0], хвост[хвост.length - 1]);
  } else {
    const порядком = поПорядку(места);
    const любым = вЛюбомПорядке(места);
    const запас = запрос.length - 1;
    if (порядком && порядком.до - порядком.от === запас) вес = ВЕС.фраза;
    else if (порядком && порядком.до - порядком.от <= запас + РЯДОМ) вес = ВЕС.порядок;
    else if (любым && любым.до - любым.от <= запас + РЯДОМ) вес = ВЕС.рядом;
    else вес = ВЕС.вместе;
    границы = отрезок(...(порядком && вес !== ВЕС.рядом
      ? [порядком.от, порядком.до] : [любым.от, любым.до]));
  }

  // Когда слова разбросаны по всему сектору, подсвечивать промежуток от первого
  // до последнего бессмысленно — красится весь абзац. Показываем одно слово:
  // самое длинное из найденных, оно же обычно самое содержательное.
  if (вес <= ВЕС.вместе) границы = якорноеСлово(тк, места, запрос);

  // что чаще повторяется — то выше; логарифм, чтобы длинный сектор не побеждал сам собой
  const всего = места.reduce((с, где) => с + где.length, 0);
  return { вес: вес * (1 + Math.log2(1 + всего) / 4), от: границы.от, до: границы.до };
}

let searchSeq = 0;
let searchOpened = { q: '', groups: new Set() };   // какие группы названий раскрыты («Ещё N») по этому запросу
let pendingHit = null; // { ci, id, lang, start, end } — подсветить после перехода

function jumpToHit(r) {
  $('#search').hidden = true;
  consumeOverlayMark();
  if (r.bookId && r.bookId !== bookId) { // попадание в другой книге — открываем её
    const entry = library.find(e => e.id === r.bookId);
    if (entry) {
      // адрес кладём ПОСЛЕ того, как отработает шаг назад от закрытой панели поиска: иначе
      // этот шаг съедал только что положенный адрес, и в строке оставалась полка
      settleBack().then(() => {
        navPush('?book=' + encodeURIComponent(entry.id));
        openBook(entry, { hit: r });
      });
      return;
    }
  }
  pendingHit = r;
  if (inStream().includes(r.ci) && (!singlePage || articleShown === bookId)) settleBack().then(applyPendingHit);
  else loadChapter(r.ci, r.id);
}

/* Смещения из данных главы → смещения в показанном тексте. В статье номера сносок в тексте
   заменены сквозными (numberFootnotes) и бывают длиннее исходных: «3» стало «12». Поиск
   считает место попадания по данным, а красим мы показанное — без поправки подсветка
   съезжала бы на знак за каждую такую сноску перед попаданием. */
function shownOffsets(member, start, end) {
  if (!fnShown) return [start, end];
  let s = start, e = end, сдвиг = 0;
  const до = document.createRange();
  for (const ref of member.querySelectorAll('.fnref')) {
    const было = ref.dataset.fn || '', стало = ref.textContent;
    if (было.length === стало.length) continue;
    до.selectNodeContents(member);
    до.setEndBefore(ref);
    const конецСсылки = до.toString().length - сдвиг + было.length;   // в исходном тексте
    const d = стало.length - было.length;
    if (конецСсылки <= start) s += d;
    if (конецСсылки <= end) e += d;
    сдвиг += d;
  }
  return [s, e];
}

/* Попадание посчитано по поисковому файлу, а он мог отстать от текста главы (правка без
   пересборки файла). Сверяем сектор с тем, что реально загружено: совпал — смещения верны;
   не совпал — пересчитываем их по живому тексту, а поисковый файл этой книги больше не
   берём (до перезапуска читаем её по главам). Вернёт null, если в живом тексте запрос уже
   не находится: тогда сектор только подсветится целиком. */
function hitOffsets(r) {
  const d = chapterData(r.ci);
  const pair = d && d.pairs.find(p => p.id === r.id && p[r.lang] != null && (!p.lang || p.lang === r.lang));
  if (!pair || !r.q || typeof r.text !== 'string') return [r.start, r.end];
  const живой = htmlPlain(pair[r.lang]);
  if (живой === r.text) return [r.start, r.end];
  const чья = r.bookId || bookId;
  searchStale.add(чья);
  searchBooks.delete(чья);
  const { norm, map } = normalizeWithMap(живой);
  const оценка = оценить(norm, r.q);
  return оценка ? [map[оценка.от], map[оценка.до - 1] + 1] : null;
}

// подсветить найденный фрагмент в нужном члене пары; раскрыть язык, если скрыт
function applyPendingHit() {
  const r = pendingHit;
  pendingHit = null;
  stream.querySelectorAll('mark.search-hit').forEach(unwrap);
  if (!r || !inStream().includes(r.ci)) return;
  const pairEl = pairAt(r.ci, r.id + '@' + r.lang) || pairAt(r.ci, r.id); // сноски пер-язычные → id@lang
  if (!pairEl) return;
  pairEl.classList.remove('fn-hidden'); // если это сноска скрытого языка — раскроем под подсветку
  const vl = visibleLang();
  if (vl !== 'both' && vl !== r.lang) pairEl.classList.add('peek');
  const member = pairEl.querySelector(`.member.lang-${r.lang}`);
  const места = member ? hitOffsets(r) : null;
  if (места) highlightRange(member, ...shownOffsets(member, ...места));
  pairEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  flash(pairEl);
}

function unwrap(el) {
  const parent = el.parentNode;
  while (el.firstChild) parent.insertBefore(el.firstChild, el);
  parent.removeChild(el);
  parent.normalize();
}

// обернуть текстовый диапазон [start,end) (по textContent корня) в <mark class=cls>
function highlightRange(root, start, end, cls = 'search-hit', data) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let pos = 0, startNode = null, startOff = 0, endNode = null, endOff = 0, n;
  while ((n = walker.nextNode())) {
    const len = n.nodeValue.length;
    if (startNode === null && pos + len > start) { startNode = n; startOff = start - pos; }
    if (pos + len >= end) { endNode = n; endOff = end - pos; break; }
    pos += len;
  }
  if (!startNode || !endNode) return false;
  try {
    const range = document.createRange();
    range.setStart(startNode, startOff);
    range.setEnd(endNode, endOff);
    const mark = document.createElement('mark');
    mark.className = cls;
    if (data) Object.assign(mark.dataset, data);
    range.surroundContents(mark); // бросает, если диапазон пересекает границы элементов
    return true;
  } catch {
    /* Диапазон пересёк границу разметки — сноску, <b> или обёртку слова
       подстрочника. Раньше здесь было `return false`, то есть выделение молча
       не рисовалось вовсе; невидимая пометка хуже, чем нарисованная кусками,
       поэтому падаем в покраску по кускам текстовых узлов. */
    return paintParts(root, start, end, cls, data) > 0;
  }
}

/* ===== поиск: внутри книги или по всей библиотеке =====
 *
 * Текст книги для поиска — один файл search.json (собирает tools/gen-search.js; формат и
 * сборка — в parser.js, searchIndex). Раньше поиск по библиотеке скачивал и разбирал все
 * главы всех книг: ~240 запросов и около 20 секунд на первом поиске, а каждый следующий
 * заново приводил весь текст к виду для сравнения. Теперь:
 *   — книга приходит одним запросом и дальше лежит в кеше воркера;
 *   — приведённый к виду для сравнения текст запоминается (`n`), а не строится на каждый поиск;
 *   — сектор, где нет слов запроса, отсеивается сравнением подстроки, без разбора на слова, —
 *     поэтому поиск успевает за набором и идёт по мере ввода;
 *   — выдача показывается по мере прихода книг: одна застрявшая не держит остальные.
 * Нет файла или он собран по другому тексту — собираем то же самое на месте из глав, тем же
 * кодом: медленно, но верно.
 */
const searchBooks = new Map();   // id → Promise<{ langs, rtl, ch: [{ i, t, p, n }] }>
const searchStale = new Set();   // книги, чей поисковый файл оказался старее текста: их читаем по главам
const searchFailed = new Set();  // книги, которые не загрузились: в них не искали
const SEARCH_RETRY_AFTER = 20000;

const searchBase = entry => (entry.base.endsWith('/') ? entry.base : entry.base + '/');
const негоден = почему => Object.assign(new Error(почему), { нетФайла: true });

async function searchFromFile(entry) {
  if (searchStale.has(entry.id)) throw негоден('stale search file');
  const текст = await fetchBookText(searchBase(entry) + 'search.json', entry.private === true);
  let d;
  try { d = JSON.parse(текст); } catch { throw негоден('bad search file'); }
  if (!d || d.v !== 1 || !Array.isArray(d.langs) || !Array.isArray(d.ch)) throw негоден('bad search file');
  /* Файл собран по этому тексту? Он производный и может отстать: текст поправили или
     главу добавили (например, из Вычитки), а файл не пересобрали. Отставший файл хуже
     отсутствующего — новой главы в нём нет вовсе, а подсветка старых ложится мимо. Дешёвая
     сверка: число глав и слов в файле (`c`) против того же в реестре (`counts`); оба
     считает один код, contract.js. Не сошлось — читаем книгу по главам. Правку, не
     меняющую числа, ловит hitOffsets при переходе к найденному. */
  if (d.c && entry.counts && (d.c.chapters !== entry.counts.chapters || d.c.words !== entry.counts.words)) {
    throw негоден('stale search file');
  }
  if (!Array.isArray(d.rtl)) d.rtl = [];
  return d;
}

// запасной путь: главы по одной (языки главы — разом), итог тот же, что лежал бы в файле
async function searchFromChapters(entry) {
  const b = searchBase(entry), приватная = entry.private === true;
  const m = JSON.parse(await fetchBookText(b + 'book.json', приватная));
  if (!Array.isArray(m.languages) || !Array.isArray(m.chapters)) throw new Error('bad manifest');
  const texts = {};
  for (const гл of m.chapters) {
    if (!гл || !гл.file) continue;
    const по = {};
    await Promise.all(m.languages.map(async lang => {
      // приватная книга ищется тоже — через подписанный URL, иначе она молча выпадет из поиска;
      // нет файла для языка — глава односторонняя, это не ошибка
      try { по[lang] = await fetchBookText(`${b}${lang}/${гл.file}`, приватная); } catch { по[lang] = ''; }
    }));
    texts[гл.file] = по;
  }
  return searchIndex(m, texts);
}

function searchBook(entry) {
  if (!searchBooks.has(entry.id)) {
    const p = searchFromFile(entry).catch(err => {
      /* По главам идём, только когда файла нет или он негоден. Сервер отказал (429, 5xx),
         не ответил или молчит — НЕ идём: это десятки запросов на книгу, больной сервер они
         добьют, а хостинг за такую очередь закрывает читателю адрес. У непубличной книги
         из бакета ошибки своего вида, и файла там обычно нет — ей запасной путь всегда. */
      if ((err && (err.нетФайла || err.status === 404)) || entry.private === true) return searchFromChapters(entry);
      throw err;
    });
    p.then(() => searchFailed.delete(entry.id), () => {
      searchFailed.add(entry.id);
      // не повторяем на каждую букву: следующая попытка — не раньше, чем через паузу
      setTimeout(() => { if (searchBooks.get(entry.id) === p) searchBooks.delete(entry.id); }, SEARCH_RETRY_AFTER);
    });
    searchBooks.set(entry.id, p);
  }
  return searchBooks.get(entry.id);
}

/* Тексты нужных книг. Разом тянем не больше SEARCH_POOL: очередь из десятков запросов
   хостинг принимает за атаку. `onBook(k, данные|null)` зовётся по мере прихода каждой. */
const SEARCH_POOL = 4;
async function loadSearchBooks(entries, onBook) {
  let next = 0;
  const worker = async () => {
    while (next < entries.length) {
      const k = next++;
      let d = null;
      try { d = await searchBook(entries[k]); } catch { d = null; }
      if (onBook) onBook(k, d);
    }
  };
  await Promise.all(Array.from({ length: Math.min(SEARCH_POOL, entries.length) }, worker));
}

let searchScopeMode = 'library'; // 'book' | 'library'
// черновик — запись без текста: искать в ней нечего
const searchEntries = () => (searchScopeMode === 'library' || !bookId
  ? library.filter(e => !e.draft)
  : library.filter(e => e.id === bookId));
/* Заранее, пока читатель набирает запрос, тянем тексты — но только пока библиотека
   невелика: на сотнях книг это были бы сотни мегабайт ради поиска, которого может и не быть.
   Тогда тексты приедут по первому запросу. */
const SEARCH_WARM_MAX = 40;
function setSearchScope(mode) {
  searchScopeMode = mode;
  $('#search-scope').querySelectorAll('.chip').forEach(c => c.classList.toggle('active', c.dataset.scope === mode));
  $('#search-input').placeholder = mode === 'library' ? 'Поиск по всей библиотеке…' : 'Поиск по книге…';
  const нужные = searchEntries();
  if (нужные.length <= SEARCH_WARM_MAX) loadSearchBooks(нужные);   // не ждём
}

const SEARCH_CAP = 300;        // сколько показываем
const SEARCH_SCAN = 2000;      // сколько собираем, прежде чем ранжировать

/* Пройти по уже загруженным книгам. `books[k]`: данные — искали; null — не загрузилась;
   undefined — ещё едет. */
function scanBooks(entries, books, запрос) {
  const нужно = Math.ceil(запрос.length / 2);   // меньше половины слов запроса — оценить() откажет
  const results = [];
  let capped = false;
  scan:
  for (let k = 0; k < entries.length; k++) {
    const d = books[k], entry = entries[k];
    if (!d) continue;
    const bookTitle = entryLabel(entry), kind = kindLabel(entry);
    for (const гл of d.ch) {
      // текст, приведённый к виду для сравнения, — один раз на главу, а не на каждый поиск
      if (!гл.n) гл.n = гл.p.map(row => row.map((t, j) => (j && t ? normalize(t) : null)));
      for (let r = 0; r < гл.p.length; r++) {
        const row = гл.p[r], норм = гл.n[r];
        for (let j = 1; j < row.length; j++) {
          const n = норм[j];
          if (!n) continue;
          /* Дешёвый отсев. Слово запроса засчитывается и как часть слова текста (см.
             `подходит`), значит, без подстроки совпадения нет — такой сектор на слова не
             разбираем. Это и даёт скорость: разбор на слова идёт по единицам секторов. */
          let есть = 0;
          for (const с of запрос) if (n.includes(с)) есть++;
          if (есть < нужно) continue;
          const оценка = оценить(n, запрос);
          if (!оценка) continue;
          const text = row[j], lang = d.langs[j - 1];
          const { map } = normalizeWithMap(text);   // карта смещений — только найденному
          results.push({
            bookId: entry.id, bookTitle, kind,
            ci: гл.i, chTitle: гл.t,
            id: row[0], lang, rtl: d.rtl.includes(lang),
            text, q: запрос, вес: оценка.вес,
            start: map[оценка.от], end: map[оценка.до - 1] + 1,
          });
          if (results.length >= SEARCH_SCAN) { capped = true; break scan; }
        }
      }
    }
  }
  // сверху то, что ближе к запросу: сперва точная фраза, потом рядом, потом врозь
  results.sort((a, b) => b.вес - a.вес);
  return { results, capped };
}

/* Один поиск: сначала названия, потом текст. Ищут обычно вещь («книга про намаз»), а не
   место в тексте, и прежде запись с этим словом в названии тонула под сотней совпадений из
   чужих глав — или не находилась вовсе: по названиям искало только поле на полке.
   Записи — по названию, автору, темам и аннотации (то же, что ищет полка); сверху те, у кого
   запрос в самом названии. Главы и разделы — по названию. */
/* Слово из одной-двух букв засчитываем только целиком, как и в тексте (`подходит`): частью
   слова «на» или «ра» нашлись бы почти в каждой записи, и названия вытеснили бы саму выдачу. */
const словаВ = строка => new Set(строка.match(СЛОВО) || []);
const всеСлова = (запрос, строка, слова) => запрос.every(с => (с.length >= 3 ? строка.includes(с) : слова.has(с)));
const haystackWords = new WeakMap();
function titleHits(запрос) {
  const слова = e => { let w = haystackWords.get(e); if (!w) haystackWords.set(e, w = словаВ(entryHaystack(e))); return w; };
  const вНазвании = e => { const t = normalize(Object.values(e.title || {}).filter(Boolean).join(' ')); return всеСлова(запрос, t, словаВ(t)); };
  const подходят = library.filter(e => всеСлова(запрос, entryHaystack(e), слова(e)));
  return подходят.sort((a, b) => (вНазвании(a) ? 0 : 1) - (вНазвании(b) ? 0 : 1));   // сортировка устойчивая: дальше — как в реестре
}
function chapterHits(entries, books, запрос) {
  const out = [];
  for (let k = 0; k < entries.length; k++) {
    const d = books[k];
    if (!d) continue;
    for (const гл of d.ch) {
      if (!гл.t) continue;
      if (гл.nt === undefined) { гл.nt = normalize(гл.t); гл.nw = словаВ(гл.nt); }   // один раз на главу, как и текст
      if (всеСлова(запрос, гл.nt, гл.nw)) out.push({ entry: entries[k], ci: гл.i, title: гл.t });
    }
  }
  return out;
}
// закрыть окно поиска и сделать переход, когда отработает шаг назад от закрытой панели (см. jumpToHit)
function leaveSearchThen(дальше) {
  $('#search').hidden = true;
  consumeOverlayMark();
  settleBack().then(дальше);
}

async function runSearch(raw) {
  const seq = ++searchSeq;   // любой новый вызов отменяет идущий — и тот, что кончится на «мало букв»
  const норма = normalize(raw).trim();
  const запрос = норма.match(СЛОВО) || [];
  const box = $('#search-results');
  if (норма.length < 2 || !запрос.length) { box.textContent = 'Введите минимум 2 символа.'; return; }
  const libraryScope = searchScopeMode === 'library' || !bookId;
  const entries = searchEntries();
  const books = new Array(entries.length);   // пусто — ещё едет
  let приехало = 0, скоро = null;
  // выдача перерисовывается по мере прихода книг — раскрытое читателем остаётся раскрытым, пока запрос тот же
  const гдеИщем = норма + '|' + (libraryScope ? '' : bookId);   // тот же запрос в другой книге — другая выдача
  if (searchOpened.q !== гдеИщем) searchOpened = { q: гдеИщем, groups: new Set() };
  // названия записей известны сразу, из реестра: их показываем, не дожидаясь текстов
  const записи = libraryScope ? titleHits(запрос) : [];

  const показать = () => {
    скоро = null;
    if (seq !== searchSeq) return;
    const { results, capped } = scanBooks(entries, books, запрос);
    renderResults(results.slice(0, SEARCH_CAP), raw.trim(), libraryScope,
                  capped || results.length > SEARCH_CAP, results.length,
                  { ждём: entries.length - приехало, всего: entries.length, сбой: books.filter(b => b === null).length },
                  { записи, главы: chapterHits(entries, books, запрос) });
  };
  /* Выдачу показываем по мере прихода книг, но не чаще, чем раз в 200 мс: когда всё уже в
     памяти, книги «приезжают» разом, и перерисовка на каждую была бы лишней работой. Первый
     показ откладываем на 150 мс — чтобы «Ищу…» не мигало на каждой букве. */
  const показатьСкоро = сколько => { if (!скоро) скоро = setTimeout(показать, сколько); };
  показатьСкоро(150);
  await loadSearchBooks(entries, (k, d) => {
    books[k] = d;
    приехало++;
    if (приехало < entries.length) показатьСкоро(200);
  });
  clearTimeout(скоро);
  показать();
}

// повторить поиск, заново запросив книги, которые не загрузились
function retrySearch() {
  for (const id of searchFailed) searchBooks.delete(id);
  searchFailed.clear();
  runSearch($('#search-input').value);
}

/* `ход` = { ждём, всего, сбой }: сколько книг ещё едет и сколько не загрузилось. Пока книги
   едут, «ничего не найдено» говорить рано; а если часть не загрузилась, честный ответ —
   «в них не искали», а не «там этого нет».
   `вверху` = { записи, главы } — совпадения по названиям: они стоят перед текстом. */
const SEARCH_TOP_ENTRIES = 5, SEARCH_TOP_CHAPTERS = 6;   // сколько названий видно сразу; остальное — по «Ещё»
function renderResults(results, label, libraryScope, capped, всего = results.length, ход = {}, вверху = {}) {
  const box = $('#search-results');
  box.innerHTML = '';
  const { ждём = 0, сбой = 0 } = ход;
  const { записи = [], главы = [] } = вверху;
  const добавитьСбой = () => {
    if (!сбой || ждём) return;
    const d = document.createElement('div');
    d.className = 'search-note';
    d.append(`Не загрузилось книг: ${сбой} — в них не искали. `);
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = 'Повторить';
    b.addEventListener('click', retrySearch);
    d.appendChild(b);
    box.appendChild(d);
  };
  const заголовок = текст => {
    const h = document.createElement('div');
    h.className = 'search-count';
    h.textContent = текст;
    box.appendChild(h);
    return h;
  };
  // группа названий: первые `видно` строк, остальные — по кнопке «Ещё N»
  const раскрыто = searchOpened.groups;
  const группа = (что, список, видно, строка) => {
    if (!список.length) return;
    заголовок(`${что}: ${список.length}`);
    const прятать = список.length > видно && !раскрыто.has(что);
    список.forEach((x, n) => {
      const item = строка(x);
      if (прятать && n >= видно) item.hidden = true;
      box.appendChild(item);
    });
    if (прятать) {
      const ещё = document.createElement('button');
      ещё.type = 'button';
      ещё.className = 'search-more';
      ещё.textContent = `Ещё ${список.length - видно}`;
      const свои = [...box.children].slice(-(список.length - видно));
      ещё.addEventListener('click', () => { раскрыто.add(что); for (const el of свои) el.hidden = false; ещё.remove(); });
      box.appendChild(ещё);
    }
  };

  группа('Книги и статьи', записи, SEARCH_TOP_ENTRIES, e => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'search-item search-entry';
    const thumb = document.createElement('span');
    thumb.className = 'search-thumb';
    coverInto(thumb, e, '');
    const main = document.createElement('span');
    main.className = 'search-entry-main';
    const title = document.createElement('span');
    title.className = 'search-entry-title';
    title.dir = 'auto';
    setTextSlw(title, entryLabel(e));
    const meta = document.createElement('span');
    meta.className = 'search-meta';
    const автор = Array.isArray(e.authors) ? e.authors.filter(Boolean).join(', ') : '';
    meta.textContent = [kindLabel(e), автор].filter(Boolean).join(' · ') + (e.draft ? ' · в разработке' : '');
    main.append(title, meta);
    item.append(thumb, main);
    item.addEventListener('click', () => leaveSearchThen(() => openEntry(e)));
    return item;
  });

  группа(libraryScope ? 'Главы и разделы' : (bookEntry && kindOf(bookEntry) === 'article' ? 'Разделы' : 'Главы'),
    главы, SEARCH_TOP_CHAPTERS, г => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'search-item search-chapter';
      if (libraryScope) {
        const meta = document.createElement('span');
        meta.className = 'search-meta';
        const тип = document.createElement('span'); тип.className = 'kind-tag'; тип.textContent = kindLabel(г.entry);
        meta.append(entryLabel(г.entry), ' ', тип);
        item.appendChild(meta);
      }
      const t = document.createElement('span');
      t.className = 'search-chapter-title';
      t.dir = 'auto';
      setTextSlw(t, г.title);
      item.appendChild(t);
      item.addEventListener('click', () => leaveSearchThen(() => {
        if (г.entry.id === bookId && book) { loadChapter(г.ci); return; }
        navPush('?book=' + encodeURIComponent(г.entry.id));
        openBook(г.entry, { chapter: г.ci });
      }));
      return item;
    });

  const естьНазвания = записи.length + главы.length > 0;
  if (!results.length) {
    const пусто = document.createElement('div');
    пусто.className = естьНазвания ? 'search-count' : 'search-empty';
    пусто.textContent = ждём ? `Ищу в тексте… ${ход.всего - ждём} из ${ход.всего}`
      : естьНазвания ? 'В тексте не нашлось.' : `Ничего не найдено: «${label}».`;
    box.appendChild(пусто);
    добавитьСбой();
    return;
  }
  заголовок(`В тексте: ${всего}${capped ? '+' : ''}`
    + (всего > results.length ? ` · показаны ${results.length} самых точных` : '')
    + (ждём ? ` · ищу ещё в ${ждём} из ${ход.всего}…` : ''));
  добавитьСбой();
  for (const r of results) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'search-item';

    const meta = document.createElement('span');
    meta.className = 'search-meta';
    if (libraryScope) {
      // по всей библиотеке находятся и книги, и статьи — подпись типа рядом с названием
      const тип = document.createElement('span'); тип.className = 'kind-tag'; тип.textContent = r.kind;
      meta.append(r.bookTitle, ' ', тип, ' · ');
    }
    meta.append(`${r.chTitle} · ${r.lang.toUpperCase()}`);
    item.appendChild(meta);

    const snip = document.createElement('span');
    snip.className = 'search-snip';
    snip.dir = r.rtl ? 'rtl' : 'ltr';
    const from = Math.max(0, r.start - 40);
    const to = Math.min(r.text.length, r.end + 40);
    snip.append((from > 0 ? '…' : '') + r.text.slice(from, r.start));
    const mark = document.createElement('mark');
    mark.textContent = r.text.slice(r.start, r.end);
    snip.append(mark, r.text.slice(r.end, to) + (to < r.text.length ? '…' : ''));
    item.appendChild(snip);

    item.addEventListener('click', () => jumpToHit(r));
    box.appendChild(item);
  }
}

/* Открыть окно поиска. `запрос` — сразу искать его (переход с полки: «искать в тексте»). */
function openSearch(запрос) {
  // в книге — по умолчанию по книге (с переключателем); в библиотеке — по всей
  const bookChip = $('#search-scope').querySelector('[data-scope="book"]');
  bookChip.disabled = !bookId;
  bookChip.classList.toggle('chip-off', !bookId);
  bookChip.textContent = bookId && kindOf(bookEntry) === 'article' ? 'Эта статья' : 'Эта книга';
  setSearchScope(bookId ? 'book' : 'library');
  if (typeof запрос === 'string') $('#search-input').value = запрос;
  openOverlay($('#search'));
  $('#search-input').focus();
  if (typeof запрос === 'string' && normalize(запрос).trim().length >= 2) runSearch(запрос);
}
$('#btn-search').addEventListener('click', () => openSearch());
$('#search-scope').querySelectorAll('.chip').forEach(c => c.addEventListener('click', () => {
  if (c.dataset.scope === 'book' && !bookId) return;
  setSearchScope(c.dataset.scope);
  const q = $('#search-input').value;
  if (normalize(q).trim().length >= 2) runSearch(q);
}));
/* Поиск идёт по мере набора. Короткая задержка — чтобы не искать на каждую букву быстрого
   набора; «Найти» и Enter ищут сразу, не дожидаясь её. */
let searchTimer = null;
$('#search-form').addEventListener('submit', e => {
  e.preventDefault();
  clearTimeout(searchTimer);
  runSearch($('#search-input').value);
});
$('#search-input').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    const q = $('#search-input').value;
    if (normalize(q).trim().length >= 2) { runSearch(q); return; }
    searchSeq++;                                 // запрос стёрли — идущий поиск уже не нужен
    $('#search-results').textContent = '';
  }, 200);
});

/* ===== библиотека (авторский список книг) ===== */
function entryLabel(e) {
  if (e.title) {
    if (e.title.ru) return e.title.ru; // интерфейс русский — русское название в приоритете
    for (const v of Object.values(e.title)) if (v) return v;
  }
  return e.id;
}

/* ===== тип записи: книга или статья =====
 * "kind" в реестре: "article" — статья, всё остальное (и отсутствие поля) — книга.
 * Движок и формат текста у них одни (Контракт); различается подача. Книга — много тем
 * и главы, которые читают по отдельности: стоит обложкой на полке, открывается через
 * карточку, читается по главам. Статья отвечает на один вопрос и читается за один
 * присест: в ленте карточкой с заголовком и аннотацией, открывается сразу в текст,
 * идёт одной страницей (singlePage). Обложка есть у обоих — различает их не она.
 */
const kindOf = e => (e && e.kind === 'article' ? 'article' : 'book');
const KINDS = [
  { id: 'book', tab: 'Книги', all: 'Все книги', gen: 'книг', ico: 'library' },
  { id: 'article', tab: 'Статьи', all: 'Все статьи', gen: 'статей', ico: 'article' },
];
const KIND_ALL = { id: 'all', all: 'Все темы', gen: 'записей' };
const kindMeta = id => (id === 'all' ? KIND_ALL : KINDS.find(k => k.id === id) || KINDS[0]);
/* Тип записи на полке — отбор, а не вкладка (2026-11-23, sw v94). Слова хозяина (15.11):
   «главное темы, навигация, группировка по темам, а не по статьям и книгам… может, статья
   есть по теме, а он в книгах, или наоборот». Поэтому по умолчанию на полке всё вместе по
   темам (`all`), а «Книги» и «Статьи» — чипы в ряду отбора: выбрал — видишь только их и в
   их прежнем виде (обложки на полке или лента). Как и прочие чипы, отбор живёт до
   перезагрузки, а не в settings: иначе пришедший позже застрял бы в «Книгах» и не знал
   почему. Ссылку с отбором несёт адрес (`?tab=books|articles`, SPEC 5.9). */
let shelfType = 'all';
function shelfKind() {
  if (shelfType !== 'book' && shelfType !== 'article') return 'all';
  return library.some(e => kindOf(e) === shelfType) ? shelfType : 'all';
}
const ofType = (e, вид = shelfKind()) => вид === 'all' || kindOf(e) === вид;
// типы записей, которые в библиотеке вообще есть: из одного типа выбирать нечего
const shelfTypes = () => KINDS.filter(k => library.some(e => kindOf(e) === k.id));

/* Время чтения — по числу слов основного текста (`counts.words` в реестре, его считает
   tools/gen-meta.js). 200 слов в минуту: текст плотный, с цитатами и терминами, быстрее
   его читают редко. Сноски в счёт не идут — их читают выборочно. */
const READ_WPM = 200;
function readTime(e) {
  const слов = e && e.counts && e.counts.words;
  if (!слов) return '';
  const мин = Math.max(1, Math.round(слов / READ_WPM));
  if (мин < 60) return `${мин} мин`;
  return `${Math.floor(мин / 60)} ч` + (мин % 60 ? ` ${мин % 60} мин` : '');
}
/* Подпись типа для общих мест (поиск по библиотеке, «Продолжить», вырезки), где книги и
   статьи стоят вперемешку: «Статья · 14 мин», «Книга · 37 глав». Нет счётчиков в реестре
   (внешняя или только что добавленная запись) — просто «Статья» или «Книга». */
/* Краткий ответ (16.11.2026) — статья с жанром «Краткий ответ»: готовый развёрнутый ответ на
   один вопрос, на 1–3 экрана, из базы автора; большие статьи-исследования собираются из таких.
   Отдельного типа записи нет — тот же kind: 'article', различает жанр (поле genre реестра). */
const BRIEF_GENRE = 'Краткий ответ';
const isBrief = e => kindOf(e) === 'article' && Array.isArray(e.genre) && e.genre.includes(BRIEF_GENRE);
const articleWord = e => (isBrief(e) ? 'Краткий ответ' : 'Статья');
function briefTag() {
  const s = document.createElement('span');
  s.className = 'brief-tag';
  s.textContent = 'Краткий ответ';
  s.title = 'Готовый ответ на один вопрос, с доводами; подробное исследование темы — в больших статьях';
  return s;
}
function kindLabel(e) {
  if (kindOf(e) === 'article') { const t = readTime(e); return articleWord(e) + (t ? ' · ' + t : ''); }
  const n = e && e.counts && e.counts.chapters;
  return 'Книга' + (n ? ` · ${n} ${plural(n, 'глава', 'главы', 'глав')}` : '');
}
/* Дата публикации статьи ("date": "ГГГГ-ММ-ДД" в реестре). Месяцы пишем сами, а не через
   toLocaleDateString: тот на разных телефонах даёт то «нояб.», то «ноя», то «г.» в конце. */
const МЕСЯЦЫ = ['янв.', 'февр.', 'март', 'апр.', 'май', 'июнь', 'июль', 'авг.', 'сент.', 'окт.', 'нояб.', 'дек.'];
const МЕСЯЦА = ['янв.', 'февр.', 'марта', 'апр.', 'мая', 'июня', 'июля', 'авг.', 'сент.', 'окт.', 'нояб.', 'дек.'];
function entryDate(e, полная) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((e && e.date) || '');
  if (!m || !МЕСЯЦЫ[m[2] - 1]) return '';
  return полная ? `${Number(m[3])} ${МЕСЯЦА[m[2] - 1]} ${m[1]}` : `${МЕСЯЦЫ[m[2] - 1]} ${m[1]}`;
}
// автор и аннотация в манифесте бывают строкой или объектом по языкам
function plainOf(v) {
  if (!v) return '';
  if (typeof v === 'string') return v;
  return v.ru || Object.values(v).find(Boolean) || '';
}

// обложка-заглушка: цвет из id, название по центру
function genCover(e) {
  const div = document.createElement('div');
  div.className = 'cover-gen';
  let h = 0;
  for (const ch of e.id) h = (h * 31 + ch.charCodeAt(0)) % 360;
  div.style.background = `linear-gradient(160deg, hsl(${h},35%,38%), hsl(${h},45%,22%))`;
  const t = document.createElement('span');
  t.textContent = entryLabel(e);
  div.appendChild(t);
  const ar = e.title && e.title.ar;
  if (ar && ar !== entryLabel(e)) {
    const a = document.createElement('span');
    a.className = 'cover-gen-ar';
    a.dir = 'rtl';
    a.textContent = ar;
    div.appendChild(a);
  }
  return div;
}

/* фасеты библиотеки: ключ в записи index.json → подпись и формат значения */
// Две независимые оси у книги: ОДОБРЕНИЕ (review) и ГОТОВНОСТЬ (progress).
// Книга может быть одновременно «одобрено» и «в работе». Каждая — свой бейдж и фасет.
const APPROVAL = {
  approved: { label: 'Одобрено администрацией', short: 'Одобрено', icon: 'check', cls: 'review-approved' },
  caution:  { label: 'Осторожно, требует проверки', short: 'Требует проверки', icon: 'alert', cls: 'review-caution' },
  // книга оппонента, выпущенная вместе с ответами составителя (рамки «Ответ составителя», SPEC 3.4i)
  answered: { label: 'Книга оппонента · с ответами составителя', short: 'С ответами', icon: 'alert', cls: 'review-answered' },
};
const PROGRESS = {
  wip:   { label: 'В работе (недоработано)', short: 'В работе', icon: 'wip', cls: 'review-wip' },
  ready: { label: 'Доработано', short: 'Готово', icon: 'check', cls: 'review-ready' },
};
function badgeEl(meta, full) {
  const b = document.createElement('span');
  b.className = 'review-badge ' + meta.cls;
  b.appendChild(svgIco(meta.icon));   // icon — имя значка в спрайте (index.html)
  if (full) b.append(meta.short);
  b.title = meta.label;
  return b;
}
// добавить бейджи к обложке: одобрение (слева) + «в работе» (справа). «Готово»
// бейджем не помечаем (это норма), но в фасете «Готовность» оно фильтруется.
function applyBadges(host, e, full) {
  const ap = e && e.review && APPROVAL[e.review];
  if (ap) host.appendChild(badgeEl(ap, full));
  if (e && e.progress === 'wip') host.appendChild(badgeEl(PROGRESS.wip, full));
  else if (full && e && e.progress === 'ready') host.appendChild(badgeEl(PROGRESS.ready, full));
}
const FACETS = [
  { key: 'review', label: 'Одобрение', fmt: v => (APPROVAL[v] ? APPROVAL[v].short : v) },
  { key: 'progress', label: 'Готовность', fmt: v => (PROGRESS[v] ? PROGRESS[v].short : v) },
  { key: 'langs', label: 'Язык', fmt: v => langName(v) },
  { key: 'authors', label: 'Автор', fmt: v => v },
  { key: 'madhhab', label: 'Мазхаб', fmt: v => v },
  { key: 'era', label: 'Эпоха', fmt: v => v },
  { key: 'genre', label: 'Жанр', fmt: v => v },
  { key: 'tags', label: 'Тема', fmt: v => v },
];
function entryFacetVals(e, key) {
  const v = e[key];
  return Array.isArray(v) ? v : (v ? [v] : []);
}
/* ===== дерево категорий (taxonomy.json, плоский список с parent) ===== */
function buildTaxonomy() {
  taxById = new Map(taxNodes.map(n => [n.id, n]));
  catalogTree = taxNodes.map(n => catPathNames(n.id)); // пути-массивы имён (в т.ч. пустых узлов)
}
// цепочка узлов root→узел (с защитой от циклов)
function catChain(id) {
  const out = []; let n = taxById.get(id); const seen = new Set();
  while (n && !seen.has(n.id)) { seen.add(n.id); out.unshift(n); n = n.parent ? taxById.get(n.parent) : null; }
  return out;
}
function catPathNames(id) { return catChain(id).map(n => n.name); }
// путь имён книги: новый формат — id (строка), старый — массив имён (на случай нестыковки)
function bookCatPath(e) {
  if (typeof e.category === 'string') return catPathNames(e.category);
  if (Array.isArray(e.category)) return e.category;
  return [];
}
// цвет узла: hue ближайшего L1-предка, shade ближайшего узла с shade; глубже наследуется
function catColorOf(id) {
  let hue = null, shade = 0;
  for (const n of catChain(id)) { if (n.hue != null) hue = n.hue; if (n.shade != null) shade = n.shade; }
  return { hue, shade };
}
function entryInCat(e, cat) {
  const p = bookCatPath(e);
  return cat.every((seg, i) => p[i] === seg); // запись лежит в выбранной ветке (или глубже)
}
function entryMatchesFacets(e, facets) {
  for (const f of FACETS) {
    const sel = facets[f.key];
    if (!sel || !sel.length) continue;            // группа неактивна
    const vals = entryFacetVals(e, f.key);
    if (!sel.some(v => vals.includes(v))) return false; // внутри группы — ИЛИ, между группами — И
  }
  return true;
}

/* ===== боковое дерево категорий ===== */
function openTree() { renderTree(); $('#cat-tree').classList.add('open'); $('#tree-backdrop').hidden = false; }
function closeTree() { $('#cat-tree').classList.remove('open'); $('#tree-backdrop').hidden = true; }
function toggleTreeCollapse(id) {
  let c = Array.isArray(settings.treeCollapsed) ? settings.treeCollapsed : (settings.treeCollapsed = []);
  settings.treeCollapsed = c.includes(id) ? c.filter(x => x !== id) : [...c, id];
  saveSettings();
  renderTree();
}
function renderTree() {
  const aside = $('#cat-tree');
  if (!aside) return;
  aside.innerHTML = '';
  const cat = Array.isArray(settings.shelfCat) ? settings.shelfCat : [];
  // дети по parent
  const kids = new Map(); const roots = [];
  for (const n of taxNodes) {
    if (n.parent) { (kids.get(n.parent) || kids.set(n.parent, []).get(n.parent)).push(n); }
    else roots.push(n);
  }
  // выбранный узел и его предки (активный путь раскрыт)
  let selId = null;
  for (const n of taxNodes) { const p = catPathNames(n.id); if (p.length === cat.length && p.every((s, i) => s === cat[i])) { selId = n.id; break; } }
  const activeIds = new Set(selId ? catChain(selId).map(n => n.id) : []);
  const collapsed = new Set(Array.isArray(settings.treeCollapsed) ? settings.treeCollapsed : []);
  // счёт — по выбранному типу: иначе при отборе «Книги» «· 3» вело бы к одной книге
  const вид = shelfKind();
  const свои = library.filter(e => ofType(e, вид));
  const countUnder = node => {
    const np = catPathNames(node.id);
    return свои.filter(e => { const p = bookCatPath(e); return np.every((s, i) => p[i] === s); }).length;
  };
  const goto = path => { settings.shelfCat = path; saveSettings(); closeTree(); renderLibrary(); };
  // «Все книги»
  const allRow = document.createElement('div'); allRow.className = 'tree-row';
  const allTwist = document.createElement('span'); allTwist.className = 'tree-twist leaf'; allRow.appendChild(allTwist);
  const allLink = document.createElement('button'); allLink.type = 'button';
  allLink.className = 'tree-link' + (cat.length === 0 ? ' active' : '');
  allLink.textContent = kindMeta(вид).all;
  allLink.addEventListener('click', () => goto([]));
  allRow.appendChild(allLink); aside.appendChild(allRow);
  // рекурсия
  const renderNodes = (list, depth) => {
    list.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    for (const n of list) {
      const children = kids.get(n.id) || [];
      const hasKids = children.length > 0;
      const isCollapsed = hasKids && collapsed.has(n.id) && !activeIds.has(n.id);
      const np = catPathNames(n.id);
      const cnt = countUnder(n);
      const row = document.createElement('div'); row.className = 'tree-row';
      row.style.paddingInlineStart = (depth * 0.9) + 'rem';
      const twist = document.createElement('button'); twist.type = 'button';
      twist.className = 'tree-twist' + (hasKids ? '' : ' leaf');
      twist.textContent = hasKids ? (isCollapsed ? '▸' : '▾') : '';
      if (hasKids) twist.addEventListener('click', () => toggleTreeCollapse(n.id));
      const link = document.createElement('button'); link.type = 'button';
      link.className = 'tree-link' + (selId === n.id ? ' active' : '') + (cnt ? '' : ' empty');
      link.textContent = n.name;
      if (cnt) { const c = document.createElement('span'); c.className = 'tree-count'; c.textContent = ' · ' + cnt; link.appendChild(c); }
      link.addEventListener('click', () => goto(np));
      row.append(twist, link); aside.appendChild(row);
      if (hasKids && !isCollapsed) renderNodes(children, depth + 1);
    }
  };
  renderNodes(roots, 0);
}

/* ===== нижняя панель фильтров (фасеты) ===== */
function activeFilterCount() {
  const f = settings.shelfFacets || {};
  return FACETS.reduce((s, ff) => s + ((f[ff.key] || []).length), 0);
}
function updateFilterBadge() {
  const n = activeFilterCount();
  const b = $('#filter-count');
  if (!b) return;
  b.textContent = n; b.hidden = n === 0;
}
function renderFilterSheet() {
  const body = $('#filter-body');
  if (!body) return;
  body.innerHTML = '';
  const facets = (settings.shelfFacets && typeof settings.shelfFacets === 'object') ? settings.shelfFacets : (settings.shelfFacets = {});
  const cat = Array.isArray(settings.shelfCat) ? settings.shelfCat : [];
  const вид = shelfKind();
  const underCat = library.filter(e => ofType(e, вид) && entryInCat(e, cat));
  let any = false;
  for (const f of FACETS) {
    /* Считаем значения по книгам, прошедшим ВСЕ ОСТАЛЬНЫЕ группы фасетов, а не по
       всему разделу. Иначе чипс обещает «Ханафитский · 87», а вместе с уже выбранным
       языком даёт пусто — и фильтр приходится откатывать вручную. Свою группу из
       расчёта исключаем: внутри неё ИЛИ, и её значения должны оставаться доступными. */
    const others = {};
    for (const g of FACETS) if (g.key !== f.key && facets[g.key] && facets[g.key].length) others[g.key] = facets[g.key];
    const pool = underCat.filter(e => entryMatchesFacets(e, others));
    const counts = new Map();
    for (const e of pool) for (const v of entryFacetVals(e, f.key)) counts.set(v, (counts.get(v) || 0) + 1);
    // выбранное значение показываем всегда, даже если сейчас оно даёт ноль — иначе снять его нечем
    for (const v of facets[f.key] || []) if (!counts.has(v)) counts.set(v, 0);
    const sel = facets[f.key] || [];
    if (counts.size < 2 && !sel.length) continue;
    any = true;
    const grp = document.createElement('div'); grp.className = 'facet';
    const lab = document.createElement('div'); lab.className = 'facet-label'; lab.textContent = f.label; grp.appendChild(lab);
    const chips = document.createElement('div'); chips.className = 'chips';
    for (const [v, n] of [...counts.entries()].sort((a, b) => b[1] - a[1])) {
      const on = sel.includes(v);
      const c = document.createElement('button'); c.type = 'button';
      c.className = 'chip' + (on ? ' active' : '');
      c.textContent = `${f.fmt(v)} · ${n}`;
      c.addEventListener('click', () => {
        const cur = facets[f.key] || [];
        facets[f.key] = on ? cur.filter(x => x !== v) : [...cur, v];
        saveSettings();
        renderLibrary();      // обновить список под шторкой + бейдж
        renderFilterSheet();  // перерисовать чипсы (счётчики/активность)
      });
      chips.appendChild(c);
    }
    grp.appendChild(chips); body.appendChild(grp);
  }
  if (!any) { const m = document.createElement('div'); m.className = 'facet-empty'; m.textContent = 'Для этого раздела фильтров нет.'; body.appendChild(m); }
}

/* ===== поиск и порядок на полке =====
 * Дерево разделов отвечает на вопрос «что тут вообще есть». На тысячах книг чаще
 * спрашивают другое — «где вот это», и отвечает на такое поиск. Поэтому он живёт
 * прямо на полке, а не только в отдельной панели полнотекстового поиска по главам.
 */
let shelfQuery = '';   /* намеренно НЕ в settings: сохранённый между запусками фильтр
                          при следующем запуске выглядит как «библиотека опустела» */
const SHELF_SORTS = [
  { id: 'new', label: 'сначала новые', only: ['article', 'all'] },   // по дате публикации — она есть у статей
  { id: 'manual', label: 'как в реестре' },
  { id: 'title', label: 'по названию' },
  { id: 'author', label: 'по автору' },
  { id: 'recent', label: 'сначала читаемые' },
];
/* Порядок у общей полки, у книг и у статей свой и помнится порознь. Книги по умолчанию
   стоят как в реестре — это авторская расстановка. Статьи — лентой, свежие сверху: их пишут
   одну за другой, и читателю, который возвращается, нужна новая, а не первая по реестру.
   Общая полка — тоже «сначала новые»: внутри темы свежие статьи сверху, книги (даты у них
   нет) следом в порядке реестра. */
const sortsFor = вид => SHELF_SORTS.filter(s => !s.only || s.only.includes(вид));
const sortKey = вид => (вид === 'article' ? 'shelfSortArticles' : вид === 'all' ? 'shelfSortAll' : 'shelfSort');
const shelfSort = (вид = shelfKind()) =>
  sortsFor(вид).some(s => s.id === settings[sortKey(вид)]) ? settings[sortKey(вид)] : (вид === 'book' ? 'manual' : 'new');

/* Строка, по которой ищем: название на всех языках, авторы, теги, жанр, путь раздела.
   Нормализуем тем же foldChar, что и поиск по тексту, — значит арабское название
   находится без огласовок, а русское без учёта регистра и «ё».
   Кэш нужен, чтобы не пересобирать это для каждой книги на каждое нажатие клавиши. */
const haystackCache = new WeakMap();
function entryHaystack(e) {
  let h = haystackCache.get(e);
  if (h === undefined) {
    h = normalize([
      ...Object.values(e.title || {}),
      ...(e.authors || []),
      ...(e.tags || []),
      ...(e.genre || []),
      ...(e.madhhab || []),
      ...bookCatPath(e),
      plainOf(e.description),   // аннотация статьи: статью ищут по вопросу, а он там
      e.id,
    ].filter(Boolean).join(' '));
    haystackCache.set(e, h);
  }
  return h;
}
function entryMatchesQuery(e, q) {
  if (!q) return true;
  // все слова запроса должны найтись — так «навави шарх» сужает, а не расширяет
  const words = normalize(q).split(/\s+/).filter(Boolean);
  const hay = entryHaystack(e);
  return words.every(w => hay.includes(w));
}

const cmpRu = (a, b) => String(a).localeCompare(String(b), 'ru');
function sortShelf(list, mode = shelfSort()) {
  if (mode === 'manual') return list;   // порядок реестра — авторская расстановка
  const out = list.slice();
  // без даты — в конец, между собой в порядке реестра (сортировка устойчивая)
  if (mode === 'new') out.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  else if (mode === 'title') out.sort((a, b) => cmpRu(entryLabel(a), entryLabel(b)));
  else if (mode === 'author') {
    const au = e => (Array.isArray(e.authors) && e.authors[0]) || '￿';  // без автора — в конец
    out.sort((a, b) => cmpRu(au(a), au(b)) || cmpRu(entryLabel(a), entryLabel(b)));
  } else if (mode === 'recent') {
    const ts = e => (getLast(e.id) || {}).ts || 0;
    out.sort((a, b) => ts(b) - ts(a) || cmpRu(entryLabel(a), entryLabel(b)));
  }
  return out;
}

/* ===== три вида списка книг: обложки / корешки / список ===== */
// детерминированный хэш строки id → число (для высоты/ширины корешка; стабильно)
function hashId(s) {
  let h = 2166136261;
  for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function openInfoFor(e) { navPush('?info=' + encodeURIComponent(e.id)); renderBookInfo(e); }
/* Открыть запись с полки. Книга — через карточку (обложка, аннотация, «Читать»). Статья —
   сразу в текст: то, что показала бы карточка, стоит в шапке самой статьи, а лишний экран
   перед чтением на один присест только мешает. Статья-черновик (`draft`) текста не имеет —
   ей остаётся карточка. */
function openEntry(e) {
  if (kindOf(e) !== 'article' || e.draft) { openInfoFor(e); return; }
  navPush('?book=' + encodeURIComponent(e.id));
  openBook(e);
}
// цвет корешка: hue рода + светлота от оттенка подкатегории (без хэша)
function spineColor(e) {
  const c = catColorOf(e.category);
  const hue = c.hue != null ? c.hue : (hashId(e.id) % 360);
  const L = 34 + (((c.shade || 0) % 5) * 5);
  return { bg: `hsl(${hue} 42% ${L}%)`, edge: `hsl(${hue} 46% ${Math.max(18, L - 13)}%)` };
}
// размеры корешка: ширина по объёму (если есть) иначе по хэшу (34–48px); высота по хэшу (88–100%)
function spineDims(e) {
  const h = hashId(e.id);
  const size = (e.counts && (e.counts.sectors || e.counts.chapters)) || e.pages || e.size || 0;
  let width = size ? 34 + Math.min(14, Math.round(size / 40)) : 34 + (h % 15);
  width = Math.max(34, Math.min(48, width));
  const height = 88 + ((h >>> 8) % 13);
  return { width, height };
}
/* На полке и в списке — миниатюра (`thumb` в реестре, 320 px, tools/gen-thumbs.js); полная
   обложка — только на карточке книги. Полные обложки весят по 100–390 КБ при слоте шириной
   около 100 px: девять книг — два мегабайта на первый экран (замер 14.11.2026). Миниатюры нет
   или она не загрузилась — берём полную обложку; не вышло и с ней — рисованную. */
function coverInto(host, e, alt) {
  if (e.cover) {
    const img = document.createElement('img');
    img.alt = alt || ''; img.loading = 'lazy'; img.decoding = 'async';
    img.onerror = () => {
      if (e.thumb && img.dataset.full !== '1') { img.dataset.full = '1'; img.src = e.cover; return; }
      img.remove(); host.prepend(genCover(e));
    };
    img.src = e.thumb || e.cover;
    host.appendChild(img);
  } else host.appendChild(genCover(e));
}
/* ── одна запись в каждом из трёх видов ─────────────────────────────────── */
function spineItem(e) {
  const { bg, edge } = spineColor(e); const { width, height } = spineDims(e);
  const sp = document.createElement('button'); sp.type = 'button'; sp.className = 'spine';
  sp.style.width = width + 'px'; sp.style.height = height + '%';
  sp.style.background = `linear-gradient(90deg, ${edge}, ${bg} 16%, ${bg} 84%, ${edge})`;
  sp.title = entryLabel(e);
  if (e.review && APPROVAL[e.review]) {
    const st = document.createElement('span');
    st.className = 'spine-stripe ' + (e.review === 'approved' ? 'st-ok' : e.review === 'answered' ? 'st-ans' : 'st-warn');
    sp.appendChild(st);
  }
  const t = document.createElement('span'); t.className = 'spine-title'; t.textContent = entryLabel(e);
  sp.appendChild(t);
  sp.addEventListener('click', () => openEntry(e));
  return sp;
}

/* Строка списка. Самый ёмкий вид — и потому самый нагруженный смыслом: автор,
   раздел и языки прямо здесь. Без них на тысячах книг список не читается: одни
   названия не дают отличить пять «Шархов» друг от друга. */
function listItem(e) {
  const row = document.createElement('button'); row.type = 'button'; row.className = 'book-row';
  const thumb = document.createElement('span'); thumb.className = 'br-thumb'; coverInto(thumb, e, '');

  const main = document.createElement('span'); main.className = 'br-main';
  const title = document.createElement('span'); title.className = 'br-title'; title.textContent = entryLabel(e);
  main.appendChild(title);

  const bits = [];
  const author = (Array.isArray(e.authors) && e.authors.filter(Boolean).join(', ')) || '';
  const path = bookCatPath(e);
  if (path.length) bits.push(path[path.length - 1]);
  if (Array.isArray(e.langs) && e.langs.length) bits.push(e.langs.map(l => l.toUpperCase()).join('+'));
  if (Array.isArray(e.genre) && e.genre.length) bits.push(e.genre.join(', '));
  if (author || bits.length) {
    const meta = document.createElement('span'); meta.className = 'br-meta';
    if (author) {
      const a = document.createElement('b'); a.textContent = author;
      meta.appendChild(a);
      if (bits.length) meta.append(' · ');
    }
    if (bits.length) meta.append(bits.join(' · '));
    main.appendChild(meta);
  }

  const status = document.createElement('span'); status.className = 'br-status'; applyBadges(status, e, false);
  row.append(thumb, main, status);
  row.addEventListener('click', () => openEntry(e));
  return row;
}

/* Карточка статьи в ленте. Заголовок и аннотация — настоящим текстом и важнее картинки:
   статью выбирают по вопросу, на который она отвечает, а не по обложке. Обложка та же,
   что была бы у книги (миниатюра `thumb`), но маленькая и плоская — без корешка, блика и
   полки: по ней статью узнают, а не разглядывают. Нет обложки — рисованная заглушка,
   как у книг, чтобы карточки ленты были одного роста. */
/* ===== что читатель уже читал и что для него новое =====
   Отдельной кнопки «прочитано» нет и заводить её не надо: Литрес ругают как раз за то, что
   дочитанное приходится помечать руками. Всё выводится из сохранённого места чтения
   (settings.last): времени в записи нет — не читал (открыл и ушёл — тоже «не читал», см.
   rememberPosition); дошёл до конца текста — дочитал, и это уже не снимается (doneAt у
   updateProgress); иначе читает. */
function readPct(e) {
  const l = getLast(e.id);
  if (!l || !l.ts) return null;
  if (typeof l.pct === 'number') return l.pct;
  // место сохранено до того, как доля стала писаться и у книг (v85): оценка по номеру главы
  const глав = e.counts && e.counts.chapters;
  return глав && Number.isInteger(l.chapter) ? Math.min(READ_DONE - 1, Math.round(l.chapter / глав * 100)) : 0;
}
function readState(e) { return stateOf(getLast(e.id)); }
/* «Новое» — статья вышла не больше NEW_DAYS назад, и читатель её ещё не открывал. Без срока
   пришедшему впервые новым показалось бы всё, а метка, стоящая на всём, ничего не значит. */
const NEW_DAYS = 30;
function isNew(e) {
  if (!e.date || getLast(e.id)) return false;
  const вышла = Date.parse(e.date + 'T00:00:00');
  if (!Number.isFinite(вышла)) return false;
  const прошло = Date.now() - вышла;
  return прошло < NEW_DAYS * 86400000 && прошло > -86400000;
}
/* Серия: "series": "Название" и "part": N в записи реестра (SPEC 3.6). Сколько в серии
   частей, считаем сами — по записям с тем же названием. */
const partOf = e => { const n = Number(e && e.part); return Number.isFinite(n) && n > 0 ? n : null; };
function seriesOf(e) {
  if (!e || typeof e.series !== 'string' || !e.series) return null;
  const все = library.filter(x => x.series === e.series);
  // читать можно только выложенное; а «из скольких» — по всем частям, считая черновики,
  // и по старшему номеру: иначе при черновике посередине вышло бы «часть 3 из 2»
  const parts = все.filter(x => !x.draft).sort((a, b) => (partOf(a) || 0) - (partOf(b) || 0));
  return { name: e.series, part: partOf(e), of: Math.max(все.length, ...все.map(x => partOf(x) || 0)), parts };
}
function seriesLabel(e) {
  const с = seriesOf(e);
  // серия из одной записи — ещё не серия: «часть 1 из 1» только смущает
  return с && с.part != null && с.of > 1 ? `часть ${с.part} из ${с.of}` : '';
}
const minutesOf = e => { const слов = e && e.counts && e.counts.words; return слов ? Math.max(1, Math.round(слов / READ_WPM)) : null; };

/* Чипы над списком — отбор в одно касание: что не читал, что читаю, что покороче. Намеренно
   не в settings, как и запрос на полке: отбор, переживший перезапуск, выглядит как
   «библиотека опустела». */
let shelfStatus = 'all';   // all | none | reading | done
let shelfLen = 'any';      // any | short | long — только у статей
let shelfForm = 'any';     // any | brief | full — только у статей: краткие ответы или исследования
const LEN_SHORT = 15, LEN_LONG = 30;   // минуты чтения
const lenIs = (e, id) => { const мин = minutesOf(e); return мин != null && (id === 'short' ? мин <= LEN_SHORT : мин >= LEN_LONG); };
const statusOk = e => shelfStatus === 'all' || readState(e) === shelfStatus;
const lenOk = e => shelfLen === 'any' || lenIs(e, shelfLen);
const formOk = e => shelfForm === 'any' || (shelfForm === 'brief') === isBrief(e);
const entryMatchesChips = e => statusOk(e) && lenOk(e) && formOk(e);
function chipEl(имя, активен, нажали, n) {
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.chip = имя;
  b.className = 'chip' + (активен ? ' active' : '');
  b.setAttribute('aria-pressed', String(активен));
  b.textContent = имя;
  if (n != null) { const с = document.createElement('span'); с.className = 'chip-n'; с.textContent = n; b.appendChild(с); }
  b.addEventListener('click', нажали);
  return b;
}

// тонкая полоса прочитанного: карточка «Продолжить», начатая статья в ленте
function readBar(pct) {
  const bar = document.createElement('span');
  bar.className = 'read-bar';
  const fill = document.createElement('i');
  fill.style.width = Math.max(3, Math.min(100, pct || 0)) + '%';   // и нулевую долю видно
  bar.appendChild(fill);
  return bar;
}

/* Ряд «Продолжить»: всё начатое и не дочитанное, свежее — первым. Была одна строка с
   последней записью; читают же обычно две-три вещи разом, и вторая терялась в полке. */
const CONT_MAX = 8;
function continueRow(начатые, open) {
  const box = document.createElement('section');
  box.className = 'cont';
  const h = document.createElement('div');
  h.className = 'cont-h';
  h.append(svgIco('play'), ' Продолжить');
  box.appendChild(h);
  const row = document.createElement('div');
  row.className = 'cont-row';
  for (const { e, l } of начатые) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'cont-card';
    const thumb = document.createElement('span');
    thumb.className = 'cont-thumb';
    coverInto(thumb, e, '');
    const main = document.createElement('span');
    main.className = 'cont-main';
    const title = document.createElement('span');
    title.className = 'cont-title';
    title.dir = 'auto';   // арабское название обрезалось бы с начала, а не с конца
    setTextSlw(title, entryLabel(e));
    const pct = Math.max(0, Math.min(100, readPct(e) || 0));
    const meta = document.createElement('span');
    meta.className = 'cont-meta';
    // книги и статьи здесь вперемешку — подпись типа говорит, что именно продолжаем
    meta.textContent = (kindOf(e) === 'article' ? articleWord(e) : 'Книга') + ' · ' + (l.page != null ? `стр. ${l.page}` : `${pct}%`);
    main.append(title, readBar(pct), meta);
    card.append(thumb, main);
    card.addEventListener('click', open(e));
    row.appendChild(card);
  }
  box.appendChild(row);
  return box;
}

/* «Начните отсюда» — записи, которые закрепил автор ("pinned": порядок, в реестре). Когда
   статей сотни, свежие сверху — не ответ на вопрос «с чего начать». */
function pinnedBlock(закреп) {
  const box = document.createElement('section');
  box.className = 'pinned';
  const h = document.createElement('div');
  h.className = 'pinned-h';
  h.append(svgIco('pin'), ' Начните отсюда');
  box.appendChild(h);
  for (const e of закреп) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pinned-item';
    const t = document.createElement('span');
    t.className = 'pinned-title';
    t.dir = 'auto';
    setTextSlw(t, entryLabel(e));
    const m = document.createElement('span');
    m.className = 'pinned-meta';
    m.textContent = [seriesLabel(e), kindOf(e) === 'article' ? readTime(e) : ''].filter(Boolean).join(' · ');
    b.append(t, m);
    b.addEventListener('click', () => openEntry(e));
    box.appendChild(b);
  }
  return box;
}

/* Карточка ленты. `смешано` — общая полка, где книги и статьи стоят вперемешку: тогда в
   подписи назван тип («Книга · 37 глав», «Статья · 39 мин»), а у книги ещё и автор —
   статьи пишет один автор библиотеки, книги — разные. */
function articleItem(e, смешано = false) {
  const книга = kindOf(e) === 'book';
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'art-card' + (книга ? ' is-book' : '');
  const thumb = document.createElement('span');
  thumb.className = 'art-thumb';
  coverInto(thumb, e, '');

  const main = document.createElement('span');
  main.className = 'art-main';
  const title = document.createElement('span');
  title.className = 'art-card-title';
  setTextSlw(title, entryLabel(e));
  if (isNew(e)) {
    const новое = document.createElement('span');
    новое.className = 'new-tag';
    новое.textContent = 'Новое';
    title.append(' ', новое);
  }
  main.appendChild(title);
  const авторы = книга && Array.isArray(e.authors) ? e.authors.filter(Boolean).join(', ') : '';
  if (авторы) {
    const a = document.createElement('span');
    a.className = 'art-author';
    a.dir = 'auto';
    a.textContent = авторы;
    main.appendChild(a);
  }
  const аннотация = plainOf(e.description);
  if (аннотация) {
    const d = document.createElement('span');
    d.className = 'art-desc';
    setTextSlw(d, аннотация);
    main.appendChild(d);
  }

  const meta = document.createElement('span');
  meta.className = 'art-meta';
  if (смешано && !isBrief(e)) {
    // тип — первым словом: на общей полке это главное, что отличает запись от соседней
    const t = document.createElement('span');
    t.className = 'kind-tag';
    t.textContent = книга ? 'Книга' : 'Статья';
    meta.appendChild(t);
  }
  if (isBrief(e)) meta.appendChild(briefTag());
  if (e.razbor) {                     // есть «Ясный разбор» (SPEC 3.4h): сведения кладёт gen-meta.js
    const t = document.createElement('span');
    t.className = 'rz-tag';
    t.title = 'Есть «Ясный разбор» — статья по шагам';
    icoLabel(t, 'steps', 'разбор');
    meta.appendChild(t);
  }
  const path = bookCatPath(e);
  const глав = книга && e.counts && e.counts.chapters;
  const объём = книга ? (глав ? `${глав} ${plural(глав, 'глава', 'главы', 'глав')}` : '') : readTime(e);
  const биты = [seriesLabel(e), path.length ? path[path.length - 1] : '', объём, entryDate(e)].filter(Boolean);
  if (биты.length) { const t = document.createElement('span'); t.textContent = биты.join(' · '); meta.appendChild(t); }
  // начатая и дочитанная статья — как «стр. N» на обложке начатой книги
  const состояние = readState(e);
  const доля = readPct(e) || 0;
  if (состояние !== 'none') {
    const r = document.createElement('span');
    r.className = 'art-read';
    r.textContent = состояние === 'done' ? 'прочитано' : `читаю · ${доля}%`;
    meta.appendChild(r);
  }
  const status = document.createElement('span');
  status.className = 'art-status';
  applyBadges(status, e, false);
  if (status.childNodes.length) meta.appendChild(status);
  main.appendChild(meta);
  // начатую видно по полосе, дочитанная уходит в тень: глаз идёт к тому, что ещё не читал
  if (состояние === 'reading') main.appendChild(readBar(доля));
  if (состояние === 'done') card.classList.add('is-read');

  card.append(thumb, main);
  card.addEventListener('click', () => openEntry(e));
  return card;
}

function coverItem(e) {
  const cell = document.createElement('div'); cell.className = 'shelf-item';
  const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'cover';
  btn.title = entryLabel(e); btn.setAttribute('aria-label', entryLabel(e));
  coverInto(btn, e, entryLabel(e));
  const l = getLast(e.id);
  if (l && (l.page != null || l.sector)) {
    const note = document.createElement('span'); note.className = 'cover-badge';
    note.textContent = l.page != null ? `стр. ${l.page}` : '⋯';
    btn.appendChild(note);
  }
  applyBadges(btn, e, false);
  btn.addEventListener('click', () => openEntry(e));
  cell.appendChild(btn);
  return cell;
}

/* ── список порциями ────────────────────────────────────────────────────────
 * Раньше сюда клали в DOM все книги разом. На десятке это незаметно, на тысячах
 * страница просто не открывается — поэтому рисуем окно и досыпаем по мере
 * прокрутки. Досыпка через IntersectionObserver, а не через обработчик scroll:
 * тот срабатывает на каждый кадр и сам становится тормозом.
 */
const SHELF_CHUNK = 60;
let shelfObserver = null;
let shelfOnScroll = null;

/* Полка помнит место. Ушли с полки в книгу — запоминаем прокрутку и сколько записей было
   отрисовано; вернулись — встаём туда же, а не в начало списка. Действует только на возврат:
   смена вкладки, раздела, фильтра или вида показывает новый список, и он начинается сверху.
   `sig` — слепок того, что именно было на полке: вернулись к другому списку (открыли из
   поиска запись другого типа, и «домой» ведёт на её вкладку) — старое место к нему не
   относится. */
let onShelf = false;       // на экране полка — не книга и не карточка книги
let shelfDrawn = 0;        // сколько записей сейчас отрисовано (досыпка идёт порциями)
let shelfReturn = null;    // { y, n, sig }
const SHELF_RESTORE_MAX = 600;   // больше разом не рисуем даже ради возврата (см. про 3000 книг ниже)
/* Фильтры в слепке — в каноническом виде (порядок групп как в FACETS, пустые группы прочь):
   состояние полки собирается и из адреса (applyShelfUrl), и тот же отбор, записанный в
   settings в другом порядке или с пустой группой от снятого фильтра, иначе считался бы
   другим списком — и возврат из книги терял место. */
const facetsCanon = () => { const f = settings.shelfFacets || {}; return FACETS.map(x => [x.key, f[x.key] || []]).filter(([, v]) => v.length); };
const shelfSig = () => JSON.stringify([shelfKind(), settings.shelfCat, facetsCanon(), shelfQuery, shelfSort(), settings.shelfView, shelfStatus, shelfLen, shelfForm]);
function leaveShelf() {
  if (onShelf) shelfReturn = { y: window.scrollY, n: shelfDrawn, sig: shelfSig() };
  onShelf = false;
  wantedMiss = null;   // сам открыл другую запись — ту, что была в адресе, больше не ждём (retryWanted)
}

function renderBookList(shown, view, host, минимум = 0) {
  if (shelfObserver) { shelfObserver.disconnect(); shelfObserver = null; }
  if (shelfOnScroll) { window.removeEventListener('scroll', shelfOnScroll); shelfOnScroll = null; }

  // feed — лента статей; mixed — та же лента, но с книгами (общая полка); три остальных — книжные
  const make = view === 'mixed' ? e => articleItem(e, true) : view === 'feed' ? e => articleItem(e)
    : view === 'spines' ? spineItem : view === 'list' ? listItem : coverItem;
  const box = document.createElement('div');
  box.className = view === 'feed' || view === 'mixed' ? 'artfeed' : view === 'spines' ? 'spineshelf' : view === 'list' ? 'booklist' : 'shelf';
  host.appendChild(box);

  const sentinel = document.createElement('div');
  sentinel.className = 'shelf-sentinel';
  host.appendChild(sentinel);

  let i = 0;

  /* Одной порции может не хватить, чтобы дотянуться до низа экрана. Наблюдатель сам
     об этом не сообщит: он срабатывает на ИЗМЕНЕНИЕ пересечения, а маячок как был
     виден, так и остался. Поэтому после каждой порции переподписываемся — наблюдатель
     заново проверит маячок и позовёт нас, если тот всё ещё в кадре.

     ⚠️ Не заменять это на цикл «досыпать, пока getBoundingClientRect выше сгиба»:
     такой цикл синхронный, меряет раскладку на каждой итерации и в худшем случае
     отрисовывает весь список разом — то есть ровно то, от чего мы уходим. Проверено
     на 3000 книг: вкладка вешалась намертво. Здесь же между порциями отдаём кадр
     браузеру, и прокрутка остаётся живой. */
  const pump = (сколько = SHELF_CHUNK) => {
    const end = Math.min(i + сколько, shown.length);
    const frag = document.createDocumentFragment();
    for (; i < end; i++) frag.appendChild(make(shown[i]));
    box.appendChild(frag);
    shelfDrawn = i;

    if (i >= shown.length) {
      if (shelfObserver) { shelfObserver.disconnect(); shelfObserver = null; }
      if (shelfOnScroll) { window.removeEventListener('scroll', shelfOnScroll); shelfOnScroll = null; }
      sentinel.remove();
      return;
    }
    /* Переподписка синхронная, без requestAnimationFrame: в фоновой вкладке кадры не
       выдаются вовсе, и досыпка на rAF там встала бы намертво. Наблюдатель сообщает
       асинхронно, поэтому браузер всё равно успевает отрисовать порцию между вызовами,
       а цикл сам останавливается, как только маячок уходит из кадра. */
    if (shelfObserver && sentinel.isConnected) {
      shelfObserver.unobserve(sentinel);
      shelfObserver.observe(sentinel);
    }
  };

  shelfObserver = new IntersectionObserver(entries => {
    if (entries.some(x => x.isIntersecting)) pump();   // без аргумента: наблюдатель передал бы свой
  }, { rootMargin: '400px' });
  shelfObserver.observe(sentinel);

  /* Запасной путь. IntersectionObserver — основной, но он не везде доходит: в части
     встроенных webview его придушивают, а в фоновой вкладке не доставляют вовсе.
     Здесь ровно ОДИН замер на событие прокрутки и никакого цикла: досыпали порцию —
     маячок ушёл вниз, следующее событие уже ничего не сделает, пока не долистают. */
  shelfOnScroll = () => {
    if (sentinel.isConnected && sentinel.getBoundingClientRect().top < window.innerHeight + 400) pump();
  };
  window.addEventListener('scroll', shelfOnScroll, { passive: true });

  // при возврате на полку первая порция — столько, сколько было отрисовано до ухода:
  // иначе вернуть прокрутку некуда, списка там ещё нет
  shelfDrawn = 0;
  pump(Math.max(SHELF_CHUNK, Math.min(минимум, SHELF_RESTORE_MAX)));
}

/* ===== общая полка: записи по темам (2026-11-23, sw v94) =====
   Макет, одобренный хозяином 15.11: заголовок темы, справа «всё по теме», под ним книги и
   статьи этой темы вперемешку. Тема — узел дерева на уровень ниже выбранного раздела: на
   корне — «Акъида», «Фикх и усуль»…, внутри «Фикха» — его подразделы; записи, стоящие в
   самом выбранном разделе, — первой группой под его именем. В группе — до MIX_GROUP_MAX
   записей: «всё по теме» выбирает тему, и там она раскрыта целиком. Группа одна (лист
   дерева) или идёт поиск — группы не нужны: плоский список порциями, как раньше.
   Порядок групп — как в taxonomy.json (авторская расстановка), без раздела — в конце. */
const MIX_GROUP_MAX = 4;
/* Какие записи темы показать в её группе. Первые по порядку — но тип, который в теме есть,
   не должен пропасть: у книг нет даты, при «сначала новые» они всегда в конце, и четыре
   свежие статьи заслоняли бы книгу по той же теме. Тогда последнее место отдаём первой
   записи недостающего типа; порядок внутри группы остаётся порядком списка. */
function mixPick(записи) {
  if (записи.length <= MIX_GROUP_MAX) return записи;
  const взяли = записи.slice(0, MIX_GROUP_MAX);
  for (const k of KINDS) {
    if (взяли.some(e => kindOf(e) === k.id)) continue;
    const первая = записи.find(e => kindOf(e) === k.id);
    if (!первая) continue;
    // заменяем последнюю запись того типа, которого взято больше всего
    const много = KINDS.map(t => t.id).sort((a, b) => взяли.filter(e => kindOf(e) === b).length - взяли.filter(e => kindOf(e) === a).length)[0];
    let i = взяли.length - 1;
    while (i >= 0 && kindOf(взяли[i]) !== много) i--;
    if (i >= 0) взяли.splice(i, 1);
    взяли.push(первая);
  }
  const место = new Map(записи.map((e, i) => [e, i]));
  return взяли.sort((a, b) => место.get(a) - место.get(b));
}
function renderMixed(shown, host, минимум = 0) {
  const cat = Array.isArray(settings.shelfCat) ? settings.shelfCat : [];
  // ключ группы: 'n:<тема>' — подраздел; 'self' — записи в самом выбранном разделе; 'none' — без раздела
  const группы = new Map();
  for (const e of shown) {
    const p = bookCatPath(e);
    let ключ, имя, путь;
    if (p.length > cat.length) { имя = p[cat.length]; путь = [...cat, имя]; ключ = 'n:' + имя; }
    else if (cat.length) { имя = cat[cat.length - 1]; путь = cat.slice(); ключ = 'self'; }
    else { имя = 'Без раздела'; путь = null; ключ = 'none'; }
    const г = группы.get(ключ) || группы.set(ключ, { имя, путь, записи: [] }).get(ключ);
    г.записи.push(e);
  }
  if (shelfQuery || группы.size < 2) { renderBookList(shown, 'mixed', host, минимум); return; }

  // досыпка порциями здесь не нужна (в каждой группе не больше MIX_GROUP_MAX) — гасим прежнюю
  if (shelfObserver) { shelfObserver.disconnect(); shelfObserver = null; }
  if (shelfOnScroll) { window.removeEventListener('scroll', shelfOnScroll); shelfOnScroll = null; }

  // порядок тем — как в taxonomy.json; сам раздел — первым, «без раздела» — последним
  const порядок = new Map();
  taxNodes.forEach((n, i) => { if (!порядок.has(n.name)) порядок.set(n.name, i); });
  const вес = ([ключ, г]) => (ключ === 'self' ? -1 : ключ === 'none' ? 1e9 : порядок.has(г.имя) ? порядок.get(г.имя) : 1e8);
  const ряд = [...группы].sort((a, b) => вес(a) - вес(b) || cmpRu(a[1].имя, b[1].имя));

  let нарисовано = 0;
  for (const [ключ, { имя, путь, записи }] of ряд) {
    const sec = document.createElement('section');
    sec.className = 'mix-group';
    const head = document.createElement('div');
    head.className = 'mix-head';
    const h = document.createElement('h2');
    h.className = 'mix-title';
    h.textContent = имя;
    const n = document.createElement('span');
    n.className = 'chip-n';
    n.textContent = записи.length;
    h.appendChild(n);
    head.appendChild(h);
    // «всё по теме» — когда тема шире своей группы: что-то не показано или у неё есть подтемы
    const глубже = путь && записи.some(e => bookCatPath(e).length > путь.length);
    if (ключ.startsWith('n:') && (записи.length > MIX_GROUP_MAX || глубже)) {
      const all = document.createElement('button');
      all.type = 'button';
      all.className = 'mix-all';
      all.textContent = 'всё по теме ›';   // сколько всего — уже в заголовке темы
      all.addEventListener('click', () => { settings.shelfCat = путь; saveSettings(); renderLibrary(); });
      head.appendChild(all);
    }
    sec.appendChild(head);
    const box = document.createElement('div');
    box.className = 'artfeed';
    const видно = mixPick(записи);
    for (const e of видно) box.appendChild(articleItem(e, true));
    нарисовано += видно.length;
    sec.appendChild(box);
    // у группы самого раздела и «без раздела» перейти глубже некуда — остальное раскрываем на месте
    if (!ключ.startsWith('n:') && записи.length > видно.length) {
      const ещё = document.createElement('button');
      ещё.type = 'button';
      ещё.className = 'mix-more';
      ещё.textContent = `Показать ещё ${записи.length - видно.length}`;
      ещё.addEventListener('click', () => {
        box.innerHTML = '';
        for (const e of записи) box.appendChild(articleItem(e, true));
        ещё.remove();
      });
      sec.appendChild(ещё);
    }
    host.appendChild(sec);
  }
  shelfDrawn = нарисовано;
}

/* ===== адрес полки: вкладка, раздел и отбор — в адресной строке (SPEC 5.9) =====
   ?tab=articles&cat=fiqh-ibadat&read=none&tags=намаз&q=фатиха
   Зачем: ссылку на «Фикх, непрочитанное» можно сохранить в закладки или отправить, и она
   откроет тот же список. Раньше у полки был один адрес на всё.
   Правила:
   — пишем в адрес только то, что отличается от обычного: общая полка без отбора — чистый адрес;
   — есть хоть один параметр полки — адрес задаёт её целиком, а чего в нём нет, то обычное
     (общая полка, без раздела и отбора). Иначе ссылка «Фикх» открылась бы у другого
     человека с его фильтрами;
   — чистый адрес при запуске — «полка, какой её оставили» (раздел и фильтры лежат
     в settings; адрес запуска у установленной читалки всегда чистый). А на шаге по истории
     чистый адрес — «полка без отбора»: адрес каждой записи истории держим в актуальном виде
     (writeShelfUrl), и чистым он остаётся, только если отбора на ней не было;
   — порядок и вид списка в адрес не идут: это привычка читателя, а не отбор;
   — раздел — по id узла taxonomy.json, а не по названию: названия правятся;
   — адрес меняем через replaceState: отбор — не переход, и «назад» с полки не должен
     ходить по каждому нажатому чипу. */
const SHELF_READ = ['none', 'reading', 'done'], SHELF_LEN = ['short', 'long'], SHELF_FORM = ['brief', 'full'];
const shelfParams = () => ['tab', 'cat', 'q', 'read', 'len', 'form', ...FACETS.map(f => f.key)];
function catIdOf(path) {
  if (!path.length) return null;
  for (const n of taxNodes) {
    const p = catPathNames(n.id);
    if (p.length === path.length && p.every((seg, i) => seg === path[i])) return n.id;
  }
  return null;
}
function shelfUrl() {
  const вид = shelfKind();
  const p = new URLSearchParams();
  const id = catIdOf(Array.isArray(settings.shelfCat) ? settings.shelfCat : []);
  if (id) p.set('cat', id);
  if (shelfStatus !== 'all') p.set('read', shelfStatus);
  if (shelfLen !== 'any') p.set('len', shelfLen);
  if (shelfForm !== 'any') p.set('form', shelfForm);
  for (const [key, vals] of facetsCanon()) for (const v of vals) p.append(key, v);
  if (shelfQuery) p.set('q', shelfQuery);
  // тип называем, только когда выбран отбор «Книги» или «Статьи»: общая полка — без tab
  const s = p.toString();
  const tab = вид === 'all' ? '' : 'tab=' + (вид === 'article' ? 'articles' : 'books');
  return location.pathname + (tab || s ? '?' + [tab, s].filter(Boolean).join('&') : '');
}
// состояние полки из адреса; false — адрес чистый, и полка остаётся какой была (запуск)
function applyShelfUrl(params, изИстории = false) {
  if (!изИстории && !shelfParams().some(k => params.has(k))) return false;
  // старые ссылки (до общей полки) с ?tab= открываются тем же списком — теперь как отбор
  shelfType = params.get('tab') === 'articles' ? 'article' : params.get('tab') === 'books' ? 'book' : 'all';
  const cat = params.get('cat');
  const свой = Array.isArray(settings.shelfCat) ? settings.shelfCat : [];
  if (cat && taxById.has(cat)) settings.shelfCat = catPathNames(cat);
  // раздел, которого нет в дереве (переименовали, или дерево не загрузилось), адресом не
  // выразить: в адресе его нет не потому, что его сняли, — оставляем как есть
  else if (!(свой.length && !catIdOf(свой))) settings.shelfCat = [];
  const facets = {};
  for (const f of FACETS) {
    const vals = [...new Set(params.getAll(f.key).filter(Boolean))].slice(0, 30);
    if (vals.length) facets[f.key] = vals;
  }
  settings.shelfFacets = facets;
  shelfQuery = (params.get('q') || '').trim().slice(0, 200);
  shelfStatus = SHELF_READ.includes(params.get('read')) ? params.get('read') : 'all';
  // по самому адресу, не по shelfKind(): каталог мог ещё не загрузиться, и статей «нет»
  const статьи = shelfType === 'article';
  shelfLen = статьи && SHELF_LEN.includes(params.get('len')) ? params.get('len') : 'any';
  shelfForm = статьи && SHELF_FORM.includes(params.get('form')) ? params.get('form') : 'any';
  saveSettings();
  return true;
}
/* Записать состояние полки в адрес текущей записи истории. Поверх полки может лежать маркер
   открытой панели (openOverlay) — тогда пишем в него, а когда маркер уйдёт, popstate позовёт
   нас ещё раз: иначе под маркером остался бы адрес до правки. */
let shelfUrlTimer = null;
function writeShelfUrl() {
  clearTimeout(shelfUrlTimer);
  shelfUrlTimer = null;
  if (!onShelf) return;
  // на полке оказались вместо записи из адреса (её ещё нет в реестре) — адрес нужен retryWanted;
  // а если в адресе её уже нет (ушли «домой»), ждать больше нечего
  if (wantedMiss) {
    const сейчас = new URLSearchParams(location.search);
    if (сейчас.get('book') === wantedMiss || сейчас.get('info') === wantedMiss) return;
    wantedMiss = null;
  }
  const url = shelfUrl();
  if (url === location.pathname + location.search) return;
  // Safari разрешает менять адрес не чаще ста раз за полминуты и бросает ошибку — допишем чуть позже
  try { history.replaceState(history.state, '', url); }
  catch { shelfUrlTimer = setTimeout(writeShelfUrl, 3000); }
}
/* Из paint адрес пишем с задержкой. Набор запроса перерисовывает список на каждую паузу, и
   адрес менялся бы несколько раз в секунду — так упираются в лимит Safari, а отказавшая
   запись оставляет в истории устаревший адрес: «назад» из книги вернул бы полку со старым
   запросом. С задержкой в 400 мс правок не больше двух-трёх в секунду. */
function writeShelfUrlSoon() {
  clearTimeout(shelfUrlTimer);
  shelfUrlTimer = setTimeout(writeShelfUrl, 400);
}
// перед новым шагом истории отложенное дописываем сразу: адрес должен лечь в запись полки, а не в следующую
function flushShelfUrl() { if (shelfUrlTimer) writeShelfUrl(); }
/* Все переходы (книга, карточка, «домой») кладут шаг истории через эту функцию. */
function navPush(url) {
  flushShelfUrl();
  history.pushState({}, '', url);
}

/* `opts.keep` — перерисовать полку на месте, не дёргая прокрутку (обновился реестр). */
function renderLibrary(opts = {}) {
  let вернуть = null;
  if (opts.keep && onShelf) вернуть = { y: window.scrollY, n: shelfDrawn };
  else if (shelfReturn && shelfReturn.sig === shelfSig()) вернуть = shelfReturn;
  shelfReturn = null;
  // столько записей разом не рисуем, а без них прокрутке некуда встать — честнее начать сверху
  if (вернуть && вернуть.n > SHELF_RESTORE_MAX) вернуть = null;
  if (!$('#comic').hidden) { $('#comic').hidden = true; document.body.classList.remove('comic-open'); }
  if (!$('#razbor').hidden) { $('#razbor').hidden = true; document.body.classList.remove('razbor-open'); }
  document.body.dataset.view = 'library';
  syncTopbar();
  if (mtModeOn()) setMtMode(false);   // режим перевода живёт только внутри книги
  book = null;
  leaveReading();
  document.title = 'Библиотека Таухид';
  $('#chapter-title').textContent = library.length ? 'Библиотека Таухид' : 'Список книг пуст';
  stream.innerHTML = '';

  const open = e => () => { navPush('?book=' + encodeURIComponent(e.id)); openBook(e); };

  renderTree(); // боковое дерево навигации (в #cat-tree)

  goalStripInto(stream);   // «Цель на день»: полоска над «Продолжить»; цель выключена — ничего

  // ряд «Продолжить»: начатое и не дочитанное, свежее — первым
  const начатые = [];
  for (const e of library) if (readState(e) === 'reading') начатые.push({ e, l: getLast(e.id) });
  начатые.sort((a, b) => b.l.ts - a.l.ts);
  if (начатые.length) stream.appendChild(continueRow(начатые.slice(0, CONT_MAX), open));

  // ── классификатор: дерево категорий + фасеты (по полям записи index.json) ──
  const cat = Array.isArray(settings.shelfCat) ? settings.shelfCat : (settings.shelfCat = []);
  const facets = (settings.shelfFacets && typeof settings.shelfFacets === 'object') ? settings.shelfFacets : (settings.shelfFacets = {});
  /* Тип записи — не вкладка, а отбор в ряду чипов (см. shelfType): по умолчанию на полке всё
     вместе по темам. Отбор «Статьи» снимают — снимаются и чипы, которые есть только у статей. */
  const вид = shelfKind();
  if (вид !== 'article') { shelfLen = 'any'; shelfForm = 'any'; }
  const типы = shelfTypes();

  /* Разделы чипами — для узкого экрана, где дерево разделов спрятано в меню (на широком оно
     стоит колонкой слева, и чипы скрыты стилем). Только верхний уровень и только разделы,
     где в этой вкладке что-то есть; глубже — по-прежнему через дерево. */
  const корни = taxNodes.filter(n => !n.parent)
    .map(n => ({ n, сколько: library.filter(e => ofType(e, вид) && bookCatPath(e)[0] === n.name).length }))
    .filter(x => x.сколько);
  if (корни.length > 1) {
    const sec = document.createElement('div');
    sec.className = 'sec-chips';
    // «Все темы» первым: по макету тема — главный выбор на полке, и снять его должно быть чем
    sec.appendChild(chipEl(kindMeta(вид).all, !cat.length, () => {
      if (!cat.length) return;
      settings.shelfCat = []; saveSettings(); renderLibrary();
    }, library.filter(e => ofType(e, вид)).length));
    for (const { n, сколько } of корни) {
      const тут = cat[0] === n.name;              // выбран этот раздел или что-то в его глубине
      const ровно = тут && cat.length === 1;
      sec.appendChild(chipEl(n.name, тут, () => {
        // выбран сам раздел — снять отбор; выбран подраздел — подняться к разделу
        settings.shelfCat = ровно ? [] : [n.name]; saveSettings(); renderLibrary();
      }, сколько));
    }
    stream.appendChild(sec);
  }

  const panel = document.createElement('div');
  panel.className = 'classifier' + (cat.length ? '' : ' at-root');

  // хлебные крошки по выбранному пути дерева
  const crumbs = document.createElement('div');
  crumbs.className = 'crumbs';
  const addCrumb = (label, depth) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'crumb' + (depth === cat.length ? ' active' : '');
    b.textContent = label;
    b.addEventListener('click', () => { settings.shelfCat = cat.slice(0, depth); saveSettings(); renderLibrary(); });
    crumbs.appendChild(b);
  };
  addCrumb(kindMeta(вид).all, 0);
  cat.forEach((seg, i) => {
    const sep = document.createElement('span'); sep.className = 'crumb-sep'; sep.textContent = '›'; crumbs.appendChild(sep);
    addCrumb(seg, i + 1);
  });
  panel.appendChild(crumbs);

  // записи открытой вкладки в текущей ветке дерева
  const underCatAll = library.filter(e => entryInCat(e, cat));   // все типы — для чипов «Книги» и «Статьи»
  const underCat = underCatAll.filter(e => ofType(e, вид));

  // навигация по подкатегориям — в боковом дереве (#cat-tree); фасеты — в нижней
  // панели фильтров (#filter-sheet). На основном экране остаётся только крошка.
  stream.appendChild(panel);

  // переключатель видов (запоминается в settings.shelfView) — только у книг; статьи всегда лентой
  const bookView = ['covers', 'spines', 'list'].includes(settings.shelfView) ? settings.shelfView : (settings.shelfView = 'covers');
  const view = вид === 'article' ? 'feed' : вид === 'book' ? bookView : 'mixed';

  /* Панель полки: поиск, порядок, виды, счётчик. Строится ОДИН раз, а при вводе
     перерисовывается только список — иначе поле поиска пересоздавалось бы на каждой
     букве и теряло фокус вместе с кареткой. */
  const bar = document.createElement('div');
  bar.className = 'shelf-bar';

  /* ⚠ Поля поиска на полке НЕТ в разметке до первого нажатия — и это не
     украшение, а лечение.

     У сайта есть форма входа (#acc-email, type=email); Chrome запомнил адрес
     и лил его в первое подходящее текстовое поле на полке. Полка фильтровалась
     по чужой строке и выглядела пустой — «книги пропали». Не помогли ни
     autocomplete="off" (для полей, которые менеджер паролей счёл именем
     пользователя, Chrome его игнорирует), ни уборка значения после загрузки
     (Chrome заполняет снова). Единственное, что работает наверняка: заполнять
     нечего, если поля на загрузке не существует. Тем же и объясняется, почему
     поиск в оверлее (#search-input) почтой никогда не забивался — он скрыт.

     readonly-до-касания не берём: он глушит автозаполнение, но на части
     мобильных браузеров мешает открытию клавиатуры, а цена ошибки — неработающий
     поиск на телефоне. */
  const поиск = document.createElement('div');
  поиск.className = 'shelf-qwrap';
  let q = null, qTimer = null;

  const открытьПоиск = (значение = '') => {
    if (q) { q.focus(); return; }
    поиск.innerHTML = '';
    q = document.createElement('input');
    q.type = 'search';
    q.className = 'shelf-search';
    q.placeholder = 'Название, автор, тема…';
    q.value = значение;
    q.autocomplete = 'off';
    q.spellcheck = false;
    q.setAttribute('enterkeyhint', 'search');
    q.setAttribute('aria-label', 'Поиск по полке');
    guardAutofill(q);   // запрос пережил перерисовку — поле стоит в разметке сразу, без нажатия
    q.addEventListener('input', () => {
      shelfQuery = q.value.trim();
      clearTimeout(qTimer);
      qTimer = setTimeout(paint, 120);   // не перерисовывать список на каждое нажатие
    });
    q.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      shelfQuery = '';
      закрытьПоиск();
      paint();
    });
    поиск.appendChild(q);
    q.focus();
  };

  const закрытьПоиск = () => {
    q = null;
    поиск.innerHTML = '';
    const кнопка = document.createElement('button');
    кнопка.type = 'button';
    кнопка.className = 'shelf-qbtn';
    icoLabel(кнопка, 'search', 'Поиск');
    кнопка.title = 'Поиск по полке: название, автор, тема';
    кнопка.addEventListener('click', () => открытьПоиск());
    поиск.appendChild(кнопка);
  };

  закрытьПоиск();
  if (shelfQuery) открытьПоиск(shelfQuery);   // запрос пережил перерисовку — поле нужно сразу

  const sort = document.createElement('select');
  sort.className = 'shelf-sort';
  sort.setAttribute('aria-label', вид === 'article' ? 'Порядок статей' : вид === 'book' ? 'Порядок книг' : 'Порядок записей');
  for (const s of sortsFor(вид)) {
    const o = document.createElement('option');
    o.value = s.id; o.textContent = s.label;
    if (s.id === shelfSort(вид)) o.selected = true;
    sort.appendChild(o);
  }

  const sw = document.createElement('div'); sw.className = 'view-switch';
  for (const [v, ico, lab] of [['covers', 'grid', 'Обложки'], ['spines', 'library', 'Корешки'], ['list', 'list', 'Список']]) {
    const b = document.createElement('button'); b.type = 'button';
    b.className = 'vs-btn' + (v === view ? ' active' : '');
    b.title = lab; b.setAttribute('aria-label', lab); b.appendChild(svgIco(ico));
    b.addEventListener('click', () => { settings.shelfView = v; saveSettings(); renderLibrary(); });
    sw.appendChild(b);
  }

  /* Фильтры — кнопкой прямо в панели полки, с подписью и счётчиком. В шапке
     она была глифом ⛃ среди десятка иконок: не видно и непонятно, для чего. */
  const filt = document.createElement('button');
  filt.type = 'button';
  filt.id = 'btn-filter';
  filt.className = 'shelf-filter';
  filt.title = 'Отбор по признакам: одобрение, готовность, язык, автор, тема';
  filt.innerHTML = '<svg class="ico" aria-hidden="true"><use href="#i-filter"/></svg> Фильтры<span id="filter-count" class="filter-badge" hidden></span>';
  filt.addEventListener('click', () => { renderFilterSheet(); openOverlay($('#filter-sheet')); });

  const count = document.createElement('span');
  count.className = 'shelf-count';

  if (вид !== 'book') sw.hidden = true;   // обложки, корешки, список — только у книг; лента одна
  bar.append(поиск, sort, sw, filt, count);
  stream.appendChild(bar);
  updateFilterBadge();

  const chipsRow = document.createElement('div');
  chipsRow.className = 'shelf-chips';
  stream.appendChild(chipsRow);

  const body = document.createElement('div');
  body.className = 'shelf-body';
  stream.appendChild(body);

  const paint = (минимум = 0) => {
    // всё, кроме чипов: раздел, фильтры, запрос — от этого списка считаются и числа на чипах
    const основаВсе = underCatAll.filter(e => entryMatchesFacets(e, facets) && entryMatchesQuery(e, shelfQuery));
    const основа = основаВсе.filter(e => ofType(e, вид));
    drawChips(основа, основаВсе);
    const shown = sortShelf(основа.filter(entryMatchesChips), shelfSort(вид));
    // «показано из скольких» — иначе непонятно, фильтр отсёк или книг столько и есть
    count.textContent = shown.length === underCat.length
      ? `${underCat.length}`
      : `${shown.length} / ${underCat.length}`;
    body.innerHTML = '';
    /* Запрос ищет в выбранном типе, а нужное может быть другого: искали статью, стоя в отборе
       «Книги». Молча показать «ничего не нашлось» — значит соврать: говорим, сколько нашлось
       среди остальных, и снимаем отбор по типу одним касанием, с тем же запросом. */
    if (shelfQuery && вид !== 'all') {
      const там = основаВсе.filter(e => !ofType(e, вид)).length;
      if (там) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'shelf-other';
        b.textContent = `Ещё ${там} ${вид === 'book' ? 'среди статей' : 'среди книг'} по этому запросу ›`;
        b.addEventListener('click', () => { shelfType = 'all'; renderLibrary(); });
        body.appendChild(b);
      }
    }
    /* Поле на полке ищет по названиям, авторам и темам — ответ мгновенный. А нужное слово
       могло быть в самом тексте: тот же запрос в одно касание уходит в общий поиск. Над
       списком — чтобы было видно всегда; под «ничего не нашлось» — как следующий шаг. */
    let вТексте = null;
    if (normalize(shelfQuery).trim().length >= 2) {
      вТексте = document.createElement('button');
      вТексте.type = 'button';
      вТексте.className = 'shelf-other shelf-intext';
      вТексте.textContent = `Искать «${shelfQuery}» в тексте книг и статей ›`;
      вТексте.addEventListener('click', () => openSearch(shelfQuery));
      if (shown.length) body.appendChild(вТексте);
    }
    // «Начните отсюда» — только над полным списком: под отбором и поиском оно мешало бы
    if (!shelfQuery && shelfStatus === 'all' && shelfLen === 'any' && shelfForm === 'any' && !activeFilterCount()) {
      const закреп = underCat.filter(e => e.pinned)
        .sort((a, b) => (Number(a.pinned) || 0) - (Number(b.pinned) || 0));
      if (закреп.length) body.appendChild(pinnedBlock(закреп));
    }
    if (!shown.length) {
      const m = document.createElement('div');
      m.className = 'shelf-empty';
      m.textContent = shelfQuery ? `По названиям, авторам и темам ничего не нашлось: «${shelfQuery}».` : `По выбранным фильтрам ${kindMeta(вид).gen} нет.`;
      body.appendChild(m);
      if (вТексте) body.appendChild(вТексте);
    } else {
      const м = typeof минимум === 'number' ? минимум : 0;
      if (view === 'mixed') renderMixed(shown, body, м);
      else renderBookList(shown, view, body, м);
    }
    writeShelfUrlSoon();   // запрос и чипы меняют только список — адрес обновляем здесь же
  };

  sort.addEventListener('change', () => {
    settings[sortKey(вид)] = sort.value;
    saveSettings();
    paint();
  });

  /* Чипы. Показываем только те, что действительно отбирают: чип, под которым пусто или весь
     список, лишь занимает место (у пришедшего впервые «Не читал» — это всё, остальное —
     ничего, и ряда нет вовсе). Число на чипе — сколько записей окажется в списке по нажатию:
     считается по тому же списку, что и сам список (раздел, фильтры, запрос), с учётом
     соседней группы чипов и без своей — как счётчики в панели фильтров. Поэтому ряд
     перерисовывается вместе со списком (зовёт paint). */
  const drawChips = (основа, основаВсе = основа) => {
    const фокус = chipsRow.contains(document.activeElement) ? document.activeElement : null;
    chipsRow.innerHTML = '';
    const есть = [];
    /* «Книги» и «Статьи» — первыми: это бывшие вкладки. Число — по всем типам с учётом
       состояния чтения (длина и форма есть только у статей и при смене типа сбрасываются). */
    if (типы.length > 1) {
      const поТипу = основаВсе.filter(statusOk);
      for (const k of типы) {
        const n = поТипу.filter(e => kindOf(e) === k.id).length;
        if ((n && n < поТипу.length) || вид === k.id) есть.push({ что: 'kind', id: k.id, имя: k.tab, n });
      }
    }
    // у каждой группы свой счёт: по соседним группам, без своей
    const поДлине = основа.filter(e => lenOk(e) && formOk(e));
    const поСостоянию = основа.filter(e => statusOk(e) && formOk(e));
    const поФорме = основа.filter(e => statusOk(e) && lenOk(e));
    for (const [id, имя] of [['none', 'Не читал'], ['reading', 'Читаю'], ['done', 'Прочитано']]) {
      const n = поДлине.filter(e => readState(e) === id).length;
      if ((n && n < поДлине.length) || shelfStatus === id) есть.push({ что: 'status', id, имя, n });
    }
    if (вид === 'article') for (const [id, имя] of [['brief', 'Краткие ответы'], ['full', 'Исследования']]) {
      const n = поФорме.filter(e => (id === 'brief') === isBrief(e)).length;
      if ((n && n < поФорме.length) || shelfForm === id) есть.push({ что: 'form', id, имя, n });
    }
    if (вид === 'article') for (const [id, имя] of [['short', 'Короткие'], ['long', 'Длинные']]) {
      const n = поСостоянию.filter(e => lenIs(e, id)).length;
      if ((n && n < поСостоянию.length) || shelfLen === id) есть.push({ что: 'len', id, имя, n });
    }
    chipsRow.hidden = !есть.length;
    /* «Фильтры» стоят первыми в ряду чипов: и то и другое — отбор, а панель полки без этой
       кнопки умещается на телефоне в одну строку. Чипов нет — кнопка остаётся в панели. */
    if (!есть.length) {
      if (filt.parentNode !== bar) bar.insertBefore(filt, count);
      if (фокус === filt) filt.focus({ preventScroll: true });
      return;
    }
    chipsRow.appendChild(filt);
    chipsRow.appendChild(chipEl('Все', вид === 'all' && shelfStatus === 'all' && shelfLen === 'any' && shelfForm === 'any', () => {
      shelfStatus = 'all'; shelfLen = 'any'; shelfForm = 'any';
      // тип меняет вид списка (обложки, лента, по темам) — тут нужна полка целиком, не только список
      if (вид !== 'all') { shelfType = 'all'; renderLibrary(); } else paint();
    }));
    for (const ч of есть) {
      const активен = ч.что === 'kind' ? вид === ч.id
        : ч.что === 'status' ? shelfStatus === ч.id : ч.что === 'form' ? shelfForm === ч.id : shelfLen === ч.id;
      chipsRow.appendChild(chipEl(ч.имя, активен, () => {
        if (ч.что === 'kind') { shelfType = активен ? 'all' : ч.id; renderLibrary(); return; }
        // повторное нажатие снимает отбор — отдельной кнопки «сбросить» не нужно
        if (ч.что === 'status') shelfStatus = активен ? 'all' : ч.id;
        else if (ч.что === 'form') shelfForm = активен ? 'any' : ч.id;
        else shelfLen = активен ? 'any' : ч.id;
        paint();
      }, ч.n));
    }
    // ряд пересоздан — фокус с клавиатуры возвращаем туда же
    if (фокус === filt) filt.focus({ preventScroll: true });
    else if (фокус) for (const b of chipsRow.querySelectorAll('.chip')) if (b.dataset.chip === фокус.dataset.chip) { b.focus({ preventScroll: true }); break; }
  };
  paint(вернуть ? вернуть.n : 0);
  // подпись внизу полки (почта — только в «О приложении», не на главной)
  const brand = document.createElement('div');
  brand.className = 'brand';
  brand.textContent = 'Библиотека Таухид';
  stream.appendChild(brand);
  // новый список начинается сверху; возврат из книги и перерисовка на месте — там, где были
  // возврат — сразу на место: плавная прокрутка (html { scroll-behavior: smooth }) здесь
  // была бы поездкой через весь список на глазах у читателя
  if (вернуть) window.scrollTo({ top: вернуть.y, behavior: 'instant' });
  else window.scrollTo(0, 0);
  onShelf = true;
  writeShelfUrl();
}

/* Оглавление на карточке книги. Раньше карточка говорила «глав: 37» и вела только в
   начало или к месту, где остановились: чтобы попасть в нужную главу, книгу надо было
   открыть, найти значок оглавления и выбрать главу там. Теперь из чего книга состоит —
   видно сразу, и в главу один шаг. Дерево — по `level`, записи-группы (без файла) стоят
   подзаголовками. Длинный список свёрнут, но не тогда, когда читатель остановился в
   скрытой части: глава с пометкой «вы здесь» должна быть на виду.
   `перейти(i)` — открыть главу; null — читать нельзя (черновик), строки не нажимаются. */
const BI_TOC_FOLD = 12;
function bookInfoToc(entry, manifest, перейти) {
  const главы = Array.isArray(manifest && manifest.chapters) ? manifest.chapters : [];
  // у черновика текста ещё нет, и файлов у глав может не быть: там глава — всё, что не подзаголовок
  const глава = ch => (entry.draft ? !!ch && !ch.header : chHasFile(ch));
  const читаемых = главы.filter(глава).length;
  if (читаемых < 2) return null;
  const l = getLast(entry.id);
  const тут = l && Number.isInteger(l.chapter) && глава(главы[l.chapter]) && stateOf(l) !== 'none' ? l.chapter : -1;
  const box = document.createElement('nav');
  box.className = 'bi-toc';
  box.setAttribute('aria-label', 'Оглавление');
  const h = document.createElement('div');
  h.className = 'bi-toc-h';
  // карточка бывает и у статьи (черновик): у неё не главы, а разделы
  h.textContent = `Оглавление · ${читаемых} ` + (kindOf(entry) === 'article'
    ? plural(читаемых, 'раздел', 'раздела', 'разделов') : plural(читаемых, 'глава', 'главы', 'глав'));
  box.appendChild(h);
  главы.forEach((ch, i) => {
    const файл = глава(ch);
    const row = document.createElement(файл && перейти ? 'button' : 'div');
    if (файл && перейти) row.type = 'button';
    row.className = (файл ? 'bi-toc-item' : 'bi-toc-group') + (i === тут ? ' current' : '') + (i >= BI_TOC_FOLD ? ' extra' : '');
    row.style.paddingInlineStart = (0.1 + chLevel(ch) * 0.9) + 'rem';
    const t = document.createElement('span');
    t.className = 'bi-toc-title';
    t.dir = 'auto';
    setTextSlw(t, plainOf(ch && ch.title));
    row.appendChild(t);
    if (i === тут) {
      const здесь = document.createElement('span');
      здесь.className = 'bi-toc-here';
      здесь.textContent = 'вы здесь';
      row.appendChild(здесь);
    }
    if (файл && перейти) row.addEventListener('click', () => перейти(i, i === тут));
    box.appendChild(row);
  });
  // пару лишних строк прятать незачем; и не прятать главу, на которой остановился читатель
  if (главы.length > BI_TOC_FOLD + 2 && тут < BI_TOC_FOLD) {
    box.classList.add('folded');
    const ещё = document.createElement('button');
    ещё.type = 'button';
    ещё.className = 'bi-toc-more';
    ещё.textContent = `Показать всё оглавление · ${читаемых}`;
    ещё.addEventListener('click', () => { box.classList.remove('folded'); ещё.remove(); });
    box.appendChild(ещё);
  }
  return box;
}

/* ===== карточка книги: большая обложка, автор, аннотация, кнопки чтения ===== */
async function renderBookInfo(entry) {
  leaveShelf();
  document.body.dataset.view = 'library';
  syncTopbar();
  if (mtModeOn()) setMtMode(false);
  book = null;
  leaveReading();
  document.title = entryLabel(entry);
  $('#chapter-title').textContent = entryLabel(entry);
  stream.innerHTML = '';

  // кнопка возврата к каталогу (на странице книги шапочного «домой» нет)
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'bookinfo-back';
  back.textContent = '← Библиотека';   // полка общая: вернуться — к ней, а не к «Всем книгам»
  back.addEventListener('click', () => { navPush(location.pathname); renderLibrary(); });
  stream.appendChild(back);

  // манифест книги — за автором, аннотацией и числом глав
  let manifest = null;
  const baseUrl = entry.base.endsWith('/') ? entry.base : entry.base + '/';
  // приватная книга: манифест тоже из бакета, иначе карточка теряет автора и аннотацию
  try { manifest = JSON.parse(await fetchBookText(baseUrl + 'book.json', entry.private === true)); }
  catch { /* карточка работает и без манифеста */ }

  const box = document.createElement('div');
  box.className = 'bookinfo';

  const cov = document.createElement('div');
  cov.className = 'cover bookinfo-cover';
  if (entry.cover) {
    const img = document.createElement('img');
    img.src = entry.cover;
    img.alt = entryLabel(entry);
    img.onerror = () => { img.remove(); cov.prepend(genCover(entry)); };
    cov.appendChild(img);
  } else cov.appendChild(genCover(entry));
  box.appendChild(cov);

  const meta = document.createElement('div');
  meta.className = 'bookinfo-meta';
  const h = document.createElement('h2');
  h.textContent = entryLabel(entry);
  meta.appendChild(h);
  /* Статус — в сведениях, не поверх обложки: обложка рисованная, бейджи
     перекрывали выходные данные (имя издательства, автора). На полке они
     остаются на миниатюре — там колонки сведений нет. */
  const status = document.createElement('div');
  status.className = 'bookinfo-status';
  applyBadges(status, entry, true);
  if (status.childNodes.length) meta.appendChild(status);
  const subText = entry.title && Object.values(entry.title).find(v => v && v !== entryLabel(entry));
  if (subText) {
    const sub = document.createElement('div');
    sub.className = 'bookinfo-sub';
    sub.dir = /[؀-ۿ]/.test(subText) ? 'rtl' : 'ltr';
    sub.textContent = subText;
    meta.appendChild(sub);
  }
  const author = manifest && plainOf(manifest.author);
  if (author) {
    const a = document.createElement('div');
    a.className = 'bookinfo-line';
    a.textContent = 'Автор: ' + author;
    meta.appendChild(a);
  }
  const bits = [];
  // считаем главы с текстом, как и оглавление ниже: записи-группы (без файла) — не главы
  if (manifest && Array.isArray(manifest.chapters))
    bits.push(`глав: ${manifest.chapters.filter(ch => (entry.draft ? !!ch && !ch.header : chHasFile(ch))).length}`);
  if (manifest && Array.isArray(manifest.languages) && manifest.languages.length > 1)
    bits.push('параллельный текст: ' + manifest.languages.map(l => langName(l).toLowerCase()).join(' + '));
  if (entry.tags && entry.tags.length) bits.push(entry.tags.join(', '));
  if (bits.length) {
    const b = document.createElement('div');
    b.className = 'bookinfo-line bookinfo-dim';
    b.textContent = bits.join(' · ');
    meta.appendChild(b);
  }
  if (manifest && manifest.description) {
    const d = document.createElement('p');
    d.className = 'bookinfo-desc';
    setTextSlw(d, plainOf(manifest.description));
    meta.appendChild(d);
  }

  const actions = document.createElement('div');
  actions.className = 'bookinfo-actions';
  const goRead = (opts = {}) => {
    navPush('?book=' + encodeURIComponent(entry.id));
    openBook(entry, opts);
  };
  /* `draft: true` в реестре — карточка книги есть, а текста ещё нет: показываем
     аннотацию и оглавление, но читать не даём. Нужно, чтобы объявить работу,
     не выкладывая черновик. Прямой ?book=<id> тоже уводится на карточку (route). */
  if (entry.draft) {
    const плашка = document.createElement('div');
    плашка.className = 'bookinfo-draft';
    icoLabel(плашка, 'wip', 'В разработке — текст ещё не выложен');
    actions.appendChild(плашка);
    meta.appendChild(actions);
    box.appendChild(meta);
    stream.appendChild(box);
    const план = bookInfoToc(entry, manifest, null);   // из чего книга будет состоять; читать ещё нечего
    if (план) stream.appendChild(план);
    return;
  }
  const l = getLast(entry.id);
  const primary = document.createElement('button');
  primary.type = 'button';
  primary.className = 'bookinfo-read';
  primary.textContent = l ? (l.page != null ? `Продолжить · стр. ${l.page}` : 'Продолжить') : 'Читать';
  primary.addEventListener('click', () => goRead());
  actions.appendChild(primary);
  if (l) {
    const restart = document.createElement('button');
    restart.type = 'button';
    restart.className = 'bookinfo-restart';
    restart.textContent = 'Сначала';
    restart.addEventListener('click', () => goRead({ fromStart: true }));
    actions.appendChild(restart);
  }
  meta.appendChild(actions);
  box.appendChild(meta);
  stream.appendChild(box);
  // глава, где остановились, открывается на своём месте; любая другая — с начала
  const оглавление = bookInfoToc(entry, manifest, (i, тут) => goRead(тут ? {} : { chapter: i }));
  if (оглавление) stream.appendChild(оглавление);
  window.scrollTo(0, 0);
  // закрытая книга: владельцу — кому она открыта (ждёт сеть, поэтому после показа карточки)
  bookAccessBlock(entry).then(блок => {
    if (блок && stream.contains(box)) stream.insertBefore(блок, box.nextSibling);
  }).catch(err => console.warn('«Кому открыта» не загрузилось:', err));
}

/* Уход из чтения (на полку, на карточку книги, в другую запись): поток статьи больше не
   отрисован, и её режим «одной страницей» не должен достаться следующей книге. */
function leaveReading() {
  // «Цель на день»: ушли из чтения — счёт встаёт; первым делом, пока streamOf цел и хвост засчитается
  goalSync();
  closeGlossPop();
  ttsStop();   // озвучка абзаца не должна читать дальше на полке
  singlePage = false;
  rzCache = null;     // разбор перечитаем при следующем открытии: его могли поправить
  articleShown = null;
  streamChapters = [];
  fnShown = null;
  /* Открытой записи больше нет — значит, нет и её id. Раньше `bookId` переживал уход на
     полку, и всё, что спрашивает «мы в книге?» по нему, ошибалось: поиск с полки открывался
     в границах последней книги (без названий и подписей типа в выдаче), а вырезка этой
     книги из общего списка пыталась прокрутить текст, которого на экране нет. */
  bookId = null;
  bookEntry = null;
  streamOf = null;
  document.body.classList.remove('single-page', 'toc-ready');
}

async function openBook(entry, opts = {}) {
  leaveShelf();
  leaveReading();
  bookEntry = entry;
  bookId = entry.id;
  base = entry.base.endsWith('/') ? entry.base : entry.base + '/';
  privateBook = entry.private === true;   // непубличная книга → путь через бакет
  chapterCache.clear();
  staleChapters.clear();
  comicCache.clear();
  document.body.dataset.view = 'reading';
  goalSync();   // «Цель на день»: открыт текст — пошёл счёт (если цель включена)
  syncTopbar();
  $('#chapter-title').textContent = 'Загрузка…';
  try {
    book = JSON.parse(await fetchBookText(base + 'book.json'));
  } catch (err) {
    showLoadError(`Не удалось загрузить книгу «${entry.id}»: ${err.message}`);
    $('#chapter-title').textContent = 'Ошибка';
    return;
  }
  // мягкая валидация манифеста: rtl/title опциональны, languages/chapters обязательны
  if (!Array.isArray(book.languages) || !book.languages.length ||
      !Array.isArray(book.chapters) || !book.chapters.length) {
    book = null;
    showLoadError(`Книга «${entry.id}»: в book.json нужны непустые массивы languages и chapters.`);
    $('#chapter-title').textContent = 'Ошибка';
    return;
  }
  if (!Array.isArray(book.rtl)) book.rtl = [];
  if (!book.title) book.title = { [book.languages[0]]: entry.id };
  statOpen(entry);     // счётчик открытий: только «+1», в фоне, ничего не ждём
  /* Статья читается одной страницей. Комикс (`view: comic`) листается кадрами по главам —
     этот режим сильнее: статья-комикс остаётся комиксом. */
  singlePage = kindOf(entry) === 'article' && book.view !== 'comic';
  if (!['both', ...book.languages, ...(book.languages.length > 1 ? book.languages.map(l => 'quiz:' + l) : [])].includes(settings.visibility)) settings.visibility = 'both';
  ensureFontDefaults();
  applyFonts();
  setupFontSettings();
  glForget();          // подстрочник прошлой книги к этой отношения не имеет
  loadGlossary();      // не ждём: кнопки терминов рисуются и без него, словарь догоняет
  document.title = pickTitle(book.title);
  buildToc();
  document.body.classList.add('toc-ready');   // оглавление — уже этой записи: название в шапке ведёт в него
  buildMarkPanel();
  // переход из поиска по библиотеке: открыть нужную главу и подсветить попадание
  if (opts.hit) { pendingHit = opts.hit; await loadChapter(opts.hit.ci, opts.hit.id); return; }
  /* deep-link ?c=<глава>&s=<сектор>. Глава в ссылке — с новых ссылок (shareSector): сектор
     с таким id есть в каждой главе. Старая ссылка без главы — первая глава, где он нашёлся. */
  if (opts.sector) {
    let ci = -1;
    if (Number.isInteger(opts.chapter) && book.chapters[opts.chapter] && chHasFile(book.chapters[opts.chapter])) {
      try { if ((await loadChapterData(opts.chapter)).pairs.some(p => p.id === opts.sector)) ci = opts.chapter; } catch { /* ниже */ }
    }
    if (ci < 0) ci = await chapterOfSector(opts.sector);
    if (ci >= 0) { await loadChapter(ci, opts.sector); return; }
    toast(`Сектор ${opts.sector} не найден`);
  }
  // переход в главу по номеру (из панели шарха, из пометки без сектора)
  if (Number.isInteger(opts.chapter) && opts.chapter >= 0 && opts.chapter < book.chapters.length) {
    await loadChapter(opts.chapter);
    // комикс читают кадрами: «Читать» открывает его так — и глава с карточки или из поиска тоже
    if (book && bookId === entry.id && book.view === 'comic') openComic(chapterIndex, 0);
    return;
  }
  if (opts.fromStart) { await loadChapter(0); if (book.view === 'comic') openComic(chapterIndex, 0); return; }
  const last = getLast(bookId);
  // дочитанную статью открываем сначала: возвращаться в её конец незачем, а кнопки
  // «Сначала» у статьи нет — она без карточки
  if (singlePage && last && last.pct >= READ_DONE) { await loadChapter(0); return; }
  const ci = last && Number.isInteger(last.chapter) ? last.chapter : 0;
  await loadChapter(Math.min(Math.max(ci, 0), book.chapters.length - 1), last ? last.sector : null);
  if (book.view === 'comic') openComic(chapterIndex, last && last.chapter === chapterIndex ? last.frame || 0 : 0);
}

async function chapterOfSector(secId) {
  for (let ci = 0; ci < book.chapters.length; ci++) {
    let d;
    try { d = await loadChapterData(ci); } catch { continue; }
    if (d.pairs.some(p => p.id === secId)) return ci;   // ⚠ первая подходящая; точнее — глава из ссылки (?c=)
  }
  return -1;
}

/* маршрут по ?book=<id>&c=<глава>&s=<sector>: запись из списка — читаем, иначе — библиотека.
   Тип записи в адресе не участвует: ?book=<id> открывает и книгу, и статью. */
function route(изИстории = false) {
  const params = new URLSearchParams(location.search);
  const wanted = params.get('book');
  const entry = wanted ? library.find(b => b.id === wanted) : null;
  const sector = params.get('s');
  // id сектора — только безопасные символы (sNNN/fnNNN/s050a и т.п.)
  const safeSector = sector && /^[\w-]+$/.test(sector) ? sector : null;
  const c = params.get('c');
  const chapter = c && /^\d+$/.test(c) ? Number(c) - 1 : null;   // в ссылке главы считаются с единицы
  // ?razbor=<кадр> — «Ясный разбор» статьи (SPEC 3.4h, 5.9): кадр с единицы, без номера — с начала
  const rzRaw = params.get('razbor');
  const rzAt = rzRaw == null ? null : (/^\d+$/.test(rzRaw) && Number(rzRaw) > 0 ? Number(rzRaw) - 1 : 0);
  if (entry && entry.draft) { renderBookInfo(entry); return; }   // текста ещё нет
  if (entry) {
    const открыто = openBook(entry, safeSector ? { sector: safeSector, chapter } : (chapter != null ? { chapter } : {}));
    if (rzAt != null) {
      /* Под разбором должна лежать сама статья: «назад» из разбора ведёт в неё, а не прочь из
         читалки. Поэтому адрес этой записи истории — статья, а разбор кладёт свой шаг сверху.
         На маркере разбора (шаг «вперёд») запись уже его — второго шага не кладём. */
      const сМаркера = Boolean(history.state && history.state.overlay);
      if (!сМаркера) try { history.replaceState(history.state, '', location.pathname + '?book=' + encodeURIComponent(entry.id)); } catch { /* не беда */ }
      открыто.then(() => { if (bookId === entry.id && !razborOpen()) openRazbor(rzAt, { fromHistory: сМаркера }); });
    }
    return;
  }
  const info = params.get('info');
  const infoEntry = info ? library.find(b => b.id === info) : null;
  // карточки у статьи нет: старая ссылка ?info=<id> на запись, ставшую статьёй, ведёт в текст
  if (infoEntry && kindOf(infoEntry) === 'article' && !infoEntry.draft) {
    history.replaceState({}, '', '?book=' + encodeURIComponent(infoEntry.id));
    openBook(infoEntry);
    return;
  }
  if (infoEntry) { renderBookInfo(infoEntry); return; }
  // записи из адреса нет — показываем полку, но помним, что шли не сюда (см. retryWanted)
  wantedMiss = wanted || info || null;
  if (!wantedMiss) applyShelfUrl(params, изИстории);   // ?tab=…&cat=…: полка, какой её описывает адрес
  renderLibrary();
}
window.addEventListener('popstate', () => {
  /* Ушёл маркер панели (своим шагом назад или кнопкой «назад») — под ним та же полка, что
     на экране, но с адресом на момент открытия панели. Экран здесь главнее: дописываем
     адрес, а не читаем его, иначе закрытие панели фильтров откатывало бы сам фильтр. */
  if (suppressPop) { suppressPop = false; if (backResolve) backResolve(); writeShelfUrl(); return; }
  if (overlayMark) {
    overlayMark = false;
    if (closeTopPopup()) { writeShelfUrl(); return; }
    if (onShelf) { writeShelfUrl(); return; }   // панель закрыли кнопкой, маркер остался: это не переход
  }
  /* Шаг «вперёд» на маркер давно закрытой панели: панели нет, показывать нечего. Читать адрес
     маркера нельзя — в нём полка на момент закрытия панели, это откатило бы выбранное после.
     И оставаться на нём нельзя — в истории стало бы две записи одной полки, и «назад» с
     маркера откатывал бы отбор. Возвращаемся на запись полки: «вперёд» здесь ничего не делает. */
  if (onShelf && history.state && history.state.overlay) { suppressPop = true; history.back(); return; }
  route(true);
});

$('#btn-home').addEventListener('click', () => {
  navPush(location.pathname);
  renderLibrary();
});
$('#btn-cattree').addEventListener('click', openTree);
$('#tree-backdrop').addEventListener('click', closeTree);
// закрывая панель, снимаем и её маркер в истории: иначе под ним остаётся адрес полки до правки фильтров
$('#filter-apply').addEventListener('click', () => { $('#filter-sheet').hidden = true; consumeOverlayMark(); });
$('#filter-reset').addEventListener('click', () => {
  settings.shelfFacets = {}; saveSettings();
  renderLibrary(); renderFilterSheet();
});

/* ===== аккаунт и каталог за бэкендом (BACKEND.md, фаза 1) =====
   Полка = статический реестр ∪ локальные непубличные ∪ непубличные из бэкенда. Аноним
   без локальной папки видит ровно то же, что и раньше: слагаемые просто пустые, и
   публичная библиотека работает как работала. */
let staticLibrary = [];             // то, что пришло из books/index.json
const backendReady = () => Boolean(window.SB && SB.configured());

/* Локальные непубличные книги: папка books-private/ в проекте, целиком под .gitignore.
   Файлы обычные, читаются прямым fetch — значит работают офлайн и попадают в кеш SW,
   в отличие от бакетных (те идут мимо кеша, см. isBackend в sw.js).
   На GitHub Pages этой папки нет: fetch отвечает 404, и слагаемое просто пустое. */
async function loadLocalBooks() {
  try {
    // со сроком: на сайте этой папки нет, и молчащий сервер иначе держал бы и этот запрос,
    // и всё, что ждёт его (refreshLibrary — а с ней и непубличные книги из бэкенда)
    const data = JSON.parse(await fetchText('books-private/index.json', { fresh: true, timeout: 6000 }));
    return (data.books || []).map(b => Object.assign({}, b, { local: true }));
  } catch {
    return [];   // нет папки — это норма, а не поломка
  }
}

async function loadPrivateBooks() {
  if (!backendReady()) return [];
  try {
    if (!(await SB.isSignedIn())) return [];
    const rows = await SB.rest('books?select=id,meta,storage_base,visibility,owner');
    // meta — это готовая запись реестра; id/base/private проставляем поверх неё
    return rows.map(r => Object.assign({}, r.meta || {}, {
      id: r.id,
      base: r.storage_base.endsWith('/') ? r.storage_base : r.storage_base + '/',
      visibility: r.visibility,
      owner: r.owner,
      private: true,
    }));
  } catch (err) {
    console.warn('непубличные книги не загрузились:', err);
    return [];
  }
}

/* Одна и та же книга обычно есть и локально, и в бакете (папка проекта — исходник,
   бакет — копия для других устройств). На полке она должна быть ОДНА, и побеждает
   локальная: та же книга, но без сети, без подписанных URL и с офлайном.

   Непубличные слагаемые помним отдельно (`extraBooks`): публичный реестр может обновиться
   сам по себе (воркер принёс свежий index.json), и полку тогда надо пересобрать сразу,
   не дожидаясь сети за непубличными. */
let extraBooks = [];
function composeLibrary() {
  const seen = new Set();
  library = [];
  for (const b of staticLibrary.concat(extraBooks)) {
    if (seen.has(b.id)) {
      /* Локальная победила, но копия есть и в бакете: карточке «Кому открыта» это нужно знать —
         открыть другому человеку можно только то, что лежит в бакете. */
      const kept = library.find(x => x.id === b.id);
      if (b.private && kept && !kept.private) { kept.inBucket = true; kept.owner = b.owner; }
      continue;
    }
    seen.add(b.id);
    library.push(b);
  }
}
/** Перечитать непубличные книги и пересобрать полку. Возвращает true, если состав изменился. */
let refreshGen = 0;
async function refreshLibrary() {
  const моё = ++refreshGen;
  const [local, backend] = await Promise.all([loadLocalBooks(), loadPrivateBooks()]);
  /* Пока ждали, запустили новое перечитывание (вышли из аккаунта) — этот ответ устарел.
     Без проверки стартовый запрос, вернувшись после выхода, возвращал бы на полку
     названия закрытых книг. */
  if (моё !== refreshGen) return false;
  const было = library.map(b => b.id + (b.local ? '+l' : '') + (b.private ? '+p' : '')).join('|');
  extraBooks = local.concat(backend);
  composeLibrary();
  return было !== library.map(b => b.id + (b.local ? '+l' : '') + (b.private ? '+p' : '')).join('|');
}

/* Публичный реестр и дерево разделов → в память. Зовётся на старте и когда воркер сообщил,
   что на сервере появилась свежая копия. */
function applyRegistry(idxText, taxText) {
  const idx = JSON.parse(idxText);
  staticLibrary = Array.isArray(idx) ? idx : (idx.books || []);
  // дерево категорий — отдельный файл taxonomy.json (плоский список узлов с parent)
  try {
    const tax = taxText ? JSON.parse(taxText) : null;
    taxNodes = tax && Array.isArray(tax.categories) ? tax.categories : [];
  } catch { taxNodes = []; }
  buildTaxonomy();
}

/* Состав библиотеки изменился, пока читалка открыта. Полку перерисовываем на месте, не
   дёргая прокрутку; открытую книгу и карточку не трогаем — новое увидят, вернувшись. */
let shelfRedrawLater = false;
function onLibraryChanged() {
  if (retryWanted()) return;   // пришла запись, ради которой сюда шли по ссылке, — открываем её
  // идёт поиск по тексту — в нём могли появиться новые книги
  if (!$('#search').hidden && normalize($('#search-input').value).trim().length >= 2) runSearch($('#search-input').value);
  if (!onShelf) return;
  /* Перерисовка пересоздаёт панель полки вместе с полем поиска. Если в нём сейчас набирают
     (или открыт список порядка), это отняло бы фокус и клавиатуру посреди слова — ждём,
     пока читатель оттуда уйдёт. */
  const где = document.activeElement;
  if (где && где.closest && где.closest('.shelf-bar')) {
    if (shelfRedrawLater) return;
    shelfRedrawLater = true;
    где.addEventListener('blur', () => { shelfRedrawLater = false; onLibraryChanged(); }, { once: true });
    return;
  }
  // отрисовано больше, чем перерисовка умеет вернуть на место, — не дёргаем: обновится
  // при следующем показе полки
  if (shelfDrawn > SHELF_RESTORE_MAX) return;
  renderLibrary({ keep: true });
}

/* Запись из адреса (?book=, ?info=) не нашлась — показали полку, а её id помним. Реестр на
   устройстве мог устареть (статью опубликовали только что — по такой ссылке и приходят из
   Telegram), а непубличные книги могли ещё не подгрузиться. Появилась — открываем, если
   читатель всё ещё стоит на той полке, куда его принесло вместо записи. */
let wantedMiss = null;
const WANTED_WAIT = 1500;
function retryWanted() {
  if (!wantedMiss || !onShelf) return false;
  if (!library.some(b => b.id === wantedMiss)) return false;
  wantedMiss = null;
  route();
  return true;
}

async function reloadRegistry() {
  try {
    const [idxText, taxText] = await Promise.all([
      fetchText('books/index.json'),
      fetchText('books/taxonomy.json').catch(() => null),
    ]);
    applyRegistry(idxText, taxText);
  } catch { return; }   // не вышло — живём с прежним реестром
  composeLibrary();
  onLibraryChanged();
}

async function renderAccount() {
  const state = $('#acc-state'), form = $('#acc-form'), out = $('#acc-signout');
  if (!backendReady()) {
    state.textContent = 'Бэкенд не настроен (supabase/config.js) — доступны только публичные книги.';
    form.hidden = true; out.hidden = true;
    return;
  }
  const user = await SB.currentUser();
  form.hidden = Boolean(user);
  $('#acc-google').hidden = Boolean(user);
  $('#acc-mail-toggle').hidden = Boolean(user);
  if (!user) form.hidden = !accMailOpen;
  $('#acc-guest').hidden = Boolean(user);
  out.hidden = !user;
  $('#acc-stats').hidden = true;
  $('#acc-inbox').hidden = true;
  // ИИ-перевод слов: читателю — открыт ли он ему, хозяину — ещё и страница доступа
  const aiBtn = $('#acc-ai'), aiState = $('#acc-ai-state');
  if (aiBtn) aiBtn.hidden = true;
  if (aiState) aiState.hidden = true;
  if (user && aiBtn) aiWordStatus(true).then(st => {
    aiBtn.hidden = !st.admin;
    if (st.asGuest) {
      aiState.textContent = 'Карточка слова сейчас показана вам как читателю без доступа (переключатель — в «Доступ к ИИ-переводу»).';
      aiState.hidden = false;
    } else if (st.ai && !st.admin) {
      aiState.textContent = 'Перевод слов через ИИ открыт' + (st.kind ? ` (${st.kind}${st.until ? ' до ' + st.until : ''})` : '') + '.';
      aiState.hidden = false;
    }
  });
  if (user) statIsAdmin().then(да => { $('#acc-stats').hidden = !да; if (да) statCheckOwner(); });
  if (user) isNoteEditor().then(async да => {
    if (!да) return;
    const btn = $('#acc-inbox');
    btn.hidden = false;
    try {
      const rows = await loadInbox();
      const n = rows.filter(r => !r.review).length;
      $('#acc-inbox-n').textContent = n ? ` · новых ${n}` : '';
    } catch { /* число не главное — кнопка работает и без него */ }
  });
  state.textContent = user
    ? `Вы вошли${user.email ? ' как ' + user.email : ''}.`
    : 'Вход не выполнен.';
  renderAccBtn(user);
  renderSyncLine();
}
let accMailOpen = false;   // вход по ссылке на почту — запасной путь, свёрнут под кнопкой
$('#acc-google').addEventListener('click', googleSignIn);
$('#acc-mail-toggle').addEventListener('click', () => {
  accMailOpen = !accMailOpen;
  $('#acc-form').hidden = !accMailOpen;
  if (accMailOpen) setTimeout(() => $('#acc-email').focus(), 30);
});
$('#acc-inbox').addEventListener('click', () => openInbox());

$('#btn-account').addEventListener('click', () => {
  $('#settings').hidden = true;
  renderAccount();
  openOverlay($('#account'));
});

/* Значок аккаунта в шапке (02.12.2026, хозяин: вход «спрятан далеко» — был только в самом низу
   настроек). Не вошёл — человечек, вошёл — первая буква имени; открывает то же окно «Аккаунт». */
function renderAccBtn(user) {
  const b = $('#btn-acc');
  if (!backendReady()) { b.hidden = true; return; }
  b.hidden = false;
  const meta = (user && user.user_metadata) || {};
  const name = user ? String(meta.full_name || meta.name || user.email || '').trim() : '';
  const letter = name ? Array.from(name)[0].toUpperCase() : '';
  b.classList.toggle('is-in', Boolean(user));
  b.querySelector('.ico').style.display = letter ? 'none' : '';
  const init = b.querySelector('.acc-initial');
  init.hidden = !letter;
  init.textContent = letter;
  b.title = user ? 'Аккаунт' + (user.email ? ': ' + user.email : '') : 'Войти — заметки будут на всех ваших устройствах';
}
$('#btn-acc').addEventListener('click', () => {
  renderAccount();
  openOverlay($('#account'));
});

$('#acc-form').addEventListener('submit', async e => {
  e.preventDefault();
  const email = $('#acc-email').value.trim();
  if (!email) return;
  const btn = $('#acc-form').querySelector('button');
  btn.disabled = true;
  try {
    // возвращаться туда же, откуда вошли (адрес должен быть в Redirect URLs проекта)
    await SB.sendMagicLink(email, location.origin + location.pathname);
    $('#acc-state').textContent = 'Ссылка отправлена на ' + email + '. Откройте её на этом устройстве.';
    $('#acc-form').hidden = true;
  } catch (err) {
    /* Самая частая ошибка здесь выглядит бессмысленно. Публичная регистрация закрыта,
       и клиент просит ссылку с create_user:false — тогда на НЕизвестную почту GoTrue
       отвечает «Signups not allowed for otp». По этой строке нипочём не догадаться,
       что дело всего лишь в опечатке в адресе, поэтому переводим её по-человечески. */
    const unknownMail = err.code === 'otp_disabled' || err.code === 'signup_disabled'
      || /signups not allowed/i.test(err.message || '');
    $('#acc-state').textContent = unknownMail
      ? `Почта ${email} не заведена в библиотеке. Регистрация закрыта: ссылка приходит только на уже заведённый адрес — проверьте написание.`
      : 'Не получилось отправить ссылку: ' + err.message;
  } finally {
    btn.disabled = false;
  }
});

$('#acc-signout').addEventListener('click', async () => {
  /* Заметки, сборники и место чтения остаются на устройстве (они и в аккаунте целы).
     Войдёт другой аккаунт — синхронизированное прежним уберёт adoptAccount. */
  SB.signOut();
  editorKnown = null;
  clearTimeout(syncFlags.timer);
  await refreshLibrary();
  await renderAccount();
  document.body.dataset.view = 'library';
  renderLibrary();
  toast('Вы вышли');
});

/* ===== счётчик открытий и «Полезно» (23.11.2026, BACKEND.md «Счётчик открытий») =====
   Хозяину — сколько раз открывают статьи и книги, сколько людей их дочитывают и откуда
   приходят. В базу уходит только «+1» к суммам за день (supabase/statistika.sql): ни cookie,
   ни номера устройства, ни адреса. Новое ли это устройство для записи и дочитана ли она уже,
   помнит само устройство (STAT_KEY) — отсюда «читатели» без слежки.
   Не считаются: непубличные и черновые записи, роботы, разработка на localhost и
   устройство хозяина (его вычитка смешалась бы с читательским счётом, см. statCheckOwner).
   Всё здесь — побочное: молчащий бэкенд не должен ни задерживать, ни ронять чтение. */
const STAT_KEY = 'chitalka:stat';
const STAT_VISIT = 30 * 60 * 1000;   // снова открыл ту же запись в течение получаса — тот же заход
let statFirst = true;               // первое открытие после загрузки страницы: откуда — по document.referrer
const statSrc = new Map();          // id записи → откуда пришли в этот заход (для «дочитал» и «Полезно»)
let stat = statLoad();

function statLoad() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(STAT_KEY) || 'null'); } catch { /* приватный режим */ }
  s = s && typeof s === 'object' ? s : {};
  for (const k of ['seen', 'done', 'open', 'useful']) if (!s[k] || typeof s[k] !== 'object') s[k] = {};
  return s;
}
/* Перед записью сливаем с сохранённым: в другой вкладке могли открыть или дочитать другую
   запись, и запись целиком стёрла бы её отметки — тогда та же запись посчиталась бы снова. */
function statSave() {
  const край = Date.now() - STAT_VISIT;
  const там = statLoad();
  for (const k of ['seen', 'done']) stat[k] = Object.assign({}, там[k], stat[k]);
  for (const [id, ts] of Object.entries(там.open)) if (!(stat.open[id] >= ts)) stat.open[id] = ts;
  for (const [id, ts] of Object.entries(stat.open)) if (!(ts > край)) delete stat.open[id];
  try { localStorage.setItem(STAT_KEY, JSON.stringify(stat)); } catch { /* живём в памяти */ }
}

// считается ли эта запись с этого устройства
function statCounts(entry) {
  if (!backendReady() || !entry || entry.private || entry.local || entry.draft) return false;
  if (stat.me === true) return false;                                   // устройство хозяина
  if (location.protocol === 'file:') return false;
  // localhost — разработка и стенд; включить для проверки: stat.dev = true в chitalka:stat
  if (/^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/.test(location.hostname) && !stat.dev) return false;
  if (navigator.webdriver || /bot|crawl|spider|slurp|headless|lighthouse|prerender/i.test(navigator.userAgent || '')) return false;
  return /^[A-Za-z0-9_-]{1,80}$/.test(String(entry.id));
}

/* Откуда пришли. Переходы внутри читалки — «lib»; первое открытие после загрузки страницы —
   по document.referrer. Пустой referrer — «прямой заход»: закладка, набранный адрес, а также
   ссылка из приложения, которое адрес не передаёт (Telegram на телефоне часто такой). */
function statSource() {
  if (!statFirst) return 'lib';
  let u;
  try { u = new URL(document.referrer); } catch { return 'direct'; }
  if (u.protocol === 'android-app:') return /telegram/i.test(u.hostname) ? 'tg' : 'other';
  const h = u.hostname.replace(/^www\./, '');
  if (/(^|\.)(t\.me|telegram\.me|telegram\.org|telegram\.dog)$/.test(h)) return 'tg';
  if (/(^|\.)(google\.[a-z.]+|yandex\.[a-z.]+|ya\.ru|bing\.com|duckduckgo\.com|yahoo\.com|go\.mail\.ru|ecosia\.org)$/.test(h)) return 'search';
  if (h === location.hostname.replace(/^www\./, '')) {
    return u.pathname.startsWith(location.pathname.replace(/[^/]*$/, '')) ? 'lib' : 'site';
  }
  if (/(^|\.)tawhiid\.com$/.test(h)) return 'site';
  return 'other';
}

// открыли запись (openBook, манифест уже загружен)
function statOpen(entry) {
  const source = statSource();
  statFirst = false;
  if (!statCounts(entry)) return;
  const id = entry.id, now = Date.now();
  const тотЖе = stat.open[id] > now - STAT_VISIT;
  stat.open[id] = now;   // окно скользит: ходит туда-обратно по «Что читать дальше» — один заход
  statSave();
  if (тотЖе) return;
  statSrc.set(id, source);
  const нов = !stat.seen[id];
  // «уже видело» — только когда база приняла: иначе офлайн-открытие съело бы читателя
  SB.anonRpc('stat_hit', { p_book: id, p_event: 'open', p_source: source, p_new: нов })
    .then(ok => { if (ok && нов) { stat.seen[id] = 1; statSave(); } });
}

// дочитали до конца (rememberPosition, комикс — последний кадр); с устройства — один раз
function statFinished(id) {
  if (!id || stat.done[id] || !bookEntry || bookEntry.id !== id || !statCounts(bookEntry)) return;
  stat.done[id] = 1;   // сразу, без отката: зовут на каждом шаге прокрутки, повторять незачем
  statSave();
  SB.anonRpc('stat_hit', { p_book: id, p_event: 'finished', p_source: statSrc.get(id) || 'lib' });
}

/* «Полезно» под статьёй — отклик без аккаунта: одно нажатие с устройства, повторное снимает.
   Число читателю не показываем — его видит хозяин в «Статистике». Где счётчик не работает
   (устройство хозяина, localhost), кнопка только отмечается у себя, ничего не отправляя.
   stat.useful[id]: 2 — «+1» принят базой, 1 — отмечено только здесь. Отмену («−1») шлём
   только за принятый «+1»: иначе хозяин, нажав у себя и потом вернув устройство в счёт,
   снял бы чужую отметку. */
function articleReact() {
  const e = bookEntry;
  if (!e || !backendReady() || e.private || e.local || e.draft) return null;
  const box = document.createElement('section');
  box.className = 'art-react';
  const q = document.createElement('span');
  q.className = 'art-react-q';
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'react-btn';
  const краткий = isBrief(e);
  const paint = () => {
    const on = Boolean(stat.useful[e.id]);
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    icoLabel(b, 'heart', 'Полезно');
    q.textContent = on ? 'Спасибо, что отметили!' : (краткий ? 'Ответ был полезен?' : 'Статья была полезна?');
  };
  paint();
  b.addEventListener('click', async () => {
    const было = stat.useful[e.id];
    const on = !было;
    let принято = false;
    if (statCounts(e) && (on || было === 2)) {
      b.disabled = true;
      принято = await SB.anonRpc('stat_hit', { p_book: e.id, p_event: on ? 'useful' : 'unuseful', p_source: statSrc.get(e.id) || 'lib' });
      b.disabled = false;
      if (!принято) { toast('Нет связи — отметка не сохранилась. Попробуйте позже.'); return; }
    }
    if (on) stat.useful[e.id] = принято ? 2 : 1; else delete stat.useful[e.id];
    statSave();
    paint();
  });
  box.append(q, b);
  return box;
}

/* «Задать вопрос автору» — личные сообщения канала «Таухид» в Telegram (t.me/<канал>?direct,
   core.telegram.org/api/links → Monoforum links). Оттуда вопрос сам попадает в «Ответы»
   (~/projects/work/otvety, TG_КАНАЛЫ). Аккаунт не нужен, бэкенд тоже: это обычная ссылка.
   Вписать готовый текст в такую ссылку Telegram не даёт (параметра text у неё нет), поэтому по
   нажатию кладём в буфер название и адрес записи — читатель вставит их в начало вопроса,
   и будет видно, о чём он спрашивает. Ссылка открывается сама, даже если буфер недоступен. */
const ASK_CHANNEL = 'tewhiid';

function askTelegram(e) {
  const title = entryLabel(e);
  const url = location.origin + location.pathname + '?book=' + encodeURIComponent(e.id);
  const text = 'Вопрос по ' + (isBrief(e) ? 'ответу' : 'статье') + ' «' + title + '»\n' + url + '\n\n';
  try {
    if (navigator.clipboard) navigator.clipboard.writeText(text).catch(() => {});
  } catch { /* буфер недоступен — ссылка всё равно откроется */ }
}

/* «Остался вопрос?» (30.11.2026, решение хозяина «всё через заметки»): вопрос — это заметка
   ко всей статье (`whole: true`, без фрагмента) с уже стоящей галочкой «Отправить автору»;
   ответ автора придёт под ней. Без аккаунта в окне заметки — вход через Google и запасной
   путь в Telegram. Бэкенд не настроен — сразу Telegram, как было. */
function articleAsk() {
  const e = bookEntry;
  if (!e || e.private || e.local || e.draft) return null;
  const box = document.createElement('section');
  box.className = 'art-react art-ask';
  const q = document.createElement('span');
  q.className = 'art-react-q';
  q.textContent = 'Остался вопрос?';
  const note = document.createElement('p');
  note.className = 'art-ask-note';
  if (backendReady()) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'react-btn';
    icoLabel(b, 'help', 'Задать вопрос автору');
    b.addEventListener('click', () => askAuthor(e));
    note.textContent = 'Вопрос уйдёт автору заметкой к этой ' + (isBrief(e) ? 'записи' : 'статье')
      + ', ответ придёт сюда же. Нужен вход через Google; без него — через Telegram.';
    box.append(q, b, note);
    return box;
  }
  const a = document.createElement('a');
  a.className = 'react-btn';
  a.href = 'https://t.me/' + ASK_CHANNEL + '?direct';
  a.target = '_blank';
  a.rel = 'noopener';
  icoLabel(a, 'help', 'Задать вопрос автору');
  note.textContent = 'Откроется Telegram — личные сообщения канала «Таухид». Ссылка на эту '
    + (isBrief(e) ? 'запись' : 'статью') + ' скопируется: вставьте её в вопрос.';
  a.addEventListener('click', () => askTelegram(e));
  box.append(q, a, note);
  return box;
}

function askAuthor(e) {
  if (!book || bookId !== e.id) return;
  const first = (pairsOf(0) || []).find(p => p.type === 'text');
  const mark = {
    id: newMarkId(), chapter: 0, sector: first ? first.id : 's001', lang: null,
    start: null, end: null, color: null, note: '', tags: [],
    text: 'Вопрос по ' + (isBrief(e) ? 'ответу' : 'статье') + ' «' + entryLabel(e) + '»',
    page: null, ts: Date.now(), edited: 0, whole: true,
  };
  markList().push(mark);   // без saveSettings: пустой вопрос не должен уйти сверкой (см. dropEmptyAsk)
  openMarkEditor(mark.id, { focusNote: true });
}

/* Устройство хозяина в счёт не идёт. Вошёл и стоит в списке тех, кому видна статистика, —
   значит, это он: запоминаем раз и навсегда (stat.me). Галочка в окне «Статистика» может
   вернуть устройство в счёт (stat.me = false) — тогда решение его, и здесь не трогаем. */
async function statCheckOwner() {
  if (!backendReady() || stat.me != null) return false;
  try {
    if (!(await SB.isSignedIn())) return false;
    const rows = await SB.rest('stat_admins?select=user_id&limit=1');
    if (Array.isArray(rows) && rows.length) { stat.me = true; statSave(); return true; }
  } catch { /* таблицы ещё нет (statistika.sql не выполнен) — не беда */ }
  return false;
}
// видна ли вошедшему статистика (кнопка в окне «Аккаунт»)
async function statIsAdmin() {
  try {
    const rows = await SB.rest('stat_admins?select=user_id&limit=1');
    return Array.isArray(rows) && rows.length > 0;
  } catch { return false; }
}

/* ===== окно «Сколько читают» — только для хозяина =====
   Суммы считает база (stat_summary, stat_by_day): строк по дням со временем станет больше,
   чем PostgREST отдаёт за один ответ. Права решает RLS — постороннему придёт пусто. */
const STAT_SOURCES = [
  ['tg', 'Telegram'], ['direct', 'Прямой заход'], ['search', 'Поиск'],
  ['site', 'Сайт tawhiid.com'], ['lib', 'Из самой библиотеки'], ['other', 'Другие сайты'],
];
let statDays = 30;
let ssTick = 0;   // быстро переключили период — ответ на прежний не должен лечь поверх

async function renderSiteStats() {
  const my = ++ssTick;
  const body = $('#ss-body');
  $('#ss-me').checked = stat.me === true;
  for (const c of document.querySelectorAll('#ss-period .chip')) c.classList.toggle('active', Number(c.dataset.days) === statDays);
  body.textContent = 'Загрузка…';
  const from = statDays ? new Date(Date.now() - (statDays - 1) * 864e5).toISOString().slice(0, 10) : null;
  const args = JSON.stringify({ p_from: from });
  const post = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: args };
  let rows, days;
  try {
    [rows, days] = await Promise.all([SB.rest('rpc/stat_summary', post), SB.rest('rpc/stat_by_day', Object.assign({}, post))]);
  } catch (err) {
    if (my !== ssTick) return;
    body.textContent = err.status === 404 || /stat_summary|stat_by_day|schema cache/i.test(err.message || '')
      ? 'Счётчик ещё не включён в базе: один раз выполните файл supabase/statistika.sql (Supabase → SQL Editor → Run).'
      : 'Не удалось загрузить статистику: ' + err.message;
    return;
  }
  if (my !== ssTick) return;
  body.textContent = '';
  // «Полезно» за неделю бывает и отрицательным: нажали раньше, а сняли на этой неделе
  const num = n => Math.max(0, Number(n || 0)).toLocaleString('ru-RU');
  // по записям; id не из каталога (удалённые записи, мусор) в суммы не берём
  const поЗаписям = new Map(), источники = {};
  let чужих = 0;
  const итог = { opens: 0, readers: 0, finished: 0, useful: 0 };
  for (const r of rows || []) {
    const e = library.find(x => x.id === r.book_id);
    if (!e) { чужих++; continue; }
    const z = поЗаписям.get(r.book_id) || { e, opens: 0, readers: 0, finished: 0, useful: 0 };
    for (const k of Object.keys(итог)) { z[k] += Number(r[k] || 0); итог[k] += Number(r[k] || 0); }
    источники[r.source] = (источники[r.source] || 0) + Number(r.opens || 0);
    поЗаписям.set(r.book_id, z);
  }
  // четыре главных числа — всегда, и с нулями: так видно, где появятся открытия и «Полезно»
  const tiles = document.createElement('div');
  tiles.className = 'ss-tiles';
  for (const [k, подпись] of [['opens', 'открытий'], ['readers', 'читателей'], ['finished', 'дочитали'], ['useful', '«Полезно»']]) {
    const t = document.createElement('div');
    t.className = 'ss-tile';
    const b = document.createElement('b'); b.textContent = num(итог[k]);
    const s = document.createElement('span'); s.textContent = подпись;
    t.append(b, s);
    tiles.appendChild(t);
  }
  body.appendChild(tiles);
  // своё устройство в счёт не идёт — иначе хозяин ищет в цифрах свои же нажатия
  if (stat.me === true) {
    const p = document.createElement('p');
    p.className = 'stat-note';
    p.textContent = 'Ваши открытия и «Полезно» с этого устройства сюда не попадают (галочка внизу окна).';
    body.appendChild(p);
  }
  if (!итог.opens && !итог.useful) {
    const p = document.createElement('p');
    p.className = 'stat-note';
    p.textContent = statDays ? 'За этот срок читатели ещё ничего не открывали.' : 'Читатели пока ничего не открывали: счётчик включился недавно.';
    body.appendChild(p);
    return;
  }

  // по дням — столбики открытий
  if (Array.isArray(days) && days.length > 1) {
    const h = document.createElement('h3'); h.className = 'sheet-sub'; h.textContent = 'Открытия по дням';
    const bars = document.createElement('div');
    bars.className = 'ss-bars';
    const max = Math.max(1, ...days.map(d => Number(d.opens || 0)));
    for (const d of days.slice(-90)) {
      const bar = document.createElement('span');
      bar.style.height = Math.max(2, Math.round(Number(d.opens || 0) / max * 100)) + '%';
      bar.title = `${new Date(d.day + 'T00:00:00Z').toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' })}: ${num(d.opens)}`;
      bars.appendChild(bar);
    }
    body.append(h, bars);
  }

  // откуда приходят
  const всего = Object.values(источники).reduce((a, b) => a + b, 0);
  if (всего) {
    const h = document.createElement('h3'); h.className = 'sheet-sub'; h.textContent = 'Откуда приходят';
    body.appendChild(h);
    for (const [k, имя] of STAT_SOURCES) {
      if (!источники[k]) continue;
      const row = document.createElement('div');
      row.className = 'stat-row';
      const a = document.createElement('span'); a.textContent = имя;
      const b = document.createElement('b'); b.textContent = `${Math.round(источники[k] / всего * 100)}% · ${num(источники[k])}`;
      row.append(a, b);
      body.appendChild(row);
    }
  }

  // записи — по числу открытий
  const h = document.createElement('h3'); h.className = 'sheet-sub'; h.textContent = 'Статьи и книги';
  body.appendChild(h);
  const список = [...поЗаписям.values()].sort((a, b) => b.opens - a.opens || b.readers - a.readers);
  const max = Math.max(1, ...список.map(z => z.opens));
  for (const z of список) {
    const row = document.createElement('div');
    row.className = 'ss-entry';
    const t = document.createElement('div');
    t.className = 'ss-entry-title';
    t.dir = 'auto';
    setTextSlw(t, entryLabel(z.e));
    const bar = document.createElement('div');
    bar.className = 'ss-entry-bar';
    bar.style.width = Math.round(z.opens / max * 100) + '%';
    const m = document.createElement('div');
    m.className = 'ss-entry-meta';
    m.textContent = [`${num(z.opens)} ${plural(z.opens, 'открытие', 'открытия', 'открытий')}`,
      `${num(z.readers)} ${plural(z.readers, 'читатель', 'читателя', 'читателей')}`,
      `дочитали ${num(z.finished)}`, z.useful > 0 ? `«Полезно» ${num(z.useful)}` : ''].filter(Boolean).join(' · ');
    row.append(t, bar, m);
    body.appendChild(row);
  }
  if (чужих) {
    const p = document.createElement('p');
    p.className = 'stat-note';
    p.textContent = `Ещё ${чужих} ${plural(чужих, 'строка', 'строки', 'строк')} — записи, которых нет в каталоге (удалённые или переименованные); в суммы не вошли.`;
    body.appendChild(p);
  }
}

$('#acc-stats').addEventListener('click', () => {
  $('#account').hidden = true;
  openOverlay($('#sitestats'));
  renderSiteStats();
});

/* ===== «Доступ к ИИ-переводу» — только хозяину (04.12.2026) =====
   Хозяин: ИИ — семье, для других «пока не хочу, разве что по платной подписке или для
   тестовой». Список живёт на своём сервере (perevod), там же и проверка, что просит хозяин:
   страница только показывает и передаёт нажатия. */
function aidRow(cls) {
  const row = document.createElement('div');
  row.className = 'aid-row ' + (cls || '');
  return row;
}
function aidBtn(text, fn) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'link-btn';
  b.textContent = text;
  b.addEventListener('click', fn);
  return b;
}
function aidText(text, cls) {
  const s = document.createElement('span');
  if (cls) s.className = cls;
  s.textContent = text;
  return s;
}

async function aidChange(body) {
  try {
    renderAid(await wordApi('/dostup', body));
  } catch (err) {
    toast(err.message || 'Не удалось');
  }
}

function renderAid(d) {
  const box = $('#aid-body');
  box.textContent = '';
  const h = t => { const e = document.createElement('h3'); e.textContent = t; box.appendChild(e); };

  const td = d.days && d.days[0];
  const today = new Date().toISOString().slice(0, 10);
  const p = document.createElement('p');
  p.className = 'about-line';
  p.textContent = td && td.day === today
    ? `Сегодня: ${td.calls} обращений к модели, ${td.hits} из запаса ответов, $${Number(td.cost || 0).toFixed(3)}.`
    : 'Сегодня к модели ещё не обращались.';
  box.appendChild(p);
  const week = (d.days || []).slice(0, 7);
  if (week.length > 1) {
    const sum = week.reduce((a, x) => a + Number(x.cost || 0), 0);
    const calls = week.reduce((a, x) => a + Number(x.calls || 0), 0);
    const p2 = document.createElement('p');
    p2.className = 'about-line acc-note';
    p2.textContent = `За ${week.length} дн.: ${calls} обращений, $${sum.toFixed(3)}. Модель — ${d.model}; потолок — ${d.limits.user} слов в день на человека, ${d.limits.all} на всех.`;
    box.appendChild(p2);
  }

  h('Открыт доступ');
  if (!d.granted.length) box.appendChild(aidText('Пока никому, кроме вас.', 'about-line acc-note'));
  for (const g of d.granted) {
    const row = aidRow(g.until && g.until < today ? 'aid-old' : '');
    row.appendChild(aidText(g.email, 'aid-mail'));
    row.appendChild(aidText(g.kind + (g.until ? ' до ' + g.until : ''), 'aid-kind'));
    row.appendChild(aidBtn('Снять', () => {
      if (confirm(`Закрыть ИИ-перевод для ${g.email}?`)) aidChange({ email: g.email, remove: true });
    }));
    box.appendChild(row);
  }

  const granted = new Set(d.granted.map(g => g.email));
  const admins = new Set(d.admins || []);
  const seen = d.seen.filter(x => !granted.has(x.email) && !admins.has(x.email));
  h('Входили, без доступа');
  if (!seen.length) box.appendChild(aidText('Никого. Человек появится здесь, когда войдёт в читалку и коснётся слова.', 'about-line acc-note'));
  for (const x of seen) {
    const row = aidRow();
    row.appendChild(aidText(x.email, 'aid-mail'));
    row.appendChild(aidText(`${x.last.slice(0, 10)}${x.words ? ', слов: ' + x.words : ''}`, 'aid-kind'));
    row.appendChild(aidBtn('Семья', () => aidChange({ email: x.email, kind: 'семья' })));
    row.appendChild(aidBtn('Тест 30 дней', () => aidChange({ email: x.email, kind: 'тест', days: 30 })));
    box.appendChild(row);
  }
}

async function openAid() {
  $('#account').hidden = true;
  openOverlay($('#aidostup'));
  if ($('#aid-asguest')) $('#aid-asguest').checked = aiAsGuest();
  $('#aid-body').textContent = 'Загружаю…';
  try {
    renderAid(await wordApi('/dostup'));
  } catch (err) {
    $('#aid-body').textContent = err.message || 'Сервер перевода не ответил.';
  }
}
if ($('#acc-ai')) {
  $('#acc-ai').addEventListener('click', openAid);
  if ($('#aid-asguest')) $('#aid-asguest').addEventListener('change', e => {
    try {
      if (e.target.checked) localStorage.setItem(AS_GUEST_KEY, '1');
      else localStorage.removeItem(AS_GUEST_KEY);
    } catch { /* приватный режим — переключатель проживёт до перезагрузки не дольше */ }
    toast(e.target.checked ? 'Карточка слова теперь у вас — как у читателя без доступа'
      : 'Карточка слова снова с ИИ');
  });
  $('#aid-kind').addEventListener('change', e => {
    $('#aid-until').hidden = e.target.value === 'семья';
    $('#aid-until').required = e.target.value !== 'семья';
  });
  $('#aid-form').addEventListener('submit', e => {
    e.preventDefault();
    const kind = $('#aid-kind').value;
    const body = { email: $('#aid-email').value.trim(), kind };
    if (kind !== 'семья') body.until = $('#aid-until').value;
    aidChange(body).then(() => { $('#aid-email').value = ''; });
  });
}
$('#ss-period').addEventListener('click', e => {
  const c = e.target.closest('.chip');
  if (!c || Number(c.dataset.days) === statDays) return;
  statDays = Number(c.dataset.days);
  renderSiteStats();
});
$('#ss-me').addEventListener('change', e => {
  stat.me = e.target.checked;
  statSave();
  toast(stat.me ? 'Это устройство не считается' : 'Открытия с этого устройства снова считаются');
  renderSiteStats();   // пояснение над цифрами зависит от галочки
});

/* ===== АККАУНТ: заметки, сборники и место чтения на всех устройствах (30.11.2026) =====
   Замысел — BACKEND.md, «Заметки в аккаунте»; таблицы и лимиты — supabase/zametki.sql.

   Пометки, сборники и место чтения по-прежнему живут в `settings` на устройстве: читалка
   работает без сети и без входа точно как раньше. Вошёл читатель — устройство сверяется с
   аккаунтом: отдаёт своё изменённое, забирает чужое (с другого устройства).

   - Что изменилось, узнаём сами, а не по каждому месту правки: у каждой пометки и сборника
     помним отпечаток того, что уже лежит в аккаунте (`syncMeta`). Отпечаток не сошёлся —
     правка; запись пропала — её удалили. Так не нужно ловить все пути правки (цвет, теги,
     перепривязка после переимпорта, удаление из списка, из редактора, из закладок).
   - Кто новее, решает версия `edited` (мс): правка, сделанная позже, побеждает. Сервер
     сравнивает так же (`marks_push`) — долго молчавшее устройство свежую правку не затрёт.
   - ⚠️ `syncMeta` — НЕ в `settings`: настройки уходят в файл резервной копии, а отметки о
     синхронизации чужие для другого устройства и после восстановления из копии врали бы.
   - ⚠️ Смена аккаунта на устройстве: синхронизированное прежним аккаунтом с устройства
     убираем (оно цело у него в аккаунте), иначе чужие заметки уехали бы в новый аккаунт.
     Не синхронизированное (записано без входа) остаётся и уходит в новый — это и есть
     «писал без входа, потом вошёл». */
const SYNC_KEY = 'chitalka:sync';
const MARK_LOCAL = new Set(['edited', 'orphan', 'moved']);   // версия отдельно; остальное — про текст на этом устройстве
const SYNC_ID = /^[A-Za-z0-9_-]{1,40}$/;
const SYNC_BOOK = /^[A-Za-z0-9_-]{1,80}$/;
const NOTE_MAX = 2000;   // как в базе (marks_push)

function loadSyncMeta() {
  try { return JSON.parse(localStorage.getItem(SYNC_KEY) || 'null') || {}; } catch { return {}; }
}
var syncMeta = loadSyncMeta();
/* Пометки на устройстве заменились целиком (загрузили резервную копию, настройки не прочитались):
   забываем, что было сверено, — иначе всё, чего нет в копии, ушло бы в аккаунт как удалённое.
   Следующая сверка отдаст своё (сервер оставит более новое) и заберёт всё из аккаунта заново. */
function syncForgetSeen() {
  syncMeta = { uid: syncMeta.uid, marks: {}, colls: {}, replies: syncMeta.replies || {}, repliesPolled: syncMeta.repliesPolled };
  saveSyncMeta();
  if (typeof syncFlags === 'object' && syncFlags) syncFlags.full = true;
}
if (settingsBroken) syncForgetSeen();   // { uid, marks:{книга/id:{v,h,err?}}, colls:{id:{v,h}}, pullAt, replyAt, stateH, replies:{книга/id:{status,reply,at,seen?}} }
function saveSyncMeta() {
  try { localStorage.setItem(SYNC_KEY, JSON.stringify(syncMeta)); } catch { /* приватный режим */ }
}

// строка, не зависящая от порядка ключей: одна и та же запись не должна выглядеть «изменённой»
function stableStr(v) {
  if (Array.isArray(v)) return '[' + v.map(stableStr).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter(k => v[k] !== undefined)
    .map(k => JSON.stringify(k) + ':' + stableStr(v[k])).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}
// короткий отпечаток (cyrb53): строки целиком в localStorage не поместились бы — пометок тысячи
function hashStr(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
function markData(m) {
  const o = {};
  for (const k of Object.keys(m)) if (!MARK_LOCAL.has(k)) o[k] = m[k];
  return o;
}
const markHash = m => hashStr(stableStr(markData(m)));
const collData = c => { const o = Object.assign({}, c); delete o.edited; return o; };
const collHash = c => hashStr(stableStr(collData(c)));
const markKey = (bid, id) => bid + '/' + id;

/* Вошёл ли читатель — без сети: для решения «звать ли синхронизацию» и для подсказок. */
const signedInNow = () => backendReady() && typeof SB.hasSession === 'function' && SB.hasSession();

var syncFlags = { timer: 0, busy: null, again: false, full: false, lastFull: 0, lastOk: 0, err: null };

/* Правка на устройстве → сверка через несколько секунд (несколько правок подряд — одна сверка).
   full — ещё и забрать чужое: на старте, при входе, при возврате на вкладку. */
function syncSoon(full = false) {
  if (!signedInNow()) return;
  if (full) syncFlags.full = true;
  clearTimeout(syncFlags.timer);
  syncFlags.timer = setTimeout(syncNow, full ? 300 : 4000);
}

async function syncNow() {
  if (syncFlags.busy) { syncFlags.again = true; return syncFlags.busy; }
  const full = syncFlags.full || Date.now() - syncFlags.lastFull > 5 * 60 * 1000;
  syncFlags.full = false;
  syncFlags.busy = (async () => {
    const user = await SB.currentUser();
    if (!user || !user.id) return;
    adoptAccount(user.id);
    const notes = [];
    await pushMarks(notes);
    let touched = new Set(), replies = 0;
    if (full) {
      touched = await pullMarks(user.id);
      replies = await pullReplies(user.id);
      syncFlags.lastFull = Date.now();
    }
    let stateChanged = false, stateErr = null;
    // место и сборники не записались — подтянутое и отданное выше всё равно сохранить
    try { stateChanged = await syncState(user.id, full); } catch (err) { stateErr = err; }
    saveSyncMeta();
    saveSettings(true);
    if (stateErr) {
      if (touched.size || replies) refreshAfterSync(touched, false);
      if (replies) toast('Автор ответил на вашу заметку');
      throw stateErr;
    }
    syncFlags.lastOk = Date.now();
    syncFlags.err = null;
    if (touched.size || stateChanged || replies) refreshAfterSync(touched, stateChanged);
    if (notes.length) toast(notes[0]);
    else if (replies) toast(replies === 1 ? 'Автор ответил на вашу заметку' : `Автор ответил на ваши заметки: ${replies}`);
  })().catch(err => {
    syncFlags.err = err;
    console.warn('синхронизация с аккаунтом:', err);
  }).finally(() => {
    syncFlags.busy = null;
    if (!$('#account').hidden) renderSyncLine();
    if (syncFlags.again) { syncFlags.again = false; syncSoon(); }
  });
  return syncFlags.busy;
}

function adoptAccount(uid) {
  if (syncMeta.uid === uid) return;
  if (syncMeta.uid) {
    const was = syncMeta.marks || {};
    for (const bid of Object.keys(settings.marks || {})) {
      settings.marks[bid] = settings.marks[bid].filter(m => !(was[markKey(bid, m.id)] && !was[markKey(bid, m.id)].err));
      if (!settings.marks[bid].length) delete settings.marks[bid];
    }
    const wasC = syncMeta.colls || {};
    settings.collections = (settings.collections || []).filter(c => !wasC[c.id]);
    // место чтения: убираем сверенное прежним аккаунтом, прочитанное после — оставляем
    const до = syncMeta.stateAt || 0;
    for (const id of Object.keys(settings.last || {})) if (lastTs(settings.last[id]) <= до) delete settings.last[id];
    settings.collTombs = {};
  }
  inboxRows = [];
  editorKnown = null;
  syncMeta = { uid, marks: {}, colls: {}, replies: {} };
  saveSyncMeta();
  saveSettings(true);
}

/* ── пометки: отдать изменённое ── */
function dirtyMarks(now) {
  const seen = syncMeta.marks || (syncMeta.marks = {});
  const rows = [], present = new Set();
  for (const [bid, list] of Object.entries(settings.marks || {})) {
    if (!SYNC_BOOK.test(bid) || !Array.isArray(list)) continue;
    for (const m of list) {
      if (!m || !SYNC_ID.test(m.id || '')) continue;
      if (m.whole && !(m.note || '').trim()) continue;   // незаписанный вопрос автору — не пометка
      const key = markKey(bid, m.id);
      present.add(key);
      const h = markHash(m), s = seen[key];
      if (s && s.h === h) continue;
      // правка, у которой своё время новее последней сверки, его и несёт; иначе — «сейчас»
      if (!s) m.edited = m.edited || m.ts || now;
      else if (!((m.edited || 0) > s.v)) m.edited = Math.max(now, s.v + 1);
      rows.push({ book: bid, id: m.id, edited: m.edited, data: markData(m), h });
    }
  }
  for (const [key, s] of Object.entries(seen)) {
    if (present.has(key)) continue;
    const i = key.indexOf('/');
    rows.push({ book: key.slice(0, i), id: key.slice(i + 1), edited: Math.max(now, s.v + 1), deleted: true });
  }
  return rows;
}

const PUSH_NOTES = {
  blocked: 'Отправлять заметки автору вам сейчас недоступно. Заметка сохранена у вас.',
  limit_shared: 'Сегодня автору уже отправлено 20 заметок — это предел на сутки. Заметка сохранена у вас; отправьте её завтра.',
  note_too_long: `Заметка длиннее ${NOTE_MAX} знаков: она сохранена у вас, но автору не отправлена — сократите её.`,
  limit_total: 'В аккаунте уже 20 000 пометок — новые хранятся только на этом устройстве.',
  too_big: 'Пометка слишком большая и в аккаунт не сохранилась.',
};

async function pushMarks(notes) {
  const rows = dirtyMarks(Date.now());
  for (let i = 0; i < rows.length; i += 400) {
    const part = rows.slice(i, i + 400);
    const res = await SB.rpc('marks_push', {
      p_rows: part.map(r => r.deleted
        ? { book: r.book, id: r.id, edited: r.edited, deleted: true }
        : { book: r.book, id: r.id, edited: r.edited, data: r.data }),
    });
    const byKey = new Map((Array.isArray(res) ? res : []).map(x => [markKey(x.book, x.id), x]));
    for (const r of part) {
      const key = markKey(r.book, r.id), x = byKey.get(key);
      if (!x) continue;
      if (r.deleted) { if (x.status !== 'error') delete syncMeta.marks[key]; continue; }
      let h = r.h;   // отпечаток ОТПРАВЛЕННОГО: правка, сделанная пока шёл запрос, уйдёт следующей сверкой
      if (x.refused) {
        const m = findMark(r.id, r.book);
        if (m && m.shared) m.shared = false;
        h = hashStr(stableStr(Object.assign({}, r.data, { shared: false })));
        if (PUSH_NOTES[x.refused]) notes.push(PUSH_NOTES[x.refused]);
      }
      if (x.status === 'error') {
        syncMeta.marks[key] = { v: r.edited, h, err: x.error || 'error' };
        if (PUSH_NOTES[x.error]) notes.push(PUSH_NOTES[x.error]);
      } else {
        syncMeta.marks[key] = { v: r.edited, h };
      }
    }
  }
}

/* ── пометки: забрать с других устройств ──
   Берём строки, изменённые после прошлой сверки, с запасом в две минуты: транзакции на
   сервере завершаются не строго по порядку времени, и строка с более ранним updated_at
   могла появиться позже. Повтор безвреден — решает версия. */
async function pullMarks(uid) {
  const since = syncMeta.pullAt ? new Date(Date.parse(syncMeta.pullAt) - 120000).toISOString() : null;
  const touched = new Set();
  let maxAt = syncMeta.pullAt || null;
  for (let offset = 0; ; offset += 1000) {
    const rows = await SB.rest('user_marks?select=book_id,mark_id,data,edited,deleted,updated_at'
      + '&user_id=eq.' + encodeURIComponent(uid)
      + (since ? '&updated_at=gt.' + encodeURIComponent(since) : '')
      + '&order=updated_at.asc,book_id.asc,mark_id.asc&limit=1000&offset=' + offset);
    if (!Array.isArray(rows)) break;
    for (const row of rows) {
      if (applyPulledMark(row)) touched.add(row.book_id);
      if (!maxAt || row.updated_at > maxAt) maxAt = row.updated_at;
    }
    if (rows.length < 1000) break;
  }
  syncMeta.pullAt = maxAt;
  return touched;
}

function applyPulledMark(row) {
  const bid = row.book_id, id = row.mark_id, key = markKey(bid, id);
  const v = Number(row.edited) || 0;
  const list = settings.marks[bid] || [];
  const i = list.findIndex(m => m.id === id);
  const local = i >= 0 ? list[i] : null;
  const s = syncMeta.marks[key];
  const dirty = local && (!s || markHash(local) !== s.h);
  if (row.deleted) {
    if (local && dirty && (local.edited || 0) > v) { delete syncMeta.marks[key]; return false; }   // своё новее — уйдёт следующей сверкой
    delete syncMeta.marks[key];
    if (!local) return false;
    list.splice(i, 1);
    if (!list.length) delete settings.marks[bid];
    return true;
  }
  const data = row.data && typeof row.data === 'object' ? row.data : {};
  if (!local) {
    if (s && s.v >= v) return false;   // удалили здесь, удаление ещё не ушло
    const m = Object.assign({}, data, { id, edited: v });
    (settings.marks[bid] || (settings.marks[bid] = [])).push(m);
    syncMeta.marks[key] = { v, h: markHash(m) };
    return true;
  }
  if (v > (local.edited || 0) || (!dirty && v > (s ? s.v : 0))) {
    for (const k of Object.keys(local)) if (!MARK_LOCAL.has(k) && !(k in data)) delete local[k];
    Object.assign(local, data, { id, edited: v });   // тот же объект: на него ссылаются списки и сборники
    syncMeta.marks[key] = { v, h: markHash(local) };
    return true;
  }
  if (!dirty && s) s.v = Math.max(s.v, v);
  return false;
}

/* ── ответы автора на мои заметки ── */
async function pullReplies(uid) {
  const first = !syncMeta.repliesPolled;
  const rows = await SB.rest('mark_reviews?select=book_id,mark_id,status,reply,updated_at'
    + '&user_id=eq.' + encodeURIComponent(uid)
    + (syncMeta.replyAt ? '&updated_at=gt.' + encodeURIComponent(syncMeta.replyAt) : '')
    + '&order=updated_at.asc&limit=1000');
  if (!Array.isArray(rows)) return 0;
  const replies = syncMeta.replies || (syncMeta.replies = {});
  let fresh = 0;
  for (const r of rows) {
    replies[markKey(r.book_id, r.mark_id)] = { status: r.status, reply: r.reply || '', at: r.updated_at };
    if (!syncMeta.replyAt || r.updated_at > syncMeta.replyAt) syncMeta.replyAt = r.updated_at;
    fresh++;
  }
  syncMeta.repliesPolled = true;
  return first ? 0 : fresh;   // при самой первой сверке старые ответы — не новость
}
const replyOf = (bid, id) => (syncMeta.replies || {})[markKey(bid, id)] || null;

/* ── сборники и место чтения: одна запись на читателя ── */
function stampCollections(now) {
  const seen = syncMeta.colls || (syncMeta.colls = {});
  const tombs = settings.collTombs || (settings.collTombs = {});
  const here = new Set();
  for (const c of settings.collections || []) {
    if (!c) continue;
    if (!c.id) c.id = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);   // старые данные
    here.add(c.id);
    const s = seen[c.id];
    if (s && s.h === collHash(c)) continue;
    if (!s) c.edited = c.edited || c.ts || now;
    else if (!((c.edited || 0) > s.v)) c.edited = Math.max(now, s.v + 1);
  }
  for (const id of Object.keys(seen)) {
    if (here.has(id)) continue;
    tombs[id] = Math.max(now, seen[id].v + 1);   // удалён на этом устройстве
    delete seen[id];
  }
}
const lastTs = v => (v && typeof v === 'object' ? Number(v.ts) || 0 : 0);
const lastDone = v => (v && typeof v === 'object' ? Number(v.done) || 0 : 0);

function mergeState(a, b) {
  const last = Object.assign({}, (b && b.last) || {});
  for (const [id, v] of Object.entries((a && a.last) || {})) {
    const w = last[id];
    const keep = (w === undefined || lastTs(v) >= lastTs(w)) ? v : w;
    last[id] = keep && typeof keep === 'object' ? Object.assign({}, keep) : keep;
    // «дочитано» не снимается: прочитал на телефоне — прочитано и на компьютере
    const d = Math.max(lastDone(v), lastDone(w));
    if (d && last[id] && typeof last[id] === 'object') last[id].done = d;
  }
  const tombs = Object.assign({}, (b && b.collTombs) || {});
  for (const [id, t] of Object.entries((a && a.collTombs) || {})) tombs[id] = Math.max(tombs[id] || 0, Number(t) || 0);
  const ver = c => c.edited || c.ts || 0;
  const byId = new Map();
  const order = [];
  for (const c of [...((a && a.collections) || []), ...((b && b.collections) || [])]) {
    if (!c || !c.id) continue;
    const was = byId.get(c.id);
    if (!was) order.push(c.id);
    if (!was || ver(c) > ver(was)) byId.set(c.id, c);
  }
  const collections = order.map(id => byId.get(id)).filter(c => !(tombs[c.id] >= ver(c)));
  // надгробия старше полугода больше не нужны: столько ни одно устройство без сети не живёт
  const old = Date.now() - 183 * 864e5;
  for (const id of Object.keys(tombs)) if (tombs[id] < old) delete tombs[id];
  return { last, collections, collTombs: tombs };
}
const stateLocal = () => ({ last: settings.last || {}, collections: settings.collections || [], collTombs: settings.collTombs || {} });

async function syncState(uid, pull) {
  stampCollections(Date.now());
  const hLocal = hashStr(stableStr(stateLocal()));
  if (!pull && hLocal === syncMeta.stateH) return false;
  /* Запись условная: «если строка всё ещё та, что я прочёл» (updated_at). Два устройства,
     сверяющиеся одновременно, иначе затирали бы друг другу место чтения. Не вышло —
     читаем заново и сливаем ещё раз. */
  let merged = null, remote = {};
  for (let attempt = 0; attempt < 3; attempt++) {
    const rows = await SB.rest('user_state?select=data,updated_at&user_id=eq.' + encodeURIComponent(uid));
    const row = Array.isArray(rows) && rows[0] ? rows[0] : null;
    remote = row && row.data ? row.data : {};
    merged = mergeState(stateLocal(), remote);
    if (hashStr(stableStr(merged)) === hashStr(stableStr(remote))) break;   // писать нечего
    const body = JSON.stringify({ user_id: uid, data: merged });
    if (row) {
      const upd = await SB.rest('user_state?user_id=eq.' + encodeURIComponent(uid)
        + '&updated_at=eq.' + encodeURIComponent(row.updated_at), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body,
      });
      if (Array.isArray(upd) && upd.length) break;
    } else {
      const ins = await SB.rest('user_state?on_conflict=user_id', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=representation' },
        body,
      });
      if (Array.isArray(ins) && ins.length) break;
    }
    merged = null;
  }
  if (!merged) throw new Error('место чтения и сборники не записались — другое устройство писало одновременно');
  // пока шёл запрос, читатель мог листать дальше — сливаем ещё раз со свежим своим
  const now = mergeState(stateLocal(), merged);
  settings.last = now.last;
  settings.collections = now.collections;
  settings.collTombs = now.collTombs;
  /* «Сверено» — то, что ушло в аккаунт (merged), а не свежее своё: правка, сделанная пока шёл
     запрос, должна остаться несверенной и уйти следующей сверкой. */
  syncMeta.colls = {};
  for (const c of merged.collections) syncMeta.colls[c.id] = { v: c.edited || c.ts || 0, h: collHash(c) };
  syncMeta.stateH = hashStr(stableStr(merged));
  syncMeta.stateAt = Date.now();
  return hashStr(stableStr(now)) !== hLocal;
}

/* Пришло с другого устройства — показать, не дёргая читающего. */
function refreshAfterSync(touched, stateChanged) {
  if (book && bookId && touched.has(bookId)) {
    repaintMarks();
    applyMarks();
    updateBookmarkBtn();
    buildMarkPanel();
  }
  if (!$('#clips').hidden) renderClips();
  if (stateChanged && onShelf) onLibraryChanged();
}

function renderSyncLine() {
  const line = $('#acc-sync');
  if (!line) return;
  if (!signedInNow()) { line.hidden = true; return; }
  line.hidden = false;
  if (syncFlags.err) line.textContent = 'Не удалось сверить с аккаунтом: ' + (syncFlags.err.message || 'нет связи') + '. Всё сохранено на устройстве, сверка повторится сама.';
  else if (syncFlags.busy) line.textContent = 'Сверяю с аккаунтом…';
  else if (syncFlags.lastOk) line.textContent = 'Заметки, сборники и место чтения сверены с аккаунтом в '
    + new Date(syncFlags.lastOk).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) + '.';
  else line.textContent = 'Заметки, сборники и место чтения хранятся в аккаунте и видны на всех ваших устройствах.';
}

/* Другая вкладка этой же читалки записала пометки или отметки сверки — подхватываем, иначе
   эта вкладка следующей записью вернула бы старое, а сверка сочла бы пропавшее удалённым. */
window.addEventListener('storage', e => {
  if (e.key === SYNC_KEY) syncMeta = loadSyncMeta();
  else if (e.key === SETTINGS_KEY && e.newValue) {
    // здесь открыто окно заметки — не подменять пометки под ним (недописанный вопрос пропал бы);
    // запись той вкладки подхватит следующая сверка через аккаунт
    if (!$('#mark-editor').hidden) return;
    try {
      const d = JSON.parse(e.newValue);
      for (const k of ['marks', 'collections', 'last', 'collTombs']) if (d[k] !== undefined) settings[k] = d[k];
      if (book) { repaintMarks(); applyMarks(); updateBookmarkBtn(); buildMarkPanel(); }
    } catch { /* чужая запись не разобралась — живём своей */ }
  }
});

// вернулись на вкладку или появилась сеть — забрать то, что записали на другом устройстве
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && Date.now() - syncFlags.lastFull > 60 * 1000) syncSoon(true);
});
window.addEventListener('online', () => syncSoon(true));

/* ===== «Отправить автору»: в редакторе пометки ===== */
function renderMarkShare(bid, m) {
  const row = $('#mark-share-row'), box = $('#mark-shared'), hint = $('#mark-share-hint');
  const e = library.find(b => b.id === bid);
  const mail = book && bid === bookId && book.feedbackEmail;
  row.hidden = !backendReady() && !mail;
  box.checked = !!m.shared || (m.whole && !m.note);   // новый вопрос автору — галочка уже стоит
  hint.innerHTML = '';
  const signed = signedInNow();
  box.disabled = !signed;
  // автору (редактору) отправлять самому себе нечего: его пометки — «для себя»,
  // а вопросы читателей он видит в «Вопросах читателей» (№110, 13.12.2026)
  if (signed && editorKnown === true && !m.shared) { row.hidden = true; $('#mark-reply').hidden = true; return; }
  if (signed && editorKnown === null && backendReady())
    isNoteEditor().then(да => { if (да && !m.shared) row.hidden = true; });
  if (!signed) {
    hint.append('Чтобы отправить автору, войдите в аккаунт. ');
    if (backendReady()) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'link-btn';
      b.textContent = 'Войти через Google';
      b.addEventListener('click', () => { saveMarkEditor(true); googleSignIn(); });
      hint.append(b);
    }
    if (mail) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'link-btn';
      b.textContent = 'Или написать письмом';
      b.addEventListener('click', () => mailMark(bid, m));
      hint.append(' ', b);
    } else if (m.whole && e && !e.private && !e.local) {
      const a = document.createElement('a');
      a.className = 'link-btn';
      a.href = 'https://t.me/' + ASK_CHANNEL + '?direct';
      a.target = '_blank'; a.rel = 'noopener';
      a.textContent = 'Или спросить в Telegram';
      a.addEventListener('click', () => askTelegram(e));
      hint.append(' ', a);
    }
  } else {
    hint.textContent = 'Автор увидит выделенный фрагмент, место в ' + (e && kindOf(e) === 'article' ? 'статье' : 'книге')
      + ', заметку и ваше имя с почтой — чтобы мог ответить. Ответ придёт сюда же.';
  }
  const r = replyOf(bid, m.id), out = $('#mark-reply');
  out.hidden = !r;
  if (r) {
    out.innerHTML = '';
    const st = document.createElement('div');
    st.className = 'mark-reply-status ' + (r.status === 'rejected' ? 'is-no' : 'is-yes');
    st.textContent = 'Ответ автора: ' + (r.status === 'rejected' ? 'не принято' : 'принято');
    out.appendChild(st);
    if (r.reply) {
      const t = document.createElement('p');
      t.className = 'mark-reply-text';
      t.textContent = r.reply;
      out.appendChild(t);
    }
    if (!r.seen) { r.seen = true; saveSyncMeta(); }
  }
}

/* Без входа у книги с адресом — прежний путь: письмо с местом и заметкой. */
function mailMark(bid, m) {
  if (!book || bid !== bookId || !book.feedbackEmail) return;
  const ch = book.chapters[m.chapter] || {};
  const body = [
    `Книга: ${pickTitle(book.title)} (${bid})`,
    `Глава: ${ch.file || ''} — ${pickTitle(ch.title || '')}`,
    `Абзац: ${m.sector}${m.page != null ? ` (стр. ${m.page})` : ''}${m.lang ? ', язык: ' + m.lang : ''}`,
    '',
    m.text ? `Фрагмент:\n«${m.text.slice(0, 400)}»\n` : '',
    'Заметка:',
    $('#mark-note').value.trim(),
  ].join('\n');
  location.href = `mailto:${book.feedbackEmail}?subject=${encodeURIComponent('Заметка: ' + pickTitle(book.title))}&body=${encodeURIComponent(body)}`;
}

/* Возврат после входа — на голый адрес читалки (он в Redirect URLs проекта), а место
   (?book=…) помним до возврата: адрес с параметрами Supabase мог бы не пустить. */
const AUTH_BACK = 'chitalka:auth-back';
function googleSignIn() {
  try { sessionStorage.setItem(AUTH_BACK, location.search); } catch { /* не страшно */ }
  try { SB.signInWith('google', location.origin + location.pathname); }
  catch (err) { toast('Вход недоступен: ' + err.message); }
}

/* ===== «Вопросы читателей» (до 13.12.2026 — «Заметки читателей») — входящие для редактора (хозяина) ===== */
let inboxRows = [];
let inboxUI = { only: 'new', book: '' };
let editorKnown = null;   // null — не спрашивали; true/false — ответ базы

async function isNoteEditor() {
  if (!signedInNow()) return false;
  if (editorKnown !== null) return editorKnown;
  try {
    const rows = await SB.rest('note_editors?select=book_id&limit=1');
    editorKnown = Array.isArray(rows) && rows.length > 0;
  } catch { editorKnown = false; }
  return editorKnown;
}

async function loadInbox() {
  const me = await SB.currentUser();
  let rows = [];
  for (let offset = 0; offset < 20000; offset += 1000) {
    const part = await SB.rest('user_marks?select=user_id,book_id,mark_id,data,author_email,author_name,shared_at,updated_at,'
      + 'mark_reviews(status,reply,updated_at)&shared=is.true&deleted=is.false'
      + (me && me.id ? '&user_id=neq.' + encodeURIComponent(me.id) : '')   // свои отправленные — не «входящие»
      + '&order=shared_at.desc.nullslast,user_id.asc,book_id.asc,mark_id.asc&limit=1000&offset=' + offset);
    if (!Array.isArray(part)) break;
    rows = rows.concat(part);
    if (part.length < 1000) break;
  }
  inboxRows = rows.map(r => {
    const rv = Array.isArray(r.mark_reviews) ? r.mark_reviews[0] : r.mark_reviews;
    return Object.assign(r, { review: rv || null });
  });
  return inboxRows;
}

async function openInbox(bid = '') {
  inboxUI.book = bid;
  $('#account').hidden = true;
  openOverlay($('#inbox'));
  $('#inbox-body').innerHTML = '<p class="sharh-wait">Загрузка…</p>';
  try { await loadInbox(); }
  catch (err) { $('#inbox-body').innerHTML = ''; $('#inbox-body').append('Не загрузилось: ' + err.message); return; }
  renderInbox();
}

function renderInbox() {
  const body = $('#inbox-body'), chips = $('#inbox-filters');
  body.innerHTML = ''; chips.innerHTML = '';
  const fresh = inboxRows.filter(r => !r.review);
  $('#inbox-count').textContent = fresh.length ? `· новых ${fresh.length}` : '';
  const chip = (label, on, fn) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip' + (on ? ' on' : '');
    b.textContent = label; b.addEventListener('click', fn);
    chips.appendChild(b);
  };
  chip(`Новые ${fresh.length}`, inboxUI.only === 'new', () => { inboxUI.only = 'new'; renderInbox(); });
  chip(`Все ${inboxRows.length}`, inboxUI.only === 'all', () => { inboxUI.only = 'all'; renderInbox(); });
  const books = [...new Set(inboxRows.map(r => r.book_id))];
  if (books.length > 1 || inboxUI.book) {
    chip('Все книги', !inboxUI.book, () => { inboxUI.book = ''; renderInbox(); });
    for (const bid of books) chip(bookTitleById(bid), inboxUI.book === bid, () => { inboxUI.book = bid; renderInbox(); });
  }
  const list = inboxRows.filter(r => (inboxUI.only === 'all' || !r.review) && (!inboxUI.book || r.book_id === inboxUI.book));
  if (!list.length) {
    const p = document.createElement('p');
    p.className = 'about-line';
    p.textContent = inboxUI.only === 'new' ? 'Новых заметок нет.' : 'Читатели пока ничего не отправили.';
    body.appendChild(p);
  }
  for (const r of list) body.appendChild(inboxItem(r));
  const bl = document.createElement('button');
  bl.type = 'button'; bl.className = 'link-btn inbox-blocked-btn';
  bl.textContent = 'Заблокированные читатели';
  bl.addEventListener('click', renderBlocked);
  body.appendChild(bl);
}

function inboxItem(r) {
  const m = Object.assign({ chapter: 0 }, r.data || {});
  const li = document.createElement('div');
  li.className = 'inbox-item' + (r.review ? ' is-done' : '');
  const where = document.createElement('div');
  where.className = 'bm-meta';
  where.textContent = markPlace(r.book_id, m, true);
  li.appendChild(where);
  if (m.text) {
    const q = document.createElement('blockquote');
    q.className = 'mark-text';
    q.textContent = m.text;
    li.appendChild(q);
  }
  const note = document.createElement('p');
  note.className = 'inbox-note';
  note.textContent = m.note || '(без текста — только выделение)';
  li.appendChild(note);
  const who = document.createElement('div');
  who.className = 'inbox-who';
  who.textContent = [r.author_name, r.author_email].filter(Boolean).join(' · ')
    + (r.shared_at ? ' · ' + new Date(r.shared_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }) : '');
  li.appendChild(who);

  const reply = document.createElement('textarea');
  reply.rows = 2; reply.maxLength = NOTE_MAX;
  reply.placeholder = 'Ответ читателю (не обязательно) — он увидит его под своей заметкой';
  reply.value = (r.review && r.review.reply) || '';
  li.appendChild(reply);
  if (r.review) {
    const st = document.createElement('div');
    st.className = 'mark-reply-status ' + (r.review.status === 'rejected' ? 'is-no' : 'is-yes');
    st.textContent = r.review.status === 'rejected' ? 'Вы ответили: не принято' : 'Вы ответили: принято';
    li.appendChild(st);
  }
  const acts = document.createElement('div');
  acts.className = 'inbox-actions';
  const btn = (label, cls, fn) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip' + (cls ? ' ' + cls : '');
    b.textContent = label; b.addEventListener('click', fn);
    acts.appendChild(b); return b;
  };
  const answer = async status => {
    try {
      const me = await SB.currentUser();
      await SB.rest('mark_reviews?on_conflict=user_id,book_id,mark_id', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ user_id: r.user_id, book_id: r.book_id, mark_id: r.mark_id, status,
          reply: reply.value.trim() || null, reviewer: me && me.id }),
      });
      r.review = { status, reply: reply.value.trim() };
      toast(status === 'rejected' ? 'Отмечено: не принято' : 'Отмечено: принято');
      // перерисовать только эту карточку: в соседних могут быть недописанные ответы
      li.replaceWith(inboxItem(r));
      const n = inboxRows.filter(x => !x.review).length;
      $('#inbox-count').textContent = n ? `· новых ${n}` : '';
    } catch (err) { toast('Не сохранилось: ' + err.message); }
  };
  btn('Принять', 'on', () => answer('accepted'));
  btn('Не принять', '', () => answer('rejected'));
  btn('К месту в тексте', '', () => {
    const запись = library.find(b => b.id === r.book_id);
    if (!запись) { toast('Этой книги нет на вашей полке'); return; }
    $('#inbox').hidden = true;
    consumeOverlayMark();
    // адрес — после шага назад от закрытой панели, иначе он съест новый адрес (как в поиске)
    settleBack().then(() => {
      navPush('?book=' + encodeURIComponent(r.book_id));
      openBook(запись, { chapter: m.chapter, sector: m.sector });
    });
  });
  if (r.user_id !== (syncMeta.uid || '')) {
    btn('Заблокировать', 'inbox-block', async () => {
      const кто = r.author_name || r.author_email || 'этого читателя';
      if (!confirm(`Заблокировать ${кто}? Его заметки исчезнут из этого списка, новые не придут. Снять блокировку можно в любой момент.`)) return;
      try {
        await SB.rest('note_blocked', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
          body: JSON.stringify({ user_id: r.user_id, email: r.author_email || null, name: r.author_name || null }),
        });
        inboxRows = inboxRows.filter(x => x.user_id !== r.user_id);
        toast('Заблокирован');
        renderInbox();
      } catch (err) { toast('Не получилось: ' + err.message); }
    });
  }
  li.appendChild(acts);
  return li;
}

async function renderBlocked() {
  const body = $('#inbox-body');
  body.innerHTML = '<p class="sharh-wait">Загрузка…</p>';
  $('#inbox-filters').innerHTML = '';
  let rows = [];
  try { rows = await SB.rest('note_blocked?select=user_id,email,name,created_at&order=created_at.desc'); }
  catch (err) { body.textContent = 'Не загрузилось: ' + err.message; return; }
  body.innerHTML = '';
  const back = document.createElement('button');
  back.type = 'button'; back.className = 'link-btn';
  back.textContent = '← К заметкам';
  back.addEventListener('click', () => openInbox(inboxUI.book));
  body.appendChild(back);
  if (!rows.length) { const p = document.createElement('p'); p.className = 'about-line'; p.textContent = 'Заблокированных нет.'; body.appendChild(p); }
  for (const b of rows) {
    const li = document.createElement('div');
    li.className = 'inbox-item';
    li.textContent = [b.name, b.email].filter(Boolean).join(' · ') || b.user_id;
    const un = document.createElement('button');
    un.type = 'button'; un.className = 'link-btn';
    un.textContent = 'Снять блокировку';
    un.addEventListener('click', async () => {
      try {
        await SB.rest('note_blocked?user_id=eq.' + encodeURIComponent(b.user_id), { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
        li.remove(); toast('Блокировка снята');
      } catch (err) { toast('Не получилось: ' + err.message); }
    });
    li.append(' ', un);
    body.appendChild(li);
  }
}

/* ===== «Кому открыта» — закрытая книга по почте (в карточке книги, только владельцу) ===== */
async function bookAccessBlock(entry) {
  if (!(entry.private || entry.local || entry.inBucket) || !signedInNow()) return null;
  const box = document.createElement('section');
  box.className = 'bookinfo-access';
  const h = document.createElement('h3');
  h.textContent = 'Кому открыта';
  box.appendChild(h);
  if (!(entry.private || entry.inBucket)) {
    const p = document.createElement('p');
    p.className = 'about-line';
    p.textContent = 'Книга пока только на этом компьютере. Чтобы открыть её другому человеку, её надо выложить '
      + `в закрытое хранилище — попросите Claude: «выложи закрытую книгу ${entry.id}».`;
    box.appendChild(p);
    return box;
  }
  const me = await SB.currentUser();
  if (!me || me.id !== entry.owner) return null;
  const list = document.createElement('div');
  list.className = 'access-list';
  const form = document.createElement('form');
  form.className = 'access-form';
  const input = document.createElement('input');
  input.type = 'email'; input.placeholder = 'почта человека (Google)'; input.required = true;
  guardAutofill(input);
  const add = document.createElement('button');
  add.type = 'submit'; add.className = 'primary'; add.textContent = 'Открыть';
  form.append(input, add);
  const note = document.createElement('p');
  note.className = 'about-line acc-note';
  note.textContent = 'Человек войдёт через Google под этой почтой и увидит книгу у себя на полке. Закрыть — крестик у почты.';
  box.append(list, form, note);
  const draw = async () => {
    list.textContent = 'Загрузка…';
    let rows = [];
    try { rows = await SB.rest('book_access?select=email,created_at&book_id=eq.' + encodeURIComponent(entry.id) + '&order=created_at'); }
    catch (err) { list.textContent = 'Не загрузилось: ' + err.message; return; }
    list.innerHTML = '';
    if (!rows.length) list.textContent = 'Только вам.';
    for (const r of rows) {
      const li = document.createElement('div');
      li.className = 'access-item';
      li.append(r.email + ' ');
      const x = document.createElement('button');
      x.type = 'button'; x.className = 'link-btn'; x.textContent = '✕ закрыть';
      x.title = 'Закрыть книгу для ' + r.email;
      x.addEventListener('click', async () => {
        if (!confirm(`Закрыть книгу для ${r.email}?`)) return;
        try {
          await SB.rest('book_access?book_id=eq.' + encodeURIComponent(entry.id) + '&email=eq.' + encodeURIComponent(r.email),
            { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
          toast('Закрыто для ' + r.email); draw();
        } catch (err) { toast('Не получилось: ' + err.message); }
      });
      li.appendChild(x);
      list.appendChild(li);
    }
  };
  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    const email = input.value.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast('Проверьте почту'); return; }
    add.disabled = true;
    try {
      await SB.rest('book_access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=minimal' },
        body: JSON.stringify({ book_id: entry.id, email, granted_by: me.id }),
      });
      input.value = '';
      toast('Открыто для ' + email);
      draw();
    } catch (err) { toast('Не получилось: ' + err.message); }
    finally { add.disabled = false; }
  });
  draw();
  return box;
}

/* ===== старт ===== */
/* Место в тексте читалка помнит и восстанавливает сама (settings.last), а на полке всегда
   встаёт наверх. Браузерное восстановление прокрутки при шаге по истории только мешает:
   шаг назад случается при закрытии каждой панели (openOverlay кладёт маркер), и браузер
   возвращал страницу туда, где она была до открытия панели, — поверх нашей прокрутки. */
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

/* Перенос с зеркала GitHub (30.11.2026): зеркало уводит сюда и кладёт в хвост адреса
   #perenos=<base64url от { v, settings, stat }> — см. скрипт в начале index.html. Сливаем со
   своим, ничего не затирая: человек мог читать и здесь, и там.
   — место чтения (`last`) — по каждой записи берём более свежее (`ts`);
   — пометки — объединение по `id`, при совпадении — более поздняя правка (`edited` или `ts`);
   — сборники — объединение по `id`, при совпадении — более свежий (`ts`); дни чтения — объединение;
   — прочие настройки (тема, шрифты…) — только если здесь своих ещё не было;
   — счётчик (`chitalka:stat`) — объединение: запись, уже открытая там, здесь не «новый читатель».
   Остальные параметры хвоста (#access_token=… из старого письма) оставляем — их снимет
   consumeAuthCallback. Сломанный перенос молча пропускаем: чтение важнее. */
function acceptMove() {
  const h = location.hash.replace(/^#/, '');
  if (!/(^|&)perenos=/.test(h)) return;
  const p = new URLSearchParams(h);
  const raw = p.get('perenos') || '';
  p.delete('perenos');
  const rest = p.toString();
  history.replaceState(history.state, '', location.pathname + location.search + (rest ? '#' + rest : ''));
  let data;
  try {
    const bin = atob(raw.replace(/-/g, '+').replace(/_/g, '/'));
    data = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0))));
  } catch { return; }
  if (!data || typeof data !== 'object') return;
  const там = data.settings && typeof data.settings === 'object' ? data.settings : null;
  let своиБыли = false;
  try { своиБыли = localStorage.getItem(SETTINGS_KEY) != null; } catch { /* приватный режим */ }
  let пометок = 0;
  if (там) {
    if (!своиБыли) {
      Object.assign(settings, там);
      settings.gloss = Object.assign({}, DEFAULTS.gloss, settings.gloss || {});
      settings.study = studySettings(settings.study);
    } else {
      const свежее = (a, b) => ((b && b.ts) || 0) > ((a && a.ts) || 0) ? b : a;
      const last = Object.assign({}, settings.last);
      for (const [id, l] of Object.entries(там.last || {})) last[id] = last[id] ? свежее(last[id], l) : l;
      settings.last = last;
      const marks = Object.assign({}, settings.marks);
      for (const [id, список] of Object.entries(там.marks || {})) {
        if (!Array.isArray(список)) continue;
        const свои = Array.isArray(marks[id]) ? marks[id].slice() : [];
        for (const m of список) {
          if (!m || !m.id) continue;
          const i = свои.findIndex(x => x && x.id === m.id);
          const когда = x => (x.edited || x.ts || 0);
          if (i < 0) свои.push(m);
          else if (когда(m) > когда(свои[i])) свои[i] = m;
        }
        marks[id] = свои;
      }
      settings.marks = marks;
      const сборники = Array.isArray(settings.collections) ? settings.collections.slice() : [];
      for (const c of Array.isArray(там.collections) ? там.collections : []) {
        if (!c || !c.id) continue;
        const i = сборники.findIndex(x => x && x.id === c.id);
        if (i < 0) сборники.push(c); else сборники[i] = свежее(сборники[i], c);
      }
      settings.collections = сборники;
      settings.readDays = [...new Set([...(settings.readDays || []), ...(там.readDays || [])])].sort();
    }
    пометок = Object.values(там.marks || {}).reduce((n, a) => n + (Array.isArray(a) ? a.length : 0), 0);
    saveSettings();
  }
  const ст = data.stat && typeof data.stat === 'object' ? data.stat : null;
  if (ст) {
    for (const k of ['seen', 'done', 'open']) stat[k] = Object.assign({}, ст[k], stat[k]);
    for (const [id, v] of Object.entries(ст.useful || {})) stat.useful[id] = Math.max(stat.useful[id] || 0, Number(v) || 0);
    if (stat.me == null && typeof ст.me === 'boolean') stat.me = ст.me;
    statSave();
  }
  const начато = там ? Object.keys(там.last || {}).length : 0;
  if (начато || пометок) {
    setTimeout(() => toast('Библиотека переехала на tawhiid.com — место чтения'
      + (пометок ? ' и пометки' : '') + ' перенесены с прежнего адреса.'), 1200);
  }
}

async function init() {
  try { acceptMove(); } catch { /* перенос не должен мешать старту */ }
  migrateMarks();   // старые закладки/выделения → единые пометки (одноразово)
  // незаписанные вопросы автору, оставшиеся от закрытой вкладки или ухода на вход
  for (const [bid, list] of Object.entries(settings.marks || {})) {
    const left = list.filter(m => !(m && m.whole && !(m.note || '').trim()));
    if (left.length !== list.length) { if (left.length) settings.marks[bid] = left; else delete settings.marks[bid]; saveSettings(true); }
  }
  applyTheme();
  applyLayout();
  applyAlign();
  bindSettings();
  // возврат по магик-линку: токены прилетают в hash — снять их до разбора маршрута
  let authBack = null;
  if (backendReady()) { try { authBack = SB.consumeAuthCallback(); } catch { /* не мешаем старту */ } }
  // вернулись с входа через Google — на то место, откуда уходили
  if (!authBack) { try { sessionStorage.removeItem(AUTH_BACK); } catch { /* нет — и ладно */ } }
  if (backendReady()) SB.currentUser().then(renderAccBtn, () => renderAccBtn(null));
  if (authBack) {
    try {
      const было = sessionStorage.getItem(AUTH_BACK);
      sessionStorage.removeItem(AUTH_BACK);
      if (было && было.startsWith('?') && !location.search) history.replaceState(null, '', location.pathname + было);
    } catch { /* без sessionStorage — откроется полка */ }
  }
  try {
    // реестр и дерево разделов друг от друга не зависят — тянем разом, а не по очереди
    const [idxText, taxText] = await Promise.all([
      fetchText('books/index.json'),
      fetchText('books/taxonomy.json').catch(() => null),
    ]);
    applyRegistry(idxText, taxText);
    library = staticLibrary;
  } catch (err) {
    document.body.dataset.view = 'library';
    showLoadError('Не удалось загрузить список книг (books/index.json): ' + err.message);
    $('#chapter-title').textContent = 'Ошибка';
    return;
  }
  /* Непубличные книги — поверх готового реестра, и первый показ они НЕ держат. Раньше полка
     ждала ответа на books-private/index.json (которого на сайте нет вовсе) и ответа бэкенда;
     при молчащем сервере это ожидание и было пустым экраном. Ждём их только тогда, когда
     без них не решить маршрут: в адресе запись, которой нет в публичном реестре. */
  const params = new URLSearchParams(location.search);
  const нужна = params.get('book') || params.get('info');
  const послеНепубличных = refreshLibrary().then(изменилась => { if (изменилась) onLibraryChanged(); });
  statCheckOwner();   // вошёл хозяин — его устройство в счёт открытий не идёт (не ждём)
  if (нужна && !staticLibrary.some(b => b.id === нужна)) {
    /* Причин две, и обе проверяем, прежде чем показать полку вместо записи: реестр на
       устройстве устарел или запись непубличная. На всё — короткий срок (WANTED_WAIT):
       при обычной связи свежий реестр приходит за доли секунды, и запись открывается сразу;
       при медленной или молчащем сервере читатель не сидит перед пустым экраном —
       показываем полку, а запись откроется сама, когда придёт (retryWanted). */
    const свежийРеестр = Promise.all([
      fetchText('books/index.json', { fresh: true }),
      fetchText('books/taxonomy.json', { fresh: true }).catch(() => null),
    ]).then(([idxText, taxText]) => { applyRegistry(idxText, taxText); composeLibrary(); }, () => {});
    const всё = Promise.all([свежийРеестр, послеНепубличных]);
    await Promise.race([всё, new Promise(готово => setTimeout(готово, WANTED_WAIT))]);
    route();
    всё.then(() => retryWanted());
  } else {
    route();
  }
  // молча проглоченная неудача входа выглядит как «ссылка не работает» — сказать вслух
  if (authBack) {
    toast(authBack.status === 'signed-in'
      ? 'Вход выполнен'
      : 'Вход не удался: ' + (authBack.message || 'срок ссылки истёк'));
  }
  // вошёл — сверить заметки, сборники и место чтения с аккаунтом (не держит первый показ)
  if (signedInNow()) syncSoon(true);
}

init();

/* ===== PWA: воркер (sw.js) — запуск с устройства и чтение без сети =====
   Воркер отдаёт сохранённое сразу, а свежее тянет следом. Значит, на экране может оказаться
   вчерашняя копия, когда на сервере уже лежит сегодняшняя. Что с этим делать, решает
   страница — воркер только сообщает:
     updated       — файл содержимого на сервере оказался другим (в кеше он уже новый);
     shell-updated — обновилась сама читалка.
   Текст под читающим молча не подменяем: абзац, уехавший из-под глаз, хуже вчерашней
   опечатки. Предлагаем — и читатель сам решает, когда. */
let reloadOffered = false;
function offerReload(текст, кнопка) {
  if (reloadOffered) return;      // обновилось десять глав разом — предложение одно
  reloadOffered = true;
  toast(текст, { label: кнопка, run: reloadKeepingPlace });
  setTimeout(() => { reloadOffered = false; }, 15000);
}

/* Перезагрузка, после которой читатель остаётся там, где читал. Место чтения лежит в
   настройках, но адрес сильнее: придя по чужой ссылке (?book=…&c=3&s=s040) и дочитав до
   седьмой главы, после перезагрузки читатель оказался бы снова в третьей. Поэтому сперва
   дописываем место (оно сохраняется с задержкой), потом оставляем в адресе одну запись. */
function reloadKeepingPlace() {
  try { saveSettings(); } catch { /* не вышло — перезагрузим как есть */ }
  if (bookId) {
    /* Открытый «Ясный разбор» — тоже место. Без него «Обновить» из разбора возвращало в
       статью: так и вышло 22.11.2026 по ссылке из Telegram (хозяин: «нажимаю, всё равно
       статья»). Кадр берём живой, а не из адреса: адрес мог отстать. */
    const кадр = razborOpen() && rz.data ? rz.i + 1 : null;
    history.replaceState({}, '', '?book=' + encodeURIComponent(bookId) + (кадр ? '&razbor=' + кадр : ''));
  }
  location.reload();
}

function onSwMessage(msg) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'shell-updated') { offerReload('Читалка обновилась', 'Обновить'); return; }
  if (msg.type !== 'updated' || typeof msg.url !== 'string') return;
  // реестр или дерево разделов: полку пересобираем сами, спрашивать тут не о чем
  if (/\/books\/(index|taxonomy)\.json$/.test(msg.url)) { reloadRegistry(); return; }
  if (/\/books-private\/index\.json$/.test(msg.url)) {
    refreshLibrary().then(изменилась => { if (изменилась) onLibraryChanged(); });
    return;
  }
  // поисковый файл: выбрасываем из памяти — следующий поиск возьмёт свежий
  if (/\/search\.json$/.test(msg.url)) {
    for (const e of library) {
      if (new URL(searchBase(e) + 'search.json', location.href).href === msg.url) searchBooks.delete(e.id);
    }
    return;
  }
  if (!book || privateBook) return;
  const корень = new URL(base, location.href).href;
  if (!msg.url.startsWith(корень)) return;
  // адрес приходит закодированным: «маджлис-2.md» в нём — «%D0%BC%D0%B0…», а в book.json — буквами
  let файл = msg.url.slice(корень.length);
  try { файл = decodeURIComponent(файл); } catch { /* оставим как пришло */ }
  if (файл === 'book.json') { offerReload('Текст обновился', 'Показать'); return; }
  const m = файл.match(/^([^/]+)\/(.+\.md)$/);   // <язык>/<глава>.md; обложки и картинки — не текст
  if (!m || !book.languages.includes(m[1])) return;
  const ci = book.chapters.findIndex(ch => ch.file === m[2]);
  if (ci < 0) return;
  const ключ = bookId + '/' + m[2];
  if (inStream().includes(ci)) {
    staleChapters.add(ключ);       // на экране прежний текст: не покажут сейчас — возьмём заново при заходе
    offerReload('Текст обновился', 'Показать');
  } else {
    chapterCache.delete(ключ);     // глава не на экране — перечитаем, когда откроют
  }
}

if ('serviceWorker' in navigator) {
  // о новой версии читалки воркер говорит сам (shell-updated) — и только когда на экране
  // действительно прежняя оболочка; по смене воркера об этом судить нельзя
  navigator.serviceWorker.addEventListener('message', e => onSwMessage(e.data));
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(err => console.warn('SW не зарегистрирован:', err));
  });
}
