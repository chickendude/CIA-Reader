import { expect, it } from 'vitest';
import { dictionaryProfile } from './profiles';
import type { LemmaGrammar } from './grammar';

const profile = dictionaryProfile('ru');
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
