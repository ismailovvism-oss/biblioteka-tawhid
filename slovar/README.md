# Словарь en→ru для карточки слова

Офлайн-словарь «английское слово → русские переводы» для параллельной читалки. Лежит
шардами `en-ru/<две буквы>.json` (формат `{"v":1,"w":{слово: запись}}`), список шардов — в
`en-ru/index.json`. Запись: `s` — группы значений (`p` часть речи, `g` короткое пояснение,
`r` русские слова), `l` — лемма, если слово — форма другого слова (took → take).

## Откуда

Английский Викисловарь (Wiktionary), выгрузка проекта wiktextract с kaikki.org:
файл `kaikki.org-dictionary-English.jsonl`, дата выгрузки — в `en-ru/index.json` (поле `date`).
Сам файл (~3 ГБ) лежит вне проекта: `/mnt/data/projects-data/chitalka-parallel/slovar-istochnik/`.

## Лицензия

Данные — CC BY-SA 4.0. Авторы — участники Викисловаря (Wiktionary contributors).
Извлечение данных — wiktextract (Tatu Ylonen, https://github.com/tatuylonen/wiktextract).
Производная работа остаётся под CC BY-SA 4.0; указание источника обязательно (оно в `index.json`).

## Как пересобрать

Из корня репозитория, два шага (частоты — один раз на выгрузку, ~3 мин):

    SRC=/mnt/data/projects-data/chitalka-parallel/slovar-istochnik/kaikki.org-dictionary-English.jsonl
    /mnt/data/projects-data/chitalka-parallel/vyravnivanie/.venv/bin/python tools/slovar-freq.py "$SRC" /mnt/data/projects-data/chitalka-parallel/slovar-istochnik/freq.tsv
    python3 -I tools/slovar-build.py "$SRC" --bez-g --freq /mnt/data/projects-data/chitalka-parallel/slovar-istochnik/freq.tsv

Вторым аргументом можно задать папку вывода. `--bez-g` — без английских пояснений к группам
значений (с ними словарь не влезает в 10 МБ и 300 КБ на файл), `--freq` — отсев редких
заголовков в переполненных файлах. ⚠️ На kaikki.org этот файл помечен устаревшим (DEPRECATED);
пропадёт — пересобирать из их `rawdata`.

Словарная форма (`"l"`): у слова без своих переводов — по `form_of`, а если его нет — по
`alt_of` («другое написание»: grey → gray); у слова со своими переводами — только по `form_of`,
иначе выходили связи вроде pall → pawl.
