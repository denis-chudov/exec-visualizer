"""
Deterministic Russian-accent reading of mixed Russian/English text, for a Russian TTS voice.
No LLM and no product-specific word lists: only general rules plus the CMU Pronouncing Dictionary.

    x1, v2    -> экс один, ви два   (letters by their English names, digits in Russian)
    B, XY     -> би, экс уай        (single letters and short consonant runs are spelled)
    HELLO     -> хел+оу             (capitalised words are read as words)
    computer  -> комп+ютер          (CMUdict phonemes -> Cyrillic, vowels nudged towards the spelling;
                                     '+' before the stressed vowel, from CMUdict's primary stress, as Silero reads it)
    42, 2025  -> сорок два, две тысячи двадцать пять

CMUdict comes from `pip install cmudict` (data under a BSD licence). It loads once in ~0.3 s; every lookup after
that is a dict access, so no separate prebuilt file is needed. Without it, or for words it does
not know, a letter-rule fallback is used. Run `python tools/translit.py "some text"` to try it.
"""
import re

LETTER = {
    'a': 'эй', 'b': 'би', 'c': 'си', 'd': 'ди', 'e': 'и', 'f': 'эф', 'g': 'джи', 'h': 'эйч', 'i': 'ай',
    'j': 'джей', 'k': 'кей', 'l': 'эл', 'm': 'эм', 'n': 'эн', 'o': 'оу', 'p': 'пи', 'q': 'кью', 'r': 'ар',
    's': 'эс', 't': 'ти', 'u': 'ю', 'v': 'ви', 'w': 'дабл ю', 'x': 'экс', 'y': 'уай', 'z': 'зед',
}
SYMBOL = {'+': ' плюс ', '=': ' равно ', '%': ' процентов ', '&': ' энд ', '@': ' эт ', '#': ' номер ',
          '→': ' в ', '->': ' в ', '<': ' меньше ', '>': ' больше ', '/': ' слэш '}

# ---------------------------------------------------------------- numbers
_ONES = ['ноль', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять',
         'десять', 'одиннадцать', 'двенадцать', 'тринадцать', 'четырнадцать', 'пятнадцать',
         'шестнадцать', 'семнадцать', 'восемнадцать', 'девятнадцать']
_TENS = ['', '', 'двадцать', 'тридцать', 'сорок', 'пятьдесят', 'шестьдесят', 'семьдесят', 'восемьдесят', 'девяносто']
_HUND = ['', 'сто', 'двести', 'триста', 'четыреста', 'пятьсот', 'шестьсот', 'семьсот', 'восемьсот', 'девятьсот']


def _under_1000(n, fem=False):
    out = []
    if n >= 100:
        out.append(_HUND[n // 100]); n %= 100
    if n >= 20:
        out.append(_TENS[n // 10]); n %= 10
        if n == 0:
            return ' '.join(out)
    if n or not out:
        w = _ONES[n]
        if fem and n == 1: w = 'одна'
        if fem and n == 2: w = 'две'
        out.append(w)
    return ' '.join(x for x in out if x)


def number(s):
    """Russian words for a run of digits; long runs and leading zeros are read digit by digit."""
    if len(s) > 1 and s[0] == '0' or len(s) > 9:
        return ' '.join(_ONES[int(c)] for c in s)
    n = int(s)
    if n < 1000:
        return _under_1000(n)
    parts = []
    for div, forms, fem in ((10 ** 6, ('миллион', 'миллиона', 'миллионов'), False), (1000, ('тысяча', 'тысячи', 'тысяч'), True)):
        q, n = divmod(n, div)
        if q:
            last2, last = q % 100, q % 10
            form = forms[2] if 11 <= last2 <= 14 else forms[0] if last == 1 else forms[1] if 2 <= last <= 4 else forms[2]
            parts.append(_under_1000(q, fem) + ' ' + form)
    if n:
        parts.append(_under_1000(n))
    return ' '.join(parts)


# ---------------------------------------------------------------- CMUdict phonemes -> Cyrillic
_CMU = None


def _cmu():
    global _CMU
    if _CMU is None:
        try:
            import cmudict
            _CMU = cmudict.dict()
        except Exception:  # not installed: letter rules only
            _CMU = {}
    return _CMU


VOWELS = {'AA', 'AE', 'AH', 'AO', 'AW', 'AY', 'EH', 'ER', 'EY', 'IH', 'IY', 'OW', 'OY', 'UH', 'UW'}
CONS = {'B': 'б', 'CH': 'ч', 'D': 'д', 'DH': 'з', 'F': 'ф', 'G': 'г', 'HH': 'х', 'JH': 'дж', 'K': 'к', 'L': 'л',
        'M': 'м', 'N': 'н', 'NG': 'нг', 'P': 'п', 'R': 'р', 'S': 'с', 'SH': 'ш', 'T': 'т', 'TH': 'с', 'V': 'в',
        'W': 'у', 'Y': 'й', 'Z': 'з', 'ZH': 'ж'}
# vowel letter of the spelling -> how a Russian reader says that vowel when the dictionary has a reduced one
SPELL_V = {'a': 'а', 'e': 'е', 'i': 'и', 'o': 'о', 'u': 'а', 'y': 'и'}
IOTATED = {'а': 'я', 'э': 'е', 'е': 'е', 'у': 'ю', 'о': 'ё', 'и': 'и'}


def _vowel_groups(word):
    return re.findall(r'[aeiouy]+', word)


def _vowel(ph, stress, letters, after_cons):
    """Cyrillic for one vowel phoneme; `letters` is the matching vowel group of the spelling (or None)."""
    first = letters[0] if letters else ''
    if ph == 'AH':
        if stress == '0' and letters:
            if len(letters) > 1:          # -tion, -ious: reduced, almost silent
                return ''
            return SPELL_V.get(first, 'а')
        return 'о' if first == 'o' else 'а'
    if ph == 'AA':
        return 'о' if first == 'o' else 'а'
    if ph == 'IH' and stress == '0' and first in ('e', 'a'):
        return 'е' if after_cons else 'э'
    if ph == 'ER':
        if first in ('o', 'a'):
            return SPELL_V[first] + 'р'             # -tor, -lar: as written
        return ('е' if after_cons else 'э') + 'р'
    if ph == 'OW' and stress == '0':
        return 'о'
    if ph == 'EH':
        return 'е' if after_cons else 'э'
    return {'AE': 'э', 'AO': 'о', 'AW': 'ау', 'AY': 'ай', 'EY': 'эй', 'IH': 'и', 'IY': 'и',
            'OW': 'оу', 'OY': 'ой', 'UH': 'у', 'UW': 'у'}[ph]


def _groups_for(word, nvow):
    """Vowel letter groups of the spelling, lined up with the dictionary vowels when possible."""
    groups = _vowel_groups(word)
    if len(groups) == nvow + 1 and re.search(r'e[sd]?$', word):
        groups = groups[:-1]                         # silent final -e, -ed, -es
    return groups if len(groups) == nvow else None


def _nvow(phones):
    return sum(1 for p in phones if p.rstrip('012') in VOWELS)


RU_VOWELS = 'аеёиоуыэюя'


def _mark(parts, k):
    """Silero stress: '+' before the first vowel letter of parts[k], when the word has two or more vowels."""
    if k is None or sum(ch in RU_VOWELS for p in parts for ch in p) < 2:
        return ''.join(parts)
    p = parts[k]
    i = next((j for j, ch in enumerate(p) if ch in RU_VOWELS), None)
    if i is not None:
        parts[k] = p[:i] + '+' + p[i:]
    return ''.join(parts)


def _from_phones(word, phones):
    groups = _groups_for(word, _nvow(phones))
    use_spelling = groups is not None
    out, vi, prev_cons = [], 0, False
    stressed = None                                  # index in `out` of the primary-stressed vowel (CMUdict '1')
    for i, p in enumerate(phones):
        base, stress = p.rstrip('012'), p[len(p.rstrip('012')):]
        if base in VOWELS:
            letters = groups[vi] if use_spelling and vi < len(groups) else None
            vi += 1
            v = _vowel(base, stress, letters, prev_cons)
            if out and out[-1] == 'й' and v and v[0] in IOTATED:   # Y + vowel -> я, ю, е
                out[-1] = IOTATED[v[0]] + v[1:]
            else:
                out.append(v)
            if stress == '1' and stressed is None and v:
                stressed = len(out) - 1
            prev_cons = False
        else:
            # W after a consonant is said as в (quick -> квик), elsewhere as у (wait -> уэйт)
            out.append('в' if base == 'W' and prev_cons else CONS[base])
            prev_cons = True
    if out and out[0].startswith('ё'):
        out[0] = 'йо' + out[0][1:]
    return _mark(out, stressed)


# ---------------------------------------------------------------- letter-rule fallback
_RULES = [
    ('tion', 'шн'), ('sion', 'жн'), ('ough', 'ау'), ('igh', 'ай'), ('sch', 'ск'), ('tch', 'ч'),
    ('sh', 'ш'), ('ch', 'ч'), ('th', 'т'), ('ph', 'ф'), ('ck', 'к'), ('qu', 'кв'), ('wh', 'у'), ('kn', 'н'),
    ('oo', 'у'), ('ee', 'и'), ('ea', 'и'), ('ou', 'ау'), ('ow', 'оу'), ('ai', 'эй'), ('ay', 'эй'), ('ey', 'эй'),
    ('oa', 'оу'), ('oi', 'ой'), ('oy', 'ой'), ('au', 'о'), ('aw', 'о'), ('ew', 'ю'), ('ie', 'и'), ('ng', 'нг'),
    ('x', 'кс'), ('j', 'дж'), ('w', 'у'), ('q', 'к'), ('h', 'х'),
    ('a', 'а'), ('b', 'б'), ('d', 'д'), ('e', 'е'), ('f', 'ф'), ('g', 'г'), ('i', 'и'), ('k', 'к'), ('l', 'л'),
    ('m', 'м'), ('n', 'н'), ('o', 'о'), ('p', 'п'), ('r', 'р'), ('s', 'с'), ('t', 'т'), ('u', 'а'), ('v', 'в'),
    ('y', 'и'), ('z', 'з'),
]


def _by_rules(word):
    w = word.lower()
    if len(w) > 3 and w.endswith('e') and w[-2] not in 'aeiouy':
        w = w[:-1]                                   # silent final e
    out, i = [], 0
    while i < len(w):
        if w[i] == 'c' and not w.startswith('ck', i) and not w.startswith('ch', i):
            out.append('с' if i + 1 < len(w) and w[i + 1] in 'eiy' else 'к'); i += 1; continue
        if w[i] == 'y' and i == 0:
            out.append('й'); i += 1; continue
        for a, b in _RULES:
            if w.startswith(a, i):
                out.append(b); i += len(a); break
        else:
            i += 1
    if out and out[0].startswith('е'):
        out[0] = 'э' + out[0][1:]
    # stress for words CMUdict does not know: before -tion/-sion/-ic endings, else the first syllable
    vi = [k for k, p in enumerate(out) if any(ch in RU_VOWELS for ch in p)]
    if not vi:
        return ''.join(out)
    k = vi[0]
    if re.search(r'(tion|sion|ic|ity)s?$', w) and len(vi) >= 2:
        k = vi[-2] if not re.search(r'(tion|sion)s?$', w) else vi[-1] if out[-1] in ('шн', 'жн') else vi[-2]
    return _mark(out, k)


# ---------------------------------------------------------------- words and text
def _spell(letters):
    return ' '.join(LETTER[c] for c in letters.lower())


def english_word(w):
    """One run of Latin letters (no digits) -> Cyrillic."""
    low = w.lower()
    if w == 'a':
        return 'э'                                   # the article; a capital A is the letter
    if len(w) == 1:
        return LETTER[low]
    # acronyms: short all-caps runs, or anything without a vowel (XY, BBC, HTML)
    if (w.isupper() and len(w) <= 3 and low not in _cmu()) or not re.search(r'[aeiouy]', low):
        return _spell(w)
    prons = _cmu().get(low)
    if prons:
        # prefer the pronunciation that lines up with the spelling (several CMUdict variants)
        best = next((p for p in prons if _groups_for(low, _nvow(p)) is not None), prons[0])
        return _from_phones(low, best)
    return _by_rules(low)


def _split_identifier(tok):
    """camelCase, snake_case, kebab-case, dotted.names, letters+digits -> parts."""
    parts = []
    for chunk in re.split(r'[_.\-]+', tok):
        parts += re.findall(r'[A-Z]+(?=[A-Z][a-z])|[A-Z]?[a-z]+|[A-Z]+|\d+', chunk)
    return parts


def speakable(text):
    """Text for a Russian voice: every Latin word, letter and digit is replaced by Cyrillic."""
    s = text
    for k in sorted(SYMBOL, key=len, reverse=True):
        s = s.replace(k, SYMBOL[k])
    s = re.sub(r'[{}\[\]()"«»`]', ' ', s)

    def repl(m):
        tok = m.group(0)
        words = []
        for part in _split_identifier(tok):
            words.append(number(part) if part.isdigit() else english_word(part))
        out = ' '.join(w for w in words if w)
        return out[:1].upper() + out[1:] if tok[:1].isupper() and len(tok) > 1 and not tok.isupper() else out

    s = re.sub(r'[A-Za-z0-9]+(?:[_.\-][A-Za-z0-9]+)*', repl, s)
    return re.sub(r'\s+', ' ', s).replace(' ,', ',').replace(' .', '.').strip()


def _selftest():
    cases = {'x1': 'экс один', 'v2': 'ви два', 'B': 'би', 'XY+Z': 'экс уай плюс зед', 'BBC': 'би би си',
             '42': 'сорок два', '007': 'ноль ноль семь', '2025': 'две тысячи двадцать пять'}
    for src, want in cases.items():
        got = speakable(src)
        assert got == want, f'{src!r}: {got!r} != {want!r}'
    # stress: '+' before the stressed vowel, none in one-syllable words; Russian words are left as they are
    assert _by_rules('foobarization').endswith('+ашн'), _by_rules('foobarization')
    assert '+' not in speakable('cat') and speakable('Солнце светит') == 'Солнце светит'
    if _cmu():
        for w, want in {'computer': 'комп+ютер', 'guitar': 'гит+ар', 'banana': 'бан+эна'}.items():
            assert speakable(w) == want, f'{w!r}: {speakable(w)!r} != {want!r}'
    sample = 'hello world from fooBar_v2 at x12 → {A, B, C}; sunny morning, 50%'
    out = speakable(sample)
    assert not re.search(r'[A-Za-z0-9]', out), out
    print('translit ok:', out)


if __name__ == '__main__':
    import sys
    if sys.argv[1:] == ['--selftest']:
        _selftest()
        sys.exit(0)
    for arg in sys.argv[1:] or ['hello world from fooBar_v2 at x12; XY+Z, 42, sunny morning']:
        print(speakable(arg))
