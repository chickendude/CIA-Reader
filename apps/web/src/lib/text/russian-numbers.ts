// The suffixes match the Russian tokenizer. A short ending can represent
// several cases. Use the prepositional reading for dates such as в 2010-м.
const endings: Record<string, [string, string]> = {
  й: ['', 'ий'], я: ['ая', 'ья'], е: ['ое', 'ье'], ю: ['ую', 'ью'],
  м: ['ом', 'ьем'], х: ['ых', 'ьих'], го: ['ого', 'ьего'], му: ['ому', 'ьему'],
  ми: ['ыми', 'ьими'], ый: ['', 'ий'], ой: ['', 'ий'], ий: ['', 'ий'],
  ая: ['ая', 'ья'], ое: ['ое', 'ье'], ую: ['ую', 'ью'], ые: ['ые', 'ьи'],
  ого: ['ого', 'ьего'], ому: ['ому', 'ьему'], ом: ['ом', 'ьем'],
  ым: ['ым', 'ьим'], ых: ['ых', 'ьих'], ыми: ['ыми', 'ьими'],
};
export const russianNumberEndings = [...Object.keys(endings), 'ти'];
export const numberHyphens = ['-', '‐', '‑'];
const suffixedNumber = /^([+−-]?\d+)[-‐‑]([а-я]+)$/iu;

export function isSuffixedRussianNumber(surface: string) {
  const suffix = suffixedNumber.exec(surface)?.[2];
  return !!suffix && russianNumberEndings.includes(suffix.toLowerCase());
}

const small = 'ноль один два три четыре пять шесть семь восемь девять десять одиннадцать двенадцать тринадцать четырнадцать пятнадцать шестнадцать семнадцать восемнадцать девятнадцать'.split(' ');
const tens = ['', '', 'двадцать', 'тридцать', 'сорок', 'пятьдесят', 'шестьдесят', 'семьдесят', 'восемьдесят', 'девяносто'];
const hundreds = ['', 'сто', 'двести', 'триста', 'четыреста', 'пятьсот', 'шестьсот', 'семьсот', 'восемьсот', 'девятьсот'];
const ordinals = 'нулевой первый второй третий четвёртый пятый шестой седьмой восьмой девятый десятый одиннадцатый двенадцатый тринадцатый четырнадцатый пятнадцатый шестнадцатый семнадцатый восемнадцатый девятнадцатый'.split(' ');
const ordinalTens = [
  '', '', 'двадцатый', 'тридцатый', 'сороковой', 'пятидесятый', 'шестидесятый',
  'семидесятый', 'восьмидесятый', 'девяностый',
];
const ordinalHundreds = [
  '', 'сотый', 'двухсотый', 'трёхсотый', 'четырёхсотый', 'пятисотый',
  'шестисотый', 'семисотый', 'восьмисотый', 'девятисотый',
];

function underThousand(n: number, feminine = false): string {
  const rest = n % 100;
  const unit = rest < 20 ? rest : rest % 10;
  let last = unit ? small[unit] : '';
  if (feminine && unit === 1) last = 'одна';
  if (feminine && unit === 2) last = 'две';
  return [
    hundreds[Math.floor(n / 100)],
    tens[Math.floor(rest / 10)],
    last,
  ].filter(Boolean).join(' ');
}

function scale(n: number, one: string, few: string, many: string) {
  if (n % 100 >= 11 && n % 100 <= 14) return many;
  return n % 10 === 1 ? one : n % 10 >= 2 && n % 10 <= 4 ? few : many;
}

function cardinal(n: number) {
  if (!n) return 'ноль';
  const millions = Math.floor(n / 1_000_000);
  const thousands = Math.floor(n / 1000) % 1000;
  return [
    millions ? underThousand(millions) + ' ' + scale(millions, 'миллион', 'миллиона', 'миллионов') : '',
    thousands === 1 ? 'тысяча' : thousands
      ? underThousand(thousands, true) + ' ' + scale(thousands, 'тысяча', 'тысячи', 'тысяч') : '',
    underThousand(n % 1000),
  ].filter(Boolean).join(' ');
}

// In transcripts such as "с 14-ти лет", -ти marks a cardinal. All parts
// of a compound cardinal change case, as in "с двадцати пяти лет".
const genitiveUnits = 'нуля одного двух трёх четырёх пяти шести семи восьми девяти десяти одиннадцати двенадцати тринадцати четырнадцати пятнадцати шестнадцати семнадцати восемнадцати девятнадцати'.split(' ');
const genitiveTens = ['', '', 'двадцати', 'тридцати', 'сорока', 'пятидесяти', 'шестидесяти', 'семидесяти', 'восьмидесяти', 'девяноста'];
const genitiveHundreds = ['', 'ста', 'двухсот', 'трёхсот', 'четырёхсот', 'пятисот', 'шестисот', 'семисот', 'восьмисот', 'девятисот'];

function genitiveCardinal(n: number) {
  if (!n) return 'нуля';
  const parts: string[] = [];
  for (const factor of [1_000_000, 1000, 1]) {
    const group = Math.floor(n / factor) % 1000;
    if (!group) continue;
    const rest = group % 100;
    const unit = rest < 20 ? rest : rest % 10;
    if (group >= 100) parts.push(genitiveHundreds[Math.floor(group / 100)]!);
    if (rest >= 20) parts.push(genitiveTens[Math.floor(rest / 10)]!);
    if (unit) parts.push(factor === 1000 && unit === 1 ? 'одной' : genitiveUnits[unit]!);
    if (factor === 1000) parts.push(unit === 1 ? 'тысячи' : 'тысяч');
    if (factor === 1_000_000) parts.push(unit === 1 ? 'миллиона' : 'миллионов');
  }
  return parts.join(' ');
}

// Only the last nonzero part of a compound ordinal changes case.
function ordinalParts(n: number): [number, string] {
  if (!n) return [0, 'нулевой'];
  const rest = n % 100;
  if (rest) {
    const last = rest < 20 ? rest : rest % 10 || rest;
    return [n - last, last < 20 ? ordinals[last]! : ordinalTens[last / 10]!];
  }
  if (n % 1000) return [n - n % 1000, ordinalHundreds[(n % 1000) / 100]!];
  const factor = n % 1_000_000 ? 1000 : 1_000_000;
  const count = (n / factor) % 1000;
  // Exact multiples form one word, for example двухтысячный.
  const first = Math.floor(count / 100);
  const tail = count % 100;
  const unit = tail < 20 ? tail : tail % 10;
  const prefix = count === 1 ? '' : [
    first === 1 ? 'сто' : genitiveHundreds[first],
    tail >= 90 ? 'девяносто' : genitiveTens[Math.floor(tail / 10)],
    unit === 1 ? 'одно' : unit ? genitiveUnits[unit] : '',
  ].join('');
  return [n - count * factor, prefix + (factor === 1000 ? 'тысячный' : 'миллионный')];
}

export function russianNumberReading(surface: string, value?: string): string | null {
  const match = suffixedNumber.exec(surface);
  const digits = match?.[1] ?? value ?? surface;
  if (!/^[+−-]?\d+(?:[.,]\d+)?$/.test(digits)) return null;
  const sign = /^[-−]/.test(digits) ? 'минус ' : digits.startsWith('+') ? 'плюс ' : '';
  const [integer, fraction] = digits.replace(/^[+−-]/, '').split(/[.,]/);
  const n = Number(integer);
  if (n > 10_000_000) return null;
  if (!match) {
    const decimal = fraction ? ' запятая ' + [...fraction].map(d => small[Number(d)]).join(' ') : '';
    return sign + cardinal(n) + decimal;
  }
  const suffix = match[2]!.toLowerCase();
  if (suffix === 'ти') return sign + genitiveCardinal(n);
  const ending = endings[suffix];
  const parts = ordinalParts(n);
  if (!ending) return null;
  const [prefix, word] = parts;
  const third = word === 'третий';
  // A decade such as 1990-е is plural. Smaller dates such as 10-е are neuter.
  const decade = suffix === 'е' && n >= 40 && n % 10 === 0;
  const replacement = decade ? 'ые' : ending[third ? 1 : 0];
  const inflected = replacement ? word.slice(0, -2) + replacement : word;
  return sign + (prefix ? cardinal(prefix) + ' ' : '') + inflected;
}
