'use strict';

/*
 * Общее для инструментов, которые ходят в Supabase под секретным ключом (zametki.js, dostup.js).
 *
 * Ключ (service_role / sb_secret_…) ОБХОДИТ RLS, поэтому живёт только вне репозитория:
 *   1) переменная окружения SUPABASE_SERVICE_KEY, а если её нет —
 *   2) файл ~/.config/biblioteka-tawhid.env со строкой SUPABASE_SERVICE_KEY=… (права 600).
 * В файлы проекта и в вывод ключ не пишется никогда. URL проекта — из supabase/config.js,
 * того же, что у читалки, чтобы не разъехались.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const ENV_FILE = path.join(os.homedir(), '.config', 'biblioteka-tawhid.env');

function serviceKey() {
  if (process.env.SUPABASE_SERVICE_KEY) return process.env.SUPABASE_SERVICE_KEY.trim();
  try {
    const m = fs.readFileSync(ENV_FILE, 'utf8').match(/^\s*SUPABASE_SERVICE_KEY\s*=\s*['"]?([^'"\s]+)/m);
    if (m) return m[1];
  } catch { /* файла нет — скажем ниже */ }
  console.error('Нет секретного ключа: задайте SUPABASE_SERVICE_KEY или положите его в ' + ENV_FILE
    + ' (Supabase → Project Settings → API keys → secret).');
  process.exit(1);
}

function projectUrl() {
  const src = fs.readFileSync(path.join(ROOT, 'supabase', 'config.js'), 'utf8');
  const m = src.match(/url:\s*'([^']+)'/);
  if (!m) { console.error('В supabase/config.js не нашёлся url проекта.'); process.exit(1); }
  return m[1].replace(/\/+$/, '');
}

function client() {
  const KEY = serviceKey(), BASE = projectUrl();
  async function req(pathname, opts = {}) {
    const res = await fetch(BASE + pathname, Object.assign({}, opts, {
      headers: Object.assign({ apikey: KEY, Authorization: 'Bearer ' + KEY }, opts.headers || {}),
    }));
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!res.ok) {
      const msg = (data && (data.message || data.msg || data.error_description || data.hint)) || text || ('HTTP ' + res.status);
      const err = new Error(`${res.status}: ${msg}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }
  // все пользователи проекта: id → почта, имя (admin API, постранично)
  async function users() {
    const out = new Map();
    for (let page = 1; page < 100; page++) {
      const r = await req(`/auth/v1/admin/users?per_page=200&page=${page}`);
      const list = (r && r.users) || [];
      for (const u of list) out.set(u.id, { email: (u.email || '').toLowerCase(), name: (u.user_metadata && (u.user_metadata.full_name || u.user_metadata.name)) || '' });
      if (list.length < 200) break;
    }
    return out;
  }
  return { req, users };
}

/* Манифест книги — из books/ или books-private/ (для глав и названия в выгрузке). */
function manifestOf(id) {
  // books-private/ под .gitignore и в отдельной рабочей копии (git worktree) её нет — смотрим
  // ещё в основной папке репозитория
  const roots = [ROOT];
  try {
    const common = require('child_process').execSync('git rev-parse --path-format=absolute --git-common-dir',
      { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    if (common) roots.push(path.dirname(common));
  } catch { /* не git — и ладно */ }
  for (const root of roots) for (const dir of ['books', 'books-private']) {
    try { return JSON.parse(fs.readFileSync(path.join(root, dir, id, 'book.json'), 'utf8')); } catch { /* дальше */ }
  }
  return null;
}

module.exports = { client, manifestOf, ROOT };
