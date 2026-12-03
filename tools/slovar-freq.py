"""Частоты слов для отсева редких заголовков словаря (tools/slovar-build.py --freq).

Нужен wordfreq — он есть в окружении выравнивания:
  /mnt/data/projects-data/chitalka-parallel/vyravnivanie/.venv/bin/python tools/slovar-freq.py \
      <kaikki...jsonl> <выход.tsv>
Пишет строки «слово<TAB>частота» для слов с русскими переводами или формами.
"""
import json
import sys

from wordfreq import word_frequency

src, out = sys.argv[1], sys.argv[2]
ws = set()
for line in open(src, encoding='utf-8'):
    # предфильтр по строке: нужны только статьи с русскими переводами или формами
    if '"Russian"' not in line and 'form_of' not in line and 'alt_of' not in line:
        continue
    try:
        ws.add(json.loads(line)['word'].lower())
    except (ValueError, KeyError, AttributeError):
        continue
with open(out, 'w', encoding='utf-8') as f:
    for w in sorted(ws):
        f.write(f"{w}\t{word_frequency(w, 'en')}\n")
print(len(ws), 'слов', file=sys.stderr)
