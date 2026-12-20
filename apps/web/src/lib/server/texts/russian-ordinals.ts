import { sql } from 'drizzle-orm';
import { isSuffixedRussianNumber, russianNumberEndings, numberHyphens } from '$lib/text/russian-numbers';

// Older chapters stored the digits, hyphen and ending separately. Keep the
// number token's ID and number forms while showing the full printed number.
export function russianNumberSpans(tokens: { idx: number; surface: string }[]) {
  const spans = [];
  for (let i = 1; i + 1 < tokens.length; i++) {
    if (!numberHyphens.includes(tokens[i]!.surface)) continue;
    const first = tokens[i - 1]!, last = tokens[i + 1]!;
    if (last.idx !== first.idx + 2) continue;
    const surface = first.surface + tokens[i]!.surface + last.surface;
    if (isSuffixedRussianNumber(surface)) spans.push({ first: first.idx, last: last.idx, anchor: first.idx, surface });
  }
  return spans;
}

// Both review queries define chapters for the selected books. Check adjacent
// tokens so a unit written with a space, such as 10 м, remains a dictionary word.
export function russianNumberSuffixes() {
  return sql`
    SELECT suffix.chapter_id,suffix.idx FROM chapters ch
    JOIN text_chapters chapter ON chapter.id=ch.id
    JOIN texts book ON book.id=chapter.text_id AND book.language='ru'
    JOIN text_tokens hyphen ON hyphen.chapter_id=ch.id AND hyphen.surface=ANY(${sql.param(numberHyphens)}::text[])
    JOIN text_tokens digits ON digits.chapter_id=ch.id AND digits.idx=hyphen.idx-1
    JOIN text_tokens suffix ON suffix.chapter_id=ch.id AND suffix.idx=hyphen.idx+1
    WHERE digits.surface ~ '^[+−-]?[0-9]+$' AND lower(suffix.surface)=ANY(${sql.param(russianNumberEndings)}::text[])`;
}
