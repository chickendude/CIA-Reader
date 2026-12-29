import { expect, it } from 'vitest';
import { dictionaryProfile } from './profiles';
import { preferredRussianSpelling } from './russian-stress';
import type { LemmaGrammar } from './grammar';

const profile = dictionaryProfile('ru');

it('hides unstressed duplicates without combining different stresses or е and ё', () => {
  const forms = ['понятнее', 'поня́тнее', 'за́мок', 'замо́к', 'все', 'всё'];
  const display = preferredRussianSpelling(forms);
  expect(forms.filter(f => display(f) === f)).toEqual(forms.slice(1));
  expect(display('Понятнее')).toBe('поня́тнее');
});

const cases = [
  ['m-inanimate-y', 'кана́л кана́лы кана́ла кана́лов кана́лу кана́лам кана́л кана́лы кана́лом кана́лами кана́ле кана́лах'],
  ['m-animate-y', 'студент студенты студента студентов студенту студентам студента студентов студентом студентами студенте студентах'],
  ['m-fixed', 'уро́к уро́ки уро́ка уро́ков уро́ку уро́кам уро́к уро́ки уро́ком уро́ками уро́ке уро́ках'],
  ['m-ending', 'язы́к языки́ языка́ языко́в языку́ языка́м язы́к языки́ языко́м языка́ми языке́ языка́х'],
  ['m-j', 'геро́й геро́и геро́я геро́ев геро́ю геро́ям геро́я геро́ев геро́ем геро́ями геро́е геро́ях'],
  ['m-soft', 'слова́рь словари́ словаря́ словаре́й словарю́ словаря́м слова́рь словари́ словарём словаря́ми словаре́ словаря́х'],
  ['m-soft-fixed', 'стиль стили стиля стилей стилю стилям стиль стили стилем стилями стиле стилях'],
  ['f-a', 'машина машины машины машин машине машинам машину машины машиной машинами машине машинах'],
  ['f-i', 'книга книги книги книг книге книгам книгу книги книгой книгами книге книгах'],
  ['f-ya', 'неделя недели недели недель неделе неделям неделю недели неделей неделями неделе неделях'],
  ['f-lya', 'земля́ зе́мли земли́ земе́ль земле́ зе́млям зе́млю зе́мли землёй зе́млями земле́ зе́млях'],
  ['f-soft', 'ночь ночи ночи ночей ночи ночам ночь ночи ночью ночами ночи ночах'],
  ['n-o', 'окно́ о́кна окна́ о́кон окну́ о́кнам окно́ о́кна окно́м о́кнами окне́ о́кнах'],
  ['n-e', 'мо́ре моря́ мо́ря море́й мо́рю моря́м мо́ре моря́ мо́рем моря́ми мо́ре моря́х'],
  ['m-plural-a', 'го́род города́ го́рода городо́в го́роду города́м го́род города́ го́родом города́ми го́роде города́х'],
  ['m-fleeting', 'за́мок за́мки за́мка за́мков за́мку за́мкам за́мок за́мки за́мком за́мками за́мке за́мках'],
  ['m-fleeting', 'замо́к замки́ замка́ замко́в замку́ замка́м замо́к замки́ замко́м замка́ми замке́ замка́х'],
] as const;

it.each(cases)('previews every case and indexes distinct forms for %s', (pattern, text) => {
  const forms = text.split(' ');
  const lemma = forms[0]!;
  const grammar: LemmaGrammar = {
    gender: pattern.startsWith('m-') ? 'masculine' : pattern.startsWith('f-') ? 'feminine' : 'neuter',
    animacy: pattern === 'm-j' || pattern === 'm-animate-y' ? 'animate' : 'inanimate',
  };
  const id = 'ru-noun-' + pattern;
  expect(profile.patterns(lemma, 'NOUN', '', grammar).map(p => p.id)).toContain(id);
  const slots = profile.inventory(lemma, 'NOUN', id, grammar).slots;
  expect(slots.map(s => s.forms)).toEqual(forms.map(form => [form]));
  expect(new Set([lemma, ...profile.generate(lemma, 'NOUN', id, grammar)])).toEqual(new Set(forms));
});

it('declines a surname in all six cases and indexes each spelling once', () => {
  const id = 'ru-surname-ov';
  const grammar = { gender: 'masculine', animacy: 'animate' } as const;
  const forms = [
    ['Курпа́тов', 'Курпа́това', 'Курпа́товы'],
    ['Курпа́това', 'Курпа́товой', 'Курпа́товых'],
    ['Курпа́тову', 'Курпа́товой', 'Курпа́товым'],
    ['Курпа́това', 'Курпа́тову', 'Курпа́товых'],
    ['Курпа́товым', 'Курпа́товой', 'Курпа́товыми'],
    ['Курпа́тове', 'Курпа́товой', 'Курпа́товых'],
  ];
  const slots = profile.inventory('Курпа́тов', 'PROPN', id, grammar).slots;
  expect(slots.map(s => s.forms)).toEqual(forms.flat().map(form => [form]));
  expect(profile.generate('Курпа́тов', 'PROPN', id, grammar)).toEqual([...new Set(forms.flat())].slice(1));
});

it('offers the surname pattern only for compatible proper nouns', () => {
  const offered = (lemma: string, grammar: LemmaGrammar = {}, pos = 'PROPN') =>
    profile.patterns(lemma, pos, '', grammar).some(p => p.id === 'ru-surname-ov');
  for (const name of ['Курпатов', 'Серге́ев', 'Королёв', 'Пу́шкин', 'Сини́цын'])
    expect(offered(name, { gender: 'common', animacy: 'animate' })).toBe(true);
  expect(offered('Ростов', { animacy: 'inanimate' })).toBe(false);
  expect(offered('Курпа́тов', { gender: 'neuter' })).toBe(false);
  expect(offered('Андрей Курпатов')).toBe(false);
  expect(offered('Андрей')).toBe(false);
  expect(offered('улов', {}, 'NOUN')).toBe(false);
});

it('filters incompatible patterns without assigning a declension', () => {
  const choices = (lemma: string, pos: string, grammar?: LemmaGrammar) =>
    profile.patterns(lemma, pos, '', grammar).map(p => p.id);
  expect(choices('путь', 'NOUN', { gender: 'masculine' })).not.toContain('ru-noun-f-soft');
  expect(choices('ночь', 'NOUN', { gender: 'feminine' })).toEqual(['invariant', 'ru-noun-f-soft']);
  expect(choices('книга', 'VERB')).toEqual(['invariant']);
  expect(choices('книга', 'NOUN', { gender: 'masculine' })).toEqual(['invariant']);
  expect(choices('новая книга', 'NOUN')).toEqual(['invariant']);
  expect(profile.generate('метро', 'NOUN', 'invariant')).toEqual([]);
});

it('uses animacy for plural accusatives and leaves unrelated aliases alone', () => {
  const opts = { animacy: 'animate' as const, alternatives: ['подруга'] };
  const slots = profile.inventory('мама', 'NOUN', 'ru-noun-f-a', opts).slots;
  expect(slots.find(s => s.id === 'accusative-pl')?.forms).toEqual(['мам']);
  expect(slots.find(s => s.id === 'accusative-sg')?.forms).toEqual(['маму']);
});

it('keeps both possible accusatives while animacy is unspecified', () => {
  const slots = profile.inventory('герой', 'NOUN', 'ru-noun-m-j').slots;
  expect(slots.find(s => s.id === 'accusative-sg')?.forms).toEqual(['герой', 'героя']);
  expect(slots.find(s => s.id === 'accusative-pl')?.forms).toEqual(['герои', 'героев']);
});

it('changes only the declining part of a compound or an aligned alias', () => {
  const opts = { alternatives: ['город на реке', 'поселение'], animacy: 'inanimate' as const };
  const slots = profile.inventory('ми́ни-го́род', 'NOUN', 'ru-noun-m-plural-a', opts).slots;
  expect(slots.find(s => s.id === 'genitive-pl')?.forms).toEqual(['ми́ни-городо́в', 'городов на реке']);
});

it.each([
  ['Лувр', 'm-inanimate-y', 'Лувр Лувра Лувру Лувр Лувром Лувре'],
  ['Москва́', 'f-a', 'Москва́ Москвы́ Москве́ Москву́ Москво́й Москве́'],
  ['книга', 'f-i', 'книга книги книге книгу книгой книге'],
  ['море', 'n-e', 'море моря морю море морем море'],
])('limits %s to singular slots without losing shared spellings', (lemma, pattern, expected) => {
  const options = { singularOnly: true, animacy: 'inanimate' as const };
  const id = 'ru-noun-' + pattern;
  const slots = profile.inventory(lemma, 'PROPN', id, options).slots;
  expect(slots.every(s => s.id.endsWith('-sg'))).toBe(true);
  expect(slots.flatMap(s => s.forms)).toEqual(expected.split(' '));
  expect(new Set([lemma, ...profile.generate(lemma, 'PROPN', id, options)])).toEqual(new Set(expected.split(' ')));
});

it.each([
  ['ёлка', 'f-i', 'ёлок'],
  ['ко́шка', 'f-i', 'ко́шек'],
  ['фами́лия', 'f-ya', 'фами́лий'],
  ['зда́ние', 'n-e', 'зда́ний'],
  ['пла́тье', 'n-e', 'пла́тьев'],
  ['ружьё', 'n-yo', 'ружей'],
  ['вре́мя', 'n-mya', 'времён'],
])('offers a matching pattern for %s and generates the genitive plural', (lemma, pattern, form) => {
  const id = 'ru-noun-' + pattern;
  const grammar = { gender: pattern.startsWith('f-') ? 'feminine' as const : 'neuter' as const };
  expect(profile.patterns(lemma, 'NOUN', '', grammar).map(p => p.id)).toContain(id);
  expect(profile.inventory(lemma, 'NOUN', id, grammar).slots.find(s => s.id === 'genitive-pl')?.forms).toEqual([form]);
});

it.each([
  ['first', 'чита́ть чита́ю чита́ешь чита́ет чита́ем чита́ете чита́ют чита́л чита́ла чита́ло чита́ли чита́й чита́йте'],
  ['first', 'де́лать де́лаю де́лаешь де́лает де́лаем де́лаете де́лают де́лал де́лала де́лало де́лали де́лай де́лайте'],
  ['first', 'заниматься занимаюсь занимаешься занимается занимаемся занимаетесь занимаются занимался занималась занималось занимались занимайся занимайтесь'],
  ['ending', 'говори́ть говорю́ говори́шь говори́т говори́м говори́те говоря́т говори́л говори́ла говори́ло говори́ли говори́ говори́те'],
  ['mobile', 'учи́ться учу́сь у́чишься у́чится у́чимся у́читесь у́чатся учи́лся учи́лась учи́лось учи́лись учи́сь учи́тесь'],
  ['mobile', 'люби́ть люблю́ лю́бишь лю́бит лю́бим лю́бите лю́бят люби́л люби́ла люби́ло люби́ли люби́ люби́те'],
  ['fixed', 'стро́ить стро́ю стро́ишь стро́ит стро́им стро́ите стро́ят стро́ил стро́ила стро́ило стро́или стро́й стро́йте'],
])('previews and indexes the %s conjugation of %s', (kind, text) => {
  const forms = text.split(' ');
  const lemma = forms[0]!;
  const id = 'ru-verb-' + kind;
  expect(profile.patterns(lemma, 'VERB', '').map(p => p.id)).toContain(id);
  const slots = profile.inventory(lemma, 'VERB', id, { aspect: 'imperfective' }).slots;
  expect(slots.map(s => s.forms)).toEqual(forms.map(form => [form]));
  expect(slots[1]?.label).toContain('Present');
  expect(profile.generate(lemma, 'VERB', id)).toEqual([...new Set(forms.slice(1))]);
});

it('labels perfective forms as future and keeps verb patterns specific to compatible words', () => {
  const slots = profile.inventory('прочитать', 'VERB', 'ru-verb-first', { aspect: 'perfective' }).slots;
  expect(slots[1]).toMatchObject({ label: 'Future (я)', forms: ['прочитаю'] });
  for (const lemma of ['жить', 'идти', 'буду читать', 'книга'])
    expect(profile.patterns(lemma, 'VERB', '').map(p => p.id)).toEqual(['invariant']);
  expect(profile.patterns('читать', 'NOUN', '').some(p => p.id.startsWith('ru-verb-'))).toBe(false);
});

it('declines поня́тный and its superlative with one invariable comparative slot', () => {
  const lemma = 'поня́тный';
  const id = 'ru-adj-qualitative';
  const slots = profile.inventory(lemma, 'ADJ', id).slots;
  expect(slots.slice(0, 28).map(slot => slot.forms.join('/'))).toEqual([
    'поня́тный', 'поня́тная', 'поня́тное', 'поня́тные',
    'поня́тного', 'поня́тной', 'поня́тного', 'поня́тных',
    'поня́тному', 'поня́тной', 'поня́тному', 'поня́тным',
    'поня́тный/поня́тного', 'поня́тную', 'поня́тное', 'поня́тные/поня́тных',
    'поня́тным', 'поня́тной/поня́тною', 'поня́тным', 'поня́тными',
    'поня́тном', 'поня́тной', 'поня́тном', 'поня́тных',
    'поня́тен', 'поня́тна', 'поня́тно', 'поня́тны',
  ]);
  expect(slots[28]).toMatchObject({ id: 'comparative', forms: ['поня́тнее', 'поня́тней'] });
  expect(slots.slice(29)).toHaveLength(24);
  expect(slots.slice(29, 33).flatMap(s => s.forms)).toEqual([
    'поня́тнейший', 'поня́тнейшая', 'поня́тнейшее', 'поня́тнейшие',
  ]);
  expect(new Set(slots.map(slot => slot.id)).size).toBe(slots.length);
  const forms = profile.generate(lemma, 'ADJ', id);
  expect(forms).toEqual([...new Set(slots.flatMap(slot => slot.forms))].slice(1));
  expect(forms).toContain('поня́тнейшими');
  expect(profile.generate('понятный', 'ADJ', id)).toEqual(forms.map(form => profile.spellingKey(form)));
});

it('declines во́лчий with a soft sign except in forms identical to the headword', () => {
  const id = 'ru-adj-possessive';
  const slots = profile.inventory('во́лчий', 'ADJ', id).slots;
  expect(slots.map(slot => slot.forms.join('/'))).toEqual([
    'во́лчий', 'во́лчья', 'во́лчье', 'во́лчьи',
    'во́лчьего', 'во́лчьей', 'во́лчьего', 'во́лчьих',
    'во́лчьему', 'во́лчьей', 'во́лчьему', 'во́лчьим',
    'во́лчий/во́лчьего', 'во́лчью', 'во́лчье', 'во́лчьи/во́лчьих',
    'во́лчьим', 'во́лчьей/во́лчьею', 'во́лчьим', 'во́лчьими',
    'во́лчьем', 'во́лчьей', 'во́лчьем', 'во́лчьих',
  ]);
  const generated = profile.generate('волчий', 'ADJ', id);
  expect(generated).toContain('волчья');
  expect(generated).not.toContain('волчая');
});

it.each([
  ['ли́сий', 'ли́сья ли́сье ли́сьи ли́сьего ли́сьей ли́сьим ли́сью'],
  ['соба́чий', 'соба́чья соба́чье соба́чьи соба́чьего соба́чьей соба́чьим соба́чью'],
  ['крокоди́лий', 'крокоди́лья крокоди́лье крокоди́льи крокоди́льего крокоди́льей крокоди́льим крокоди́лью'],
])('offers the possessive pattern for %s', (lemma, expected) => {
  const slots = profile.inventory(lemma, 'ADJ', 'ru-adj-possessive').slots;
  expect(slots).toHaveLength(24);
  expect([1, 2, 3, 4, 5, 11, 13].map(i => slots[i]!.forms[0])).toEqual(expected.split(' '));
});

it.each([
  ['горя́чий', 'горя́чая горя́чее горя́чие горя́чего горя́чей горя́чим горя́чую'],
  ['но́вый', 'но́вая но́вое но́вые но́вого но́вой но́вым но́вую'],
  ['си́ний', 'си́няя си́нее си́ние си́него си́ней си́ним си́нюю'],
  ['ру́сский', 'ру́сская ру́сское ру́сские ру́сского ру́сской ру́сским ру́сскую'],
  ['хоро́ший', 'хоро́шая хоро́шее хоро́шие хоро́шего хоро́шей хоро́шим хоро́шую'],
  ['большо́й', 'больша́я большо́е больши́е большо́го большо́й больши́м большу́ю'],
])('offers agreement alone for %s without assuming it has regular degrees', (lemma, expected) => {
  const slots = profile.inventory(lemma, 'ADJ', 'ru-adj-full').slots;
  expect(slots).toHaveLength(24);
  expect([1, 2, 3, 4, 5, 11, 13].map(i => slots[i]!.forms[0])).toEqual(expected.split(' '));
});

it('limits Russian adjective patterns to compatible dictionary forms', () => {
  const choices = (lemma: string, pos = 'ADJ') => profile.patterns(lemma, pos, '').map(p => p.id);
  expect(choices('поня́тный')).toEqual(['invariant', 'ru-adj-full', 'ru-adj-qualitative']);
  for (const word of ['во́лчий', 'горя́чий', 'хоро́ший'])
    expect(choices(word)).toEqual(['invariant', 'ru-adj-full', 'ru-adj-possessive']);
  expect(choices('ли́сий')).toEqual(['invariant', 'ru-adj-possessive']);
  expect(choices('ли́сий', 'NOUN')).not.toContain('ru-adj-possessive');
  expect(choices('самый горя́чий')).toEqual(['invariant']);
  expect(choices('но́вый')).toEqual(['invariant', 'ru-adj-full']);
  expect(choices('поня́тный', 'ADV')).toEqual(['invariant']);
  for (const word of ['поня́тно', 'понятнее', 'понятная', 'самый понятный'])
    expect(choices(word)).toEqual(['invariant']);
});

it('keeps a regular short masculine stem intact outside the -ен pattern', () => {
  const forms = profile.generate('краси́вый', 'ADJ', 'ru-adj-qualitative');
  expect(forms).toEqual(expect.arrayContaining(['краси́в', 'краси́ва', 'краси́во', 'краси́вы', 'краси́вее']));
});
