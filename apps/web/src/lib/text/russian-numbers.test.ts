import { expect, it } from 'vitest';
import { isSuffixedRussianNumber, russianNumberReading } from './russian-numbers';

it.each([
  ['0', 'ноль'], ['11', 'одиннадцать'], ['2018', 'две тысячи восемнадцать'],
  ['21101', 'двадцать одна тысяча сто один'], ['11000', 'одиннадцать тысяч'],
  ['10000000', 'десять миллионов'], ['-3.05', 'минус три запятая ноль пять'],
  ['1-я', 'первая'], ['2-го', 'второго'], ['3-му', 'третьему'], ['10-е', 'десятое'],
  ['23-м', 'двадцать третьем'], ['90-х', 'девяностых'], ['100-й', 'сотый'],
  ['1990-е', 'тысяча девятьсот девяностые'], ['2000-м', 'двухтысячном'],
  ['2018-й', 'две тысячи восемнадцатый'], ['2010-м', 'две тысячи десятом'],
  ['2024‑го', 'две тысячи двадцать четвёртого'], ['50000-й', 'пятидесятитысячный'],
  ['14-ти', 'четырнадцати'], ['14-й', 'четырнадцатый'], ['25‑ти', 'двадцати пяти'],
  ['80‐ТИ', 'восьмидесяти'], ['135-ти', 'ста тридцати пяти'], ['225-ти', 'двухсот двадцати пяти'],
  ['1001020-ти', 'одного миллиона одной тысячи двадцати'],
])('reads %s in Russian', (surface, expected) => {
  expect(russianNumberReading(surface)).toBe(expected);
});

it('preserves the stored numeric value and uses the surface for an ordinal ending', () => {
  expect(russianNumberReading('1,000', '1000')).toBe('тысяча');
  expect(russianNumberReading('2010-м', '2010')).toBe('две тысячи десятом');
  expect(isSuffixedRussianNumber('10-метровый')).toBe(false);
  expect(isSuffixedRussianNumber('10 м')).toBe(false);
  expect(isSuffixedRussianNumber('2010-М')).toBe(true);
  expect(isSuffixedRussianNumber('14-ти')).toBe(true);
  expect(isSuffixedRussianNumber('14-типный')).toBe(false);
});
