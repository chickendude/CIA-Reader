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
export const ordinalEndings = Object.keys(endings);
export const ordinalHyphens = ['-', '‐', '‑'];
const ordinal = /^([+−-]?\d+)[-‐‑]([а-я]+)$/iu;

export function isRussianOrdinal(surface: string) {
  const suffix = ordinal.exec(surface)?.[2];
  return !!suffix && Object.hasOwn(endings, suffix.toLowerCase());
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
  const units = 'ноль одно двух трёх четырёх пяти шести семи восьми девяти десяти одиннадцати двенадцати тринадцати четырнадцати пятнадцати шестнадцати семнадцати восемнадцати девятнадцати'.split(' ');
  const decades = ['', '', 'двадцати', 'тридцати', 'сорока', 'пятидесяти', 'шестидесяти', 'семидесяти', 'восьмидесяти', 'девяносто'];
  const first = Math.floor(count / 100);
  const tail = count % 100;
  const prefix = count === 1 ? '' : [
    first === 1 ? 'сто' : ordinalHundreds[first]!.slice(0, -2),
    decades[Math.floor(tail / 10)],
    tail < 20 ? (tail ? units[tail] : '') : tail % 10 ? units[tail % 10] : '',
  ].join('');
  return [n - count * factor, prefix + (factor === 1000 ? 'тысячный' : 'миллионный')];
}

export function russianNumberReading(surface: string, value?: string): string | null {
  const match = ordinal.exec(surface);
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
