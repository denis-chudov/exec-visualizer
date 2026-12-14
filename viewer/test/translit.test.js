// Transliteration for the voice-over (tools/translit.py): English terms, letters and digits -> Russian-accent
// Cyrillic with Silero stress marks ('+' before the stressed vowel). Generic examples only.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const PY = (() => { for (const p of ['python3', 'python', 'py']) { try { if (spawnSync(p, ['--version']).status === 0) return p; } catch (e) { /* next */ } } return null; })();

// one Python run for every case: {cmu, out: {text: speakable(text)}, rules: {word: _by_rules(word)}}
function translit(texts, rulesWords = []) {
  const code = 'import sys, json; sys.path.insert(0, "tools"); import translit as t; a = json.loads(sys.stdin.read()); '
    + 'print(json.dumps({"cmu": bool(t._cmu()), "out": {x: t.speakable(x) for x in a["t"]}, "rules": {w: t._by_rules(w) for w in a["r"]}}, ensure_ascii=False))';
  const r = spawnSync(PY, ['-c', code], { cwd: ROOT, input: JSON.stringify({ t: texts, r: rulesWords }), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

const skip = PY ? false : 'python not found';

test('letters, acronyms and identifiers are spelled with English letter names', { skip }, () => {
  const cases = {
    'B': 'би', 'A': 'эй', 'x1': 'экс один', 'v12': 'ви двенадцать', 'XY+Z': 'экс уай плюс зед',
    'BBC': 'би би си', 'HTML': 'эйч ти эм эл', 'a cat': 'э кэт', 'a/b': 'э слэш би', 'x → y': 'экс в уай',
  };
  const { out, cmu } = translit(Object.keys(cases));
  if (!cmu) cases['a cat'] = 'э кат'; // the letter rules read "a" as in the spelling
  for (const [k, v] of Object.entries(cases)) assert.equal(out[k], v, k);
});

test('numbers are read in Russian; leading zeros digit by digit', { skip }, () => {
  const cases = { '42': 'сорок два', '007': 'ноль ноль семь', '2025': 'две тысячи двадцать пять', '1000000': 'один миллион', '50%': 'пятьдесят процентов' };
  const { out } = translit(Object.keys(cases));
  for (const [k, v] of Object.entries(cases)) assert.equal(out[k], v, k);
});

test('Russian text is left as it is; only the Latin part changes', { skip }, () => {
  const { out } = translit(['Солнце светит, а BBC молчит', 'Кот B спит.', 'Просто русский текст, без латиницы.']);
  assert.equal(out['Солнце светит, а BBC молчит'], 'Солнце светит, а би би си молчит');
  assert.equal(out['Кот B спит.'], 'Кот би спит.');
  assert.equal(out['Просто русский текст, без латиницы.'], 'Просто русский текст, без латиницы.');
});

test('camelCase, snake_case, kebab-case and dotted names are split into words', { skip }, () => {
  const { out } = translit(['getHTMLPage', 'red_green-blue.v2', 'fooBar']);
  assert.match(out.getHTMLPage, /^гет эйч ти эм эл /);
  assert.match(out['red_green-blue.v2'], /^ред грин .+ ви два$/);
  assert.equal(out.fooBar, 'фу бар');
});

test('words outside the dictionary: letter rules with a stress heuristic', { skip }, () => {
  const { rules } = translit([], ['foobarization', 'zorkify', 'blorptic']);
  assert.equal(rules.foobarization, 'фубариз+ашн');   // before -tion
  assert.equal(rules.blorptic, 'бл+орптик');          // before -ic
  assert.equal(rules.zorkify, 'з+оркифи');            // first syllable
});

test('dictionary words get the CMUdict stress; one-syllable words get none', { skip }, () => {
  const words = ['computer', 'banana', 'guitar', 'umbrella', 'morning', 'cat'];
  const r = translit(words);
  if (!r.cmu) return; // cmudict not installed here: the rule fallback is covered above
  assert.deepEqual(r.out, { computer: 'комп+ютер', banana: 'бан+эна', guitar: 'гит+ар', umbrella: 'амбр+ела', morning: 'м+орнинг', cat: 'кэт' });
});

test('every output: no Latin letters or digits left, at most one stress mark per word, + only before a vowel', { skip }, () => {
  const texts = ['hello world from fooBar_v2 at x12 → {A, B, C}; sunny morning, 50%',
    'Кот B ловит red_ball и спит 30 минут', 'quick brown fox, ABC, getHTMLPage()'];
  const { out } = translit(texts);
  for (const t of texts) {
    const s = out[t];
    assert.ok(!/[A-Za-z0-9]/.test(s), s);
    for (const w of s.split(/[\s,.;:!?—-]+/)) assert.ok((w.match(/\+/g) || []).length <= 1, w);
    assert.ok(!/\+(?![аеёиоуыэюяАЕЁИОУЫЭЮЯ])/.test(s), s);
  }
});
