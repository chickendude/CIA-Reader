import type { DictionaryImportSource, ImportEntry } from '../types.js';

function entry(headword: string, pos: string, meaning: string, forms = ''): ImportEntry {
  const sourceId = `ru-seed:${pos}:${headword}`;
  return {
    headword,
    pos,
    script: 'Cyrl',
    sourceId,
    glossDefault: meaning,
    translations: [{ sourceId: `${sourceId}:en`, body: meaning }],
    forms: forms ? forms.split(' ').map((surface) => ({ surface })) : [],
  };
}

// Store each spelling once per entry, even when it represents several grammatical forms.
const entries = [
  entry('я', 'PRON', 'I', 'меня мне мной мною'),
  entry('ты', 'PRON', 'you', 'тебя тебе тобой тобою'),
  entry('он', 'PRON', 'he', 'его ему им него нему ним нём'),
  entry('она', 'PRON', 'she', 'её ей ею неё ней нею'),
  entry('мы', 'PRON', 'we', 'нас нам нами'),
  entry('вы', 'PRON', 'you', 'вас вам вами'),
  entry('они', 'PRON', 'they', 'их им ими них ним ними'),
  entry('и', 'CCONJ', 'and'),
  entry('не', 'PART', 'not'),
  entry('в', 'ADP', 'in, into', 'во'),
  entry('на', 'ADP', 'on, onto'),
  entry('из', 'ADP', 'from, out of', 'изо'),
  entry('с', 'ADP', 'with, from', 'со'),
  entry('дома', 'ADV', 'at home'),
  entry('домой', 'ADV', 'home, homeward'),
  entry('быть', 'VERB', 'to be', 'есть был была было были буду будешь будет будем будете будут будь будьте'),
  entry('идти', 'VERB', 'to go on foot', 'иду идёшь идёт идём идёте идут шёл шла шло шли иди идите'),
  entry('читать', 'VERB', 'to read', 'читаю читаешь читает читаем читаете читают читал читала читало читали читай читайте'),
  entry('стать', 'VERB', 'to become, to begin', 'стану станешь станет станем станете станут стал стала стало стали стань станьте'),
  entry('сталь', 'NOUN', 'steel', 'стали сталью сталей сталям сталями сталях'),
  entry('дом', 'NOUN', 'house, home', 'дома дому домом доме домов домам домами домах'),
  entry('книга', 'NOUN', 'book', 'книги книге книгу книгой книгою книг книгам книгами книгах'),
  entry('стол', 'NOUN', 'table', 'стола столу столом столе столы столов столам столами столах'),
  entry('окно', 'NOUN', 'window', 'окна окну окном окне окон окнам окнами окнах'),
  entry('человек', 'NOUN', 'person', 'человека человеку человеком человеке люди людей людям людьми людях'),
  entry('новый', 'ADJ', 'new', 'нового новому новым новом новая новой новую новою новое новые новых новыми'),
];

export const russianSeedSource: DictionaryImportSource = {
  name: 'russian-seed',
  language: 'ru',
  sourceAttribution: 'Parhiba Russian starter dictionary',
  license: 'CC0-1.0',
  entries: () => entries,
};
