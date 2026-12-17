import type { LemmaGrammar } from '../../../dictionary/grammar.js';
import type { DictionaryImportSource, ImportEntry } from '../types.js';

function entry(headword: string, pos: string, meaning: string, forms = '', grammar: LemmaGrammar = {}): ImportEntry {
  const sourceId = `ru-seed:${pos}:${headword.replace(/\u0301/gu, '')}`;
  return {
    headword,
    pos,
    ...grammar,
    script: 'Cyrl',
    sourceId,
    glossDefault: meaning,
    translations: [{ sourceId: `${sourceId}:en`, body: meaning }],
    forms: forms ? forms.split(' ').map((surface) => ({ surface })) : [],
  };
}

// Store each spelling once per entry, even when it represents several grammatical forms.
export const russianSeedEntries = [
  entry('я', 'PRON', 'I', 'меня мне мной мною'),
  entry('ты', 'PRON', 'you', 'тебя тебе тобой тобою'),
  entry('он', 'PRON', 'he', 'его ему им него нему ним нём'),
  entry('она́', 'PRON', 'she', 'её ей ею неё ней нею'),
  entry('мы', 'PRON', 'we', 'нас нам нами'),
  entry('вы', 'PRON', 'you', 'вас вам вами'),
  entry('они́', 'PRON', 'they', 'их им ими них ним ними'),
  entry('и', 'CCONJ', 'and'),
  entry('не', 'PART', 'not'),
  entry('в', 'ADP', 'in, into', 'во'),
  entry('на', 'ADP', 'on, onto'),
  entry('из', 'ADP', 'from, out of', 'изо'),
  entry('с', 'ADP', 'with, from', 'со'),
  entry('до́ма', 'ADV', 'at home'),
  entry('домо́й', 'ADV', 'home, homeward'),
  entry('быть', 'VERB', 'to be', 'есть был была было были буду будешь будет будем будете будут будь будьте', { aspect: 'imperfective' }),
  entry('идти́', 'VERB', 'to go on foot', 'иду идёшь идёт идём идёте идут шёл шла шло шли иди идите', { aspect: 'imperfective', motion: 'unidirectional' }),
  entry('чита́ть', 'VERB', 'to read', 'читаю читаешь читает читаем читаете читают читал читала читало читали читай читайте', { aspect: 'imperfective' }),
  entry('стать', 'VERB', 'to become, to begin', 'стану станешь станет станем станете станут стал стала стало стали стань станьте', { aspect: 'perfective' }),
  entry('сталь', 'NOUN', 'steel', 'стали сталью сталей сталям сталями сталях', { gender: 'feminine', animacy: 'inanimate' }),
  entry('дом', 'NOUN', 'house, home', 'дома дому домом доме домов домам домами домах', { gender: 'masculine', animacy: 'inanimate' }),
  entry('кни́га', 'NOUN', 'book', 'книги книге книгу книгой книгою книг книгам книгами книгах', { gender: 'feminine', animacy: 'inanimate' }),
  entry('стол', 'NOUN', 'table', 'стола столу столом столе столы столов столам столами столах', { gender: 'masculine', animacy: 'inanimate' }),
  entry('окно́', 'NOUN', 'window', 'окна окну окном окне окон окнам окнами окнах', { gender: 'neuter', animacy: 'inanimate' }),
  entry('челове́к', 'NOUN', 'person', 'человека человеку человеком человеке люди людей людям людьми людях', { gender: 'masculine', animacy: 'animate' }),
  entry('ёлка', 'NOUN', 'fir tree', 'ёлки ёлке ёлку ёлкой ёлкою ёлок ёлкам ёлками ёлках', { gender: 'feminine', animacy: 'inanimate' }),
  entry('сирота́', 'NOUN', 'orphan', 'сироты сироте сироту сиротой сиротою сирот сиротам сиротами сиротах', { gender: 'common', animacy: 'animate' }),
  entry('ходи́ть', 'VERB', 'to walk, to go regularly', 'хожу ходишь ходит ходим ходите ходят ходил ходила ходило ходили ходи', { aspect: 'imperfective', motion: 'multidirectional' }),
  entry('но́вый', 'ADJ', 'new', 'нового новому новым новом новая новой новую новою новое новые новых новыми'),
];

export const russianSeedSource: DictionaryImportSource = {
  name: 'russian-seed',
  language: 'ru',
  sourceAttribution: 'Parhiba Russian starter dictionary',
  license: 'CC0-1.0',
  seedOnly: true,
  entries: () => russianSeedEntries,
};
