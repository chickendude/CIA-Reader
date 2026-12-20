import type { PatternOptions } from './profiles';
import type { RussianPattern } from './russian-patterns';
import { key, stress, suffix } from './russian-stress';

type Conjugation = 'first' | 'ending' | 'mobile' | 'fixed';

const rules: { kind: Conjugation; label: string; ending: RegExp }[] = [
  { kind: 'first', label: 'First conjugation (читать, делать)', ending: /[аея]ть$/u },
  { kind: 'ending', label: 'Second conjugation, stressed endings (говори́ть)', ending: /ить$/u },
  { kind: 'mobile', label: 'Second conjugation, shifting stress (люби́ть, учи́ться)', ending: /ить$/u },
  { kind: 'fixed', label: 'Second conjugation, stem stress (стро́ить, гото́вить)', ending: /ить$/u },
];

// In the second conjugation only the first person singular changes the final consonant.
function firstPersonStem(stem: string) {
  return stem.replace(/[бвмпф]$/iu, '$&л')
    .replace(/ст$/iu, 'щ').replace(/т$/iu, 'ч')
    .replace(/[дз]$/iu, 'ж')
    .replace(/с$/iu, 'ш');
}

function conjugate(lemma: string, kind: Conjugation, options?: PatternOptions) {
  const infinitive = lemma.replace(/ся$/iu, '');
  const reflexive = lemma !== infinitive;
  const past = infinitive.slice(0, -2);
  const first = kind === 'first';
  const stem = first ? past : past.replace(/и\u0301?$/iu, '');
  const singularStem = first ? stem : firstPersonStem(stem);
  const singular = suffix(lemma, singularStem, !first && kind !== 'fixed');
  const personal = suffix(lemma, kind === 'mobile' ? stress(lemma, stem) : stem, kind === 'ending');
  const imperative = first ? past + 'й' : kind === 'fixed'
    ? stem + (/[аеёиоуыэюя]\u0301?$/iu.test(stem) ? 'й' : 'ь') : past;
  const tense = options?.aspect === 'perfective' ? 'Future'
    : options?.aspect === 'imperfective' ? 'Present' : 'Present / future';

  function slot(id: string, label: string, form: string) {
    const ending = !reflexive ? '' : /[аеёиоуыэюя]\u0301?$/iu.test(form) ? 'сь' : 'ся';
    return { id, label, forms: [form + ending] };
  }

  return [
    { id: 'infinitive', label: 'Infinitive', forms: [lemma] },
    slot('1sg', tense + ' (я)', singular(/[жчшщ]$/iu.test(singularStem) ? 'у' : 'ю')),
    slot('2sg', tense + ' (ты)', personal(first ? 'ешь' : 'ишь')),
    slot('3sg', tense + ' (он, она, оно)', personal(first ? 'ет' : 'ит')),
    slot('1pl', tense + ' (мы)', personal(first ? 'ем' : 'им')),
    slot('2pl', tense + ' (вы)', personal(first ? 'ете' : 'ите')),
    slot('3pl', tense + ' (они)', personal(first ? 'ют' : /[жчшщ]$/iu.test(stem) ? 'ат' : 'ят')),
    slot('past-m', 'Past masculine', past + 'л'),
    slot('past-f', 'Past feminine', past + 'ла'),
    slot('past-n', 'Past neuter', past + 'ло'),
    slot('past-pl', 'Past plural', past + 'ли'),
    slot('imperative-sg', 'Imperative singular', imperative),
    slot('imperative-pl', 'Imperative plural', imperative + 'те'),
  ];
}

export const russianVerbPatterns: RussianPattern[] = rules.map(({ kind, label, ending }) => ({
  id: 'ru-verb-' + kind,
  label,
  applies(lemma, pos) {
    if (!['VERB', 'AUX'].includes(pos.toUpperCase())) return false;
    const infinitive = lemma.trim().replace(/ся$/iu, '');
    const word = key(infinitive);
    if (!/^[а-яё]+[аеия]ть$/u.test(word) || !ending.test(word)) return false;
    if (kind === 'first') return true;
    // Short verbs like пить and жить do not follow these -ить patterns.
    if (!/[аеёиоуыэюя]/u.test(word.slice(0, -3))) return false;
    if (!infinitive.includes('\u0301')) return true;
    return kind === 'fixed' ? !/и\u0301ть$/iu.test(infinitive) : /и\u0301ть$/iu.test(infinitive);
  },
  slots: (lemma, options) => conjugate(lemma, kind, options),
}));
