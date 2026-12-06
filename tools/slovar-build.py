#!/usr/bin/env python3
"""Сборка офлайн-словаря en->ru для карточки слова из выгрузки wiktextract (kaikki.org).

Запуск: python3 -I tools/slovar-build.py <kaikki...jsonl> [папка вывода] [--bez-g] [--freq файл]
  --bez-g      не писать пояснения "g" (экономия размера)
  --freq файл  строки "слово<TAB>частота"; при перегрузе по размеру редкие заголовки выбрасываются
Данные из файла — недоверенные: только json.loads и строки, ничего не исполняется.
"""
import json, os, re, sys, time, unicodedata

POS_RU = {"noun": "сущ.", "verb": "гл.", "adj": "прил.", "adv": "нареч.", "prep": "предл.",
          "conj": "союз", "pron": "мест.", "intj": "межд.", "phrase": "фраза", "det": "опред.",
          "num": "числ.", "particle": "част."}
SKIP_POS = {"name", "character", "symbol", "prefix", "suffix", "affix"}
OK_WORD = re.compile(r"^[^\W\d_]+(?:[ '’\-][^\W\d_]+)*$")
MAX_GROUPS, MAX_WORDS, MAX_PER_GROUP, MAX_G = 6, 12, 4, 50
# с транскрипцией (04.12.2026 → 06.12.2026) словарь вырос: файл до 380 КБ (~100 КБ сжатым), всего до 14 МБ
MAX_SHARD, MAX_TOTAL = 380_000, 14_000_000


# Транскрипция: британская (так в наших школьных словарях), нет — американская, потом любая
# не устаревшая и не диалектная. «ɹ» Викисловаря пишем привычным «r».
IPA_PREFER = ("Received-Pronunciation", "UK", "British", "General-American", "US")
IPA_SKIP = {"obsolete", "Early", "Modern", "Scotland", "Northern-Ireland", "Ireland", "dialectal",
            "archaic", "India", "South-Africa", "Southern", "Northern-England", "Geordie"}


def pick_ipa(sounds):
    best, rank = None, 99
    for snd in sounds or []:
        ipa = snd.get("ipa") if isinstance(snd, dict) else None
        if not isinstance(ipa, str) or not ipa.startswith(("/", "[")):
            continue
        tags = set(snd.get("tags") or [])
        if tags & IPA_SKIP:
            continue
        r = min([IPA_PREFER.index(t) for t in tags if t in IPA_PREFER] or [len(IPA_PREFER)])
        if r < rank:
            best, rank = ipa, r
    if not best:
        return ""
    best = best.strip("/[]").split(",")[0].strip()
    # как в обычном словаре: без точек слогов, связок «t͡ʃ», тёмного «ɫ» и значка неслоговости
    for a, b in (("ɹ", "r"), ("ɫ", "l"), (".", ""), ("\u0361", ""), ("\u035c", ""), ("\u032f", ""), ("ɾ", "t"), ("ʰ", "")):
        best = best.replace(a, b)
    return best if 0 < len(best) <= 40 else ""


def clean_ru(w):
    w = unicodedata.normalize("NFC", w)
    w = w.replace("́", "").replace("̀", "")
    return " ".join(w.split())


def shard_key(h):
    a = h[0]
    if not ("a" <= a <= "z"):
        return "_"
    if len(h) > 1 and "a" <= h[1] <= "z":
        return a + h[1]
    return a + "_"


def main():
    args = sys.argv[1:]
    bez_g = "--bez-g" in args
    if bez_g:
        args.remove("--bez-g")
    freq_path = None
    if "--freq" in args:
        i = args.index("--freq")
        freq_path = args[i + 1]
        del args[i:i + 2]
    if not args:
        sys.exit(__doc__)
    src = args[0]
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    out = args[1] if len(args) > 1 else os.path.join(root, "slovar", "en-ru")
    t0 = time.time()

    groups = {}   # заголовок -> {(pos, gloss): [ru...]}  (порядок вставки сохраняется)
    lemmas = {}   # заголовок -> [леммы по form_of] (took -> take)
    alts = {}     # заголовок -> [«другое написание» по alt_of] (grey -> gray)
    fr = {}       # частоты (--freq): из нескольких лемм берём самую ходовую
    ipas = {}     # заголовок -> транскрипция (первая подходящая из его статей)
    if freq_path:
        for l in open(freq_path, encoding="utf-8"):
            a, _, b = l.rstrip("\n").partition("\t")
            if b:
                fr[a] = float(b)
    n = 0
    for line in open(src, encoding="utf-8"):
        try:
            e = json.loads(line)
        except ValueError:
            continue
        n += 1
        if e.get("lang_code", "en") != "en":
            continue
        pos = e.get("pos", "")
        w = e.get("word")
        if not isinstance(w, str) or pos in SKIP_POS:
            continue
        h = w.strip().lower()
        if not h or not OK_WORD.match(h):
            continue
        pr = POS_RU.get(pos, "")
        if h not in ipas and e.get("sounds"):
            t = pick_ipa(e["sounds"])
            if t:
                ipas[h] = t
        trs = list(e.get("translations") or [])
        for s in e.get("senses") or []:
            trs.extend(s.get("translations") or [])
            # form_of и alt_of — отдельно: «другое написание» годится только слову без своих
            # переводов (grey -> gray), иначе выходит pall -> pawl
            # все кандидаты: первая попавшаяся форма бывает архаичной (imagined -> imagin)
            for k, dst in (("form_of", lemmas), ("alt_of", alts)):
                for f in s.get(k) or []:
                    lw = f.get("word") if isinstance(f, dict) else None
                    if isinstance(lw, str):
                        lw = lw.strip().lower()
                        if lw and lw != h and lw not in dst.setdefault(h, []):
                            dst[h].append(lw)
        for t in trs:
            if not isinstance(t, dict):
                continue
            if t.get("lang_code") != "ru" and t.get("lang") != "Russian":
                continue
            r = t.get("word")
            if not isinstance(r, str):
                continue
            r = clean_ru(r)
            if not r:
                continue
            g = (t.get("sense") or "").strip()[:MAX_G].strip()
            d = groups.setdefault(h, {})
            lst = d.setdefault((pr, g), [])
            if r not in lst:
                lst.append(r)
    print("строк:", n, "заголовков с переводами:", len(groups), file=sys.stderr)

    words = {}
    for h, d in groups.items():
        s, total, seen = [], 0, set()
        for (pr, g), rs in d.items():
            if len(s) >= MAX_GROUPS or total >= MAX_WORDS:
                break
            rs2 = []
            for r in rs:
                if r in seen:
                    continue
                if len(rs2) >= MAX_PER_GROUP or total + len(rs2) >= MAX_WORDS:
                    break
                rs2.append(r)
            if not rs2:
                continue
            seen.update(rs2)
            total += len(rs2)
            s.append({"p": pr, "g": "" if bez_g else g, "r": rs2})
        if s:
            words[h] = {"s": s}
    nform = 0
    own_words = set(words)   # статьи со своими переводами; формы добавятся ниже

    def best(cands, pool):
        # лемма со своими переводами; из них — самая частая (imagine, а не imagin)
        ok = [c for c in cands if c in pool]
        return max(ok, key=lambda c: fr.get(c, 0.0)) if ok else None

    links = {}
    heads = set(lemmas) | set(alts)
    for h in heads:
        own = h in own_words
        lm = best(lemmas.get(h, []), own_words)
        if not lm and not own:
            lm = best(alts.get(h, []), own_words)
        if lm:
            links[h] = lm
    # второй проход: лемма сама лишь форма (whiskies -> whisky -> whiskey)
    for h in heads - set(links) - own_words:
        lm = best(lemmas.get(h, []), links) or best(alts.get(h, []), links)
        if lm:
            links[h] = lm
    # цепочки сводим к конечной статье, не трогая words до конца — порядок не должен влиять
    final = {}
    for h, lm in links.items():
        seen_l = {h}
        while lm not in own_words and lm in links and lm not in seen_l:
            seen_l.add(lm)
            lm = links[lm]
        if lm in own_words:
            final[h] = lm
    for h, lm in final.items():
        words.setdefault(h, {})["l"] = lm
        nform += 1
    nipa = 0
    for h, v in words.items():
        if h in ipas:
            v["t"] = ipas[h]
            nipa += 1
    print("с транскрипцией:", nipa, file=sys.stderr)

    def pack(ws):
        sh = {}
        for h in sorted(ws):
            sh.setdefault(shard_key(h), {})[h] = ws[h]
        return {k: json.dumps({"v": 1, "w": dict(sorted(v.items()))}, ensure_ascii=False,
                              separators=(",", ":")) for k, v in sh.items()}

    packed = pack(words)

    def over(p):
        return max(len(v.encode()) for v in p.values()) > MAX_SHARD or \
            sum(len(v.encode()) for v in p.values()) > MAX_TOTAL

    cut = []
    if over(packed) and not bez_g:
        for ws in words.values():
            for g in ws.get("s", []):
                g["g"] = ""
        packed = pack(words)
        cut.append("убраны пояснения g")
    if over(packed):
        if not freq_path:
            sys.exit("не влезает; нужен --freq файл для отсева редких")
        dropped = 0

        def drop(h):
            nonlocal dropped
            if words.pop(h, None) is not None:
                dropped += 1

        def sweep():  # формы, чья лемма пропала и своих переводов нет
            for h in [h for h, v in words.items() if "s" not in v and v["l"] not in words]:
                drop(h)

        def shard_sizes():
            return {k: len(v.encode()) for k, v in pack(words).items()}

        # 1) раздутые шарды: выбрасываем самые редкие внутри шарда
        for _ in range(50):
            big = [k for k, z in shard_sizes().items() if z > MAX_SHARD]
            if not big:
                break
            for k in big:
                hs = sorted((h for h in words if shard_key(h) == k), key=lambda x: fr.get(x, 0.0))
                for h in hs[:max(1, len(hs) // 20)]:
                    drop(h)
            sweep()
        # 2) общий размер: редкие по всему словарю
        order = sorted(words, key=lambda x: fr.get(x, 0.0))
        i = 0
        step = max(1, len(order) // 200)
        while sum(shard_sizes().values()) > MAX_TOTAL and i < len(order):
            for h in order[i:i + step]:
                drop(h)
            i += step
            sweep()
        packed = pack(words)
        cut.append("выброшено редких заголовков: %d" % dropped)

    os.makedirs(out, exist_ok=True)
    for f in os.listdir(out):
        if f.endswith(".json"):
            os.remove(os.path.join(out, f))
    for k, v in packed.items():
        with open(os.path.join(out, k + ".json"), "w", encoding="utf-8") as fh:
            fh.write(v)
    date = time.strftime("%Y-%m-%d", time.gmtime(os.path.getmtime(src)))
    idx = {"v": 1, "shards": sorted(packed), "count": len(words),
           "source": "Wiktionary via wiktextract (kaikki.org)", "date": date}
    with open(os.path.join(out, "index.json"), "w", encoding="utf-8") as fh:
        json.dump(idx, fh, ensure_ascii=False, separators=(",", ":"))
    nform = sum(1 for v in words.values() if "l" in v)
    sizes = {k: len(v.encode()) for k, v in packed.items()}
    big = max(sizes, key=sizes.get)
    print("заголовков: %d (из них форм с l: %d); шардов: %d; всего %d Б; больше всех %s = %d Б; урезано: %s; %.0f с"
          % (len(words), nform, len(packed), sum(sizes.values()), big, sizes[big], cut or "нет", time.time() - t0),
          file=sys.stderr)


main()
