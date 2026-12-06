#!/usr/bin/env python3
"""Пары предложений внутри уже спаренных абзацев — для режима «по предложениям».

Абзацы книги уже стоят парами (секторы sNNN). Здесь каждый сектор режется на
предложения с обеих сторон, модель LaBSE находит, какое предложение перевода отвечает
какому предложению оригинала (с допуском 1:2, 2:1, 2:2 — переводчик сливает и делит),
и в книгу кладётся `align/<глава>.json`:

    {"v": 1, "langs": ["en", "ru"],
     "s": {"s001": [["astheplanefl…", "самолёткружил…"], …], …}}

Каждая пара предложений записана началом с обеих сторон: первые буквы и цифры, в нижнем
регистре, без пробелов и знаков. Читалка ищет эти начала в показанном тексте абзаца и режет
по ним — поэтому ей не нужно повторять здешнее деление на предложения, а разметка
(курсив, сноски) не мешает. Не нашлось начало — абзац остаётся целым.

    PY=/mnt/data/projects-data/chitalka-parallel/vyravnivanie/.venv/bin/python
    $PY tools/align-sentences.py books-private/cade-b1            # все главы
    $PY tools/align-sentences.py books-private/cade --chapter 01.md

Книге в book.json ставится "align": ["en", "ru"] — читалка грузит пары только у таких книг.
"""
import argparse
import json
import os
import re
import sys
from pathlib import Path

import numpy as np

ДАННЫЕ = Path('/mnt/data/projects-data/chitalka-parallel/vyravnivanie')
os.environ.setdefault('HF_HOME', str(ДАННЫЕ / 'hf'))
МОДЕЛЬ = 'sentence-transformers/LaBSE'

ПРОПУСК = 0.3        # предложение без пары
ЗА_ЛИШНЕЕ = 0.1      # надбавка за каждое предложение сверх 1:1
ШАГИ = [(1, 1), (1, 2), (2, 1), (1, 3), (3, 1), (2, 2), (1, 0), (0, 1)]
ДЛИНА_НАЧАЛА = 24    # сколько букв начала пары записывать

МЕТКА = re.compile(r'<!--\s*(s\d+)([a-z]?)\s*-->')
СЛУЖЕБНОЕ = re.compile(r'<!--\s*(?:fn|p)\d+\s*-->')

СОКРАЩЕНИЯ = {
    'mr', 'mrs', 'ms', 'dr', 'st', 'jr', 'sr', 'mt', 'lt', 'sgt', 'capt', 'col', 'gen',
    'prof', 'rev', 'no', 'vol', 'etc', 'vs', 'u.s', 'т', 'г', 'гг', 'им', 'ул', 'д', 'стр',
    'см', 'т.е', 'т.д', 'т.п', 'тов', 'гр', 'проф', 'ст',
}


def секторы(путь):
    """id сектора → текст абзаца (без плашек, картинок, сносок и разметки).
    Сноски в конце главы (после <!-- fnN -->) отрезаются."""
    текст = путь.read_text(encoding='utf-8')
    м = re.search(r'<!--\s*fn\d+\s*-->', текст)
    if м:
        текст = текст[:м.start()]
    текст = СЛУЖЕБНОЕ.sub('', текст)
    куски = МЕТКА.split(текст)
    итог = {}
    for i in range(1, len(куски), 3):
        sid = куски[i]
        тело = чистый(куски[i + 2])
        if тело:
            итог[sid] = (итог[sid] + ' ' + тело) if sid in итог else тело
    return итог


def чистый(тело):
    строки = []
    for с in тело.splitlines():
        if с.lstrip().startswith('>'):       # плашка (> [!grammar]) — не текст абзаца
            continue
        if re.match(r'\s*!\[', с):           # картинка
            continue
        строки.append(с)
    т = ' '.join(строки)
    т = re.sub(r'\[\^\d+\]', '', т)                       # ссылки на сноски
    т = re.sub(r'\[`?([^\]`]+)`?\]\([^)]*\)', r'\1', т)   # ссылки и термины глоссария
    т = re.sub(r'[*_`]+', '', т)
    return re.sub(r'\s+', ' ', т).strip()


def предложения(абзац):
    """Режет абзац на предложения. Не рвёт на инициалах и сокращениях, а реплику
    «— Нет! — сказал он» оставляет целой (как tools/align-pairs.py)."""
    части, начало = [], 0
    for м in re.finditer(r'[.!?…]+[\'"»”’)]*\s+', абзац):
        конец = м.end()
        дальше = абзац[конец:конец + 2]
        if not дальше or not re.match(r'[A-ZА-ЯЁ\'"«“–—\-0-9]', дальше):
            continue
        слово = re.search(r'([\w.]+)[.!?…]+[\'"»”’)]*\s+$', абзац[начало:конец])
        if слово and (слово.group(1).lower().rstrip('.') in СОКРАЩЕНИЯ or re.fullmatch(r'[A-ZА-ЯЁ]', слово.group(1))):
            continue
        if re.match(r'[–—-]\s*[a-zа-яё]', дальше + абзац[конец + 2:конец + 3]):
            continue
        части.append(абзац[начало:конец].strip())
        начало = конец
    хвост = абзац[начало:].strip()
    if хвост:
        части.append(хвост)
    return части


def начало(текст):
    """Первые буквы и цифры — так же нормализует читалка (\\p{L}\\p{N}, нижний регистр)."""
    return ''.join(ч for ч in текст.lower() if ч.isalnum())[:ДЛИНА_НАЧАЛА]


def выровнять(ве, вр):
    """Монотонное выравнивание предложений одного абзаца. → [(список_e, список_r)]."""
    n, m = len(ве), len(вр)
    М = ве @ вр.T

    def сходство(i, a, j, b):
        se, sr = ве[i - a:i].sum(0), вр[j - b:j].sum(0)
        return float(se @ sr / (np.linalg.norm(se) * np.linalg.norm(sr) + 1e-9))

    БОЛЬШЕ = 1e9
    цена = np.full((n + 1, m + 1), БОЛЬШЕ)
    откуда = {}
    цена[0, 0] = 0
    for i in range(n + 1):
        for j in range(m + 1):
            if цена[i, j] >= БОЛЬШЕ:
                continue
            for a, b in ШАГИ:
                ii, jj = i + a, j + b
                if ii > n or jj > m:
                    continue
                if a == 0 or b == 0:
                    шаг = ПРОПУСК * (a + b)
                else:
                    с = М[i, j] if a == b == 1 else сходство(ii, a, jj, b)
                    шаг = (1 - с) * max(a, b) + ЗА_ЛИШНЕЕ * (a + b - 2)
                if цена[i, j] + шаг < цена[ii, jj]:
                    цена[ii, jj] = цена[i, j] + шаг
                    откуда[(ii, jj)] = (i, j)
    путь, i, j = [], n, m
    while (i, j) != (0, 0):
        pi, pj = откуда[(i, j)]
        путь.append((list(range(pi, i)), list(range(pj, j))))
        i, j = pi, pj
    путь.reverse()
    # предложение без пары — к соседней паре: в режиме «по предложениям» пустая клетка
    # напротив читается хуже, чем лишнее предложение в строке
    слитый = []
    for e, r in путь:
        if (not e or not r) and слитый:
            слитый[-1] = (слитый[-1][0] + e, слитый[-1][1] + r)
        elif слитый and (not слитый[-1][0] or not слитый[-1][1]):
            слитый[-1] = (слитый[-1][0] + e, слитый[-1][1] + r)
        else:
            слитый.append((e, r))
    return слитый


def main():
    разбор = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    разбор.add_argument('книга')
    разбор.add_argument('--chapter', help='только эта глава (имя файла, 01.md)')
    арг = разбор.parse_args()
    книга = Path(арг.книга)
    манифест = json.loads((книга / 'book.json').read_text(encoding='utf-8'))
    языки = манифест['languages']
    if len(языки) != 2:
        sys.exit('нужна двуязычная книга')
    o, t = языки
    from sentence_transformers import SentenceTransformer
    модель = SentenceTransformer(МОДЕЛЬ, device='cpu')
    (книга / 'align').mkdir(exist_ok=True)
    всего_пар = всего_11 = 0
    for гл in манифест['chapters']:
        файл = гл.get('file')
        if not файл or (арг.chapter and файл != арг.chapter):
            continue
        пе, пр = книга / o / файл, книга / t / файл
        if not пе.exists() or not пр.exists():
            continue
        се, ср = секторы(пе), секторы(пр)
        общие = [sid for sid in се if sid in ср]
        режь = {sid: (предложения(се[sid]), предложения(ср[sid])) for sid in общие}
        все = [x for sid in общие for сторона in режь[sid] for x in сторона]
        векторы = модель.encode(все, batch_size=64, normalize_embeddings=True, show_progress_bar=False)
        k, выход, пар, пар11 = 0, {}, 0, 0
        for sid in общие:
            пe, пr = режь[sid]
            ве = векторы[k:k + len(пe)]; k += len(пe)
            вр = векторы[k:k + len(пr)]; k += len(пr)
            if not пe or not пr:
                continue
            # и абзац из одного предложения пишется: карточке слова пара скажет, что перевод
            # предложения — весь абзац перевода (сама читалка делит такие предложения иначе)
            # одна пара на весь абзац (2 предложения против 1) тоже пишется: карточке слова
            # она скажет, что перевод предложения — весь абзац перевода; резать такой абзац
            # на строки читалка не станет
            бусины = выровнять(ве, вр)
            выход[sid] = [[начало(пe[e[0]]), начало(пr[r[0]])] for e, r in бусины]
            пар += len(бусины)
            пар11 += sum(1 for e, r in бусины if len(e) == 1 and len(r) == 1)
        (книга / 'align' / (Path(файл).stem + '.json')).write_text(
            json.dumps({'v': 1, 'langs': [o, t], 's': выход}, ensure_ascii=False, separators=(',', ':')),
            encoding='utf-8')
        всего_пар += пар
        всего_11 += пар11
        print(f'{файл}: абзацев с парами {len(выход)} из {len(общие)}, пар {пар}, из них 1:1 {пар11}', flush=True)
    if всего_пар:
        print(f'всего пар {всего_пар}, 1:1 — {100 * всего_11 / всего_пар:.0f}%')
    if манифест.get('align') != [o, t]:
        манифест['align'] = [o, t]
        (книга / 'book.json').write_text(json.dumps(манифест, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        print('book.json: "align" поставлен')


if __name__ == '__main__':
    main()
