import type { LemmaGrammar } from './grammar';
import type { DictionaryPattern, PatternOptions } from './profiles';
import { key, plain, stress, suffix } from './russian-stress';
import { russianAdjectivePatterns } from './russian-adjective-patterns';
import { russianVerbPatterns } from './russian-verb-patterns';

type Declension = {
  singular: [genitive: string, dative: string, instrumental: string, prepositional: string];
  plural: [nominative: string, genitive: string, dative: string, instrumental: string, prepositional: string];
  accusative?: string;
};

type Rule = {
  id: string;
  label: string;
  example: string;
  pluralLabel?: string;
  gender: NonNullable<LemmaGrammar['gender']>;
  ending: RegExp;
  animacy?: NonNullable<LemmaGrammar['animacy']>;
  decline: (word: string) => Declension;
};

function hardMasculine(word: string, mode: 'fixed' | 'ending' | 'plural-a' | 'fleeting') {
  const fleeting = mode === 'fleeting';
  const stem = fleeting ? word.replace(/[ое]\u0301?к$/iu, 'к') : word;
  const ending = mode === 'ending' || (fleeting && /[ое]\u0301к$/iu.test(word));
  const singular = suffix(word, stem, ending);
  const plural = suffix(word, stem, ending || mode === 'plural-a');
  const pluralEnding = /[гкхжчшщ]$/iu.test(stem) ? 'и' : 'ы';
  const instrumental = !ending && /[жчшщц]$/iu.test(stem) ? 'ем' : 'ом';
  const genitive = /[жчшщ]$/iu.test(stem) ? 'ей' : /ц$/iu.test(stem) && !ending ? 'ев' : 'ов';
  return {
    singular: [singular('а'), singular('у'), singular(instrumental), singular('е')],
    plural: [plural(mode === 'plural-a' ? 'а' : pluralEnding), plural(genitive), plural('ам'), plural('ами'), plural('ах')],
  } satisfies Declension;
}

function softMasculine(word: string, ending: boolean) {
  const stem = word.slice(0, -1);
  const form = suffix(word, stem, ending);
  return {
    singular: [form('я'), form('ю'), form(ending ? 'ём' : 'ем'), form(/ий$/iu.test(key(word)) ? 'и' : 'е')],
    plural: [form('и'), form(/й$/iu.test(word) ? 'ев' : 'ей'), form('ям'), form('ями'), form('ях')],
  } satisfies Declension;
}

function feminine(word: string) {
  const stem = word.replace(/[ая]\u0301?$/iu, '');
  const soft = /я$/u.test(key(word));
  const special = /[жчшщц]$/iu.test(stem);
  const i = soft || /[гкхжчшщ]$/iu.test(stem) ? 'и' : 'ы';
  const locative = /ия$/u.test(key(word)) ? 'и' : 'е';
  const genitive = soft
    ? /[аеёиоуыэюя]\u0301?$/iu.test(stem) ? stem + 'й' : stem.replace(/пл$/iu, 'пел') + 'ь'
    : stem.replace(/([жчшщ])к$/iu, '$1ек').replace(/([бвгдзклмнпрстфх])к$/iu, '$1ок');
  const form = suffix(word, stem, /а\u0301$/iu.test(word));
  return {
    singular: [form(i), form(locative), form(soft || special ? 'ей' : 'ой'), form(locative)],
    accusative: form(soft ? 'ю' : 'у'),
    plural: [stem + i, genitive, stem + (soft ? 'ям' : 'ам'), stem + (soft ? 'ями' : 'ами'), stem + (soft ? 'ях' : 'ах')],
  } satisfies Declension;
}

function thirdDeclension(word: string) {
  const stem = word.slice(0, -1);
  const hard = /[жчшщ]$/iu.test(stem);
  const plural = suffix(word, stem, hard);
  return {
    singular: [stem + 'и', stem + 'и', word + 'ю', stem + 'и'],
    accusative: word,
    plural: [stem + 'и', plural('ей'), plural(hard ? 'ам' : 'ям'), plural(hard ? 'ами' : 'ями'), plural(hard ? 'ах' : 'ях')],
  } satisfies Declension;
}

function neuter(word: string) {
  const stem = word.replace(/[ое]\u0301?$/iu, '');
  const soft = /е$/u.test(key(word));
  const ie = /ие$/u.test(key(word));
  const stressedO = /о\u0301$/iu.test(word);
  const singular = suffix(word, stem, stressedO);
  const softSign = /ье$/u.test(key(word));
  const plural = suffix(word, stressedO ? stress(word, stem) : stem, soft && !ie && !softSign);
  const genitive = softSign ? stem + 'ев' : soft ? (ie ? stem + 'й' : plural('ей')) : plural('').replace(/кн$/iu, 'кон');
  return {
    singular: [singular(soft ? 'я' : 'а'), singular(soft ? 'ю' : 'у'), singular(soft ? 'ем' : 'ом'), singular(ie ? 'и' : 'е')],
    accusative: word,
    plural: [plural(soft ? 'я' : 'а'), genitive, plural(soft ? 'ям' : 'ам'), plural(soft ? 'ями' : 'ами'), plural(soft ? 'ях' : 'ах')],
  } satisfies Declension;
}

function neuterMya(word: string) {
  const base = word.slice(0, -1);
  const oblique = base + 'ени';
  const plural = suffix(word, base + 'ен', true);
  return {
    singular: [oblique, oblique, base + 'енем', oblique],
    accusative: word,
    plural: [plural('а'), plain(base) + 'ён', plural('ам'), plural('ами'), plural('ах')],
  } satisfies Declension;
}

function neuterYo(word: string) {
  const base = word.slice(0, -1);
  const plural = stress(word, base);
  return {
    singular: [base + 'я', base + 'ю', base + 'ём', base + 'е'],
    accusative: word,
    plural: [plural + 'я', plural.slice(0, -1) + 'ей', plural + 'ям', plural + 'ями', plural + 'ях'],
  } satisfies Declension;
}

const hard = /[бвдзлмнпрстф]$/u;
const consonant = /[бвгджзклмнпрстфхцчшщ]$/u;
const rules: Rule[] = [
  {
    id: 'm-inanimate-y', label: 'Masculine inanimate', example: 'канал',
    gender: 'masculine', animacy: 'inanimate', ending: hard, decline: word => hardMasculine(word, 'fixed'),
  },
  {
    id: 'm-animate-y', label: 'Masculine animate', example: 'студент',
    gender: 'masculine', animacy: 'animate', ending: hard, decline: word => hardMasculine(word, 'fixed'),
  },
  {
    id: 'm-fixed', label: 'Masculine', example: 'уро́к', gender: 'masculine', ending: /[гкхжчшщц]$/u,
    decline: word => hardMasculine(word, 'fixed'),
  },
  {
    id: 'm-ending', label: 'Masculine, stressed endings', example: 'язы́к', gender: 'masculine', ending: consonant,
    decline: word => hardMasculine(word, 'ending'),
  },
  {
    id: 'm-plural-a', label: 'Masculine', pluralLabel: 'Masculine, plural -а', example: 'го́род', gender: 'masculine', ending: hard,
    decline: word => hardMasculine(word, 'plural-a'),
  },
  {
    id: 'm-fleeting', label: 'Masculine, fleeting vowel', example: 'замок', gender: 'masculine', ending: /[^аеёиоуыэюя][ое]к$/u,
    decline: word => hardMasculine(word, 'fleeting'),
  },
  {
    id: 'm-j', label: 'Masculine -й', example: 'герой', gender: 'masculine', ending: /й$/u,
    decline: word => softMasculine(word, false),
  },
  {
    id: 'm-soft', label: 'Masculine -ь', example: 'слова́рь', gender: 'masculine', ending: /ь$/u,
    decline: word => softMasculine(word, true),
  },
  {
    id: 'm-soft-fixed', label: 'Masculine -ь', example: 'стиль', gender: 'masculine', ending: /ь$/u,
    decline: word => softMasculine(word, false),
  },
  { id: 'f-a', label: 'Feminine -а', example: 'машина', gender: 'feminine', ending: /[^гкхжчшщ]а$/u, decline: feminine },
  { id: 'f-i', label: 'Feminine -а', example: 'книга', gender: 'feminine', ending: /[гкхжчшщ]а$/u, decline: feminine },
  { id: 'f-ya', label: 'Feminine -я / -ия', example: 'неделя', gender: 'feminine', ending: /(?<!мл)я$/u, decline: feminine },
  {
    id: 'f-lya', label: 'Feminine -ля', example: 'земля́', gender: 'feminine', ending: /мля$/u,
    decline: word => {
      const base = plain(word).slice(0, -1);
      const stem = stress(word, base);
      return {
        singular: [base + stress(word, 'и'), base + stress(word, 'е'), base + 'ёй', base + stress(word, 'е')],
        accusative: stem + 'ю',
        plural: [stem + 'и', stress(word, base.slice(0, -1) + 'ель'), stem + 'ям', stem + 'ями', stem + 'ях'],
      };
    },
  },
  { id: 'f-soft', label: 'Feminine -ь', example: 'ночь', gender: 'feminine', ending: /ь$/u, decline: thirdDeclension },
  { id: 'n-o', label: 'Neuter -о', example: 'окно', gender: 'neuter', ending: /о$/u, decline: neuter },
  { id: 'n-e', label: 'Neuter -е / -ие / -ье', example: 'море', gender: 'neuter', ending: /е$/u, decline: neuter },
  { id: 'n-yo', label: 'Neuter -ьё', example: 'ружьё', gender: 'neuter', ending: /ьё$/u, decline: neuterYo },
  { id: 'n-mya', label: 'Neuter -мя', example: 'время', gender: 'neuter', ending: /^(?:и|вре)мя$/u, decline: neuterMya },
];

const cases = ['Nominative', 'Genitive', 'Dative', 'Accusative', 'Instrumental', 'Prepositional'];

function splitHead(lemma: string) {
  const i = lemma.lastIndexOf('-') + 1;
  return { prefix: lemma.slice(0, i), noun: lemma.slice(i) };
}

function nounSlots(rule: Rule, lemma: string, options: PatternOptions = {}) {
  const head = splitHead(lemma);
  const stems = [{ ...head, tail: '' }];
  // Only extend aliases that share the same noun. In канал на ютубе
  // the ending belongs before the prepositional phrase.
  for (const alias of options.alternatives ?? []) {
    const match = /^(\S+)( на .+)?$/iu.exec(alias);
    if (!match) continue;
    const variant = splitHead(match[1]!);
    if (key(variant.noun) === key(head.noun)) stems.push({ ...variant, tail: match[2] ?? '' });
  }
  // When animacy is unknown, show both possible accusatives. Both spellings
  // already occur in the nominative and genitive, so lookup stays unchanged.
  const animacy = rule.animacy ?? options.animacy;
  function accusatives(nominative: string, genitive: string) {
    if (!animacy && nominative !== genitive) return [nominative, genitive];
    return [animacy === 'animate' ? genitive : nominative];
  }
  const slots = cases.flatMap(name => ['singular', 'plural'].map(number => ({
    id: name.toLowerCase() + (number === 'singular' ? '-sg' : '-pl'),
    label: name + ' ' + number, forms: [] as string[],
  })));
  for (const { prefix, noun, tail } of stems) {
    const { singular: [gen, dat, ins, prep], plural: [nomP, genP, datP, insP, prepP], accusative } = rule.decline(noun);
    const forms = [
      [noun], [nomP], [gen], [genP], [dat], [datP],
      accusative ? [accusative] : accusatives(noun, gen), accusatives(nomP, genP),
      [ins], [insP], [prep], [prepP],
    ];
    forms.forEach((variants, i) => {
      for (const form of variants) slots[i]!.forms.push(prefix + form + tail);
    });
  }
  // A spelling can belong to both numbers, so filter slots before collecting spellings.
  return options.singularOnly ? slots.filter(slot => slot.id.endsWith('-sg')) : slots;
}

function nounLabels(rule: Rule) {
  const { singular, plural } = rule.decline(rule.example);
  return {
    label: (rule.pluralLabel ?? rule.label) + ' (' + rule.example + ', ' + plural[0] + ')',
    singularLabel: rule.label + ' (' + rule.example + ', ' + singular[0] + ')',
  };
}

export type RussianPattern = Omit<DictionaryPattern, 'forms' | 'slots'> & {
  slots: (lemma: string, options?: PatternOptions) => { id: string; label: string; forms: string[] }[];
};

const nounPatterns: RussianPattern[] = rules.map(rule => ({
  id: 'ru-noun-' + rule.id,
  ...nounLabels(rule),
  applies(lemma, pos, grammar) {
    const word = key(lemma.trim());
    return ['NOUN', 'PROPN'].includes(pos.toUpperCase()) &&
      (!grammar?.gender || grammar.gender === rule.gender) &&
      (!grammar?.animacy || !rule.animacy || grammar.animacy === rule.animacy) &&
      /^(?:[\p{L}\p{M}]+-)*[а-яё]{2,}$/u.test(word) && rule.ending.test(splitHead(word).noun);
  },
  slots: (lemma, options) => nounSlots(rule, lemma, options),
}));

// Each case has a masculine singular, feminine singular and family plural.
const surnameEndings = [
  ['', 'а', 'ы'],
  ['а', 'ой', 'ых'],
  ['у', 'ой', 'ым'],
  ['а', 'у', 'ых'],
  ['ым', 'ой', 'ыми'],
  ['е', 'ой', 'ых'],
] as const;

const surname: RussianPattern = {
  id: 'ru-surname-ov',
  label: 'Surname (Ивано́в, Ивано́ва, Ивано́вы)',
  singularLabel: 'Surname (Ивано́в, Ивано́ва)',
  applies(lemma, pos, grammar) {
    return pos.toUpperCase() === 'PROPN' && grammar?.animacy !== 'inanimate' &&
      (!grammar?.gender || grammar.gender === 'masculine' || grammar.gender === 'common') &&
      /^[а-яё]+(?:[оеё]в|[иы]н)$/u.test(key(lemma.trim()));
  },
  slots(lemma, options) {
    const columns = [
      { id: 'm-sg', label: 'masculine' },
      { id: 'f-sg', label: 'feminine' },
      { id: 'pl', label: 'plural' },
    ];
    if (options?.singularOnly) columns.pop();
    return cases.flatMap((name, row) => columns.map(({ id, label }, column) => ({
      id: name.toLowerCase() + '-' + id,
      label: name + ' ' + label,
      forms: [lemma + surnameEndings[row]![column]],
    })));
  },
};

export const russianPatterns: DictionaryPattern[] = [
  surname, ...nounPatterns, ...russianAdjectivePatterns, ...russianVerbPatterns,
].map(pattern => ({
  ...pattern,
  forms(lemma, options) {
    const forms = new Set(pattern.slots(lemma, options).flatMap(slot => slot.forms));
    forms.delete(lemma);
    for (const alias of options?.alternatives ?? []) forms.delete(alias);
    return [...forms];
  },
}));
