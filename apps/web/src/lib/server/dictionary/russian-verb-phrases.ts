import { sql } from 'drizzle-orm';
import type { DB } from '../db/index.js';

type Verb = { headword: string; aspect: string | null; forms: string[] };
const plain = (word: string) => word.normalize('NFC').toLowerCase().replaceAll('́', '');

// Two infinitives in the imported phrases have no standalone entry in the source dump.
// Keep these spellings local to the phrase inventory until the dictionary supplies them.
const missingVerbs = new Map([
  [
    'свалять',
    'сваля́ю сваля́ешь сваля́ет сваля́ем сваля́ете сваля́ют сваля́л сваля́ла сваля́ло сваля́ли сваля́й сваля́йте сваля́в',
  ],
  [
    'запудрить',
    'запу́дрю запу́дришь запу́дрит запу́дрим запу́дрите запу́дрят запу́дрил запу́дрила запу́дрило запу́дрили запу́дри запу́дрив',
  ],
]);

function verbIndex(words: string[]) {
  // In дать знать only дать changes. A particle or an object can precede the verb.
  return words.findIndex((w) => /(?:ть|ти|чь)(?:ся|сь)?$/u.test(plain(w)));
}

// A passive participle cannot take the verb's original object. The import
// stores these in the same table as active forms, often without grammar tags.
// Keep ambiguous -ем and -им spellings since they can be first-person plural.
function passive(form: string) {
  return (
    /(?:нн|т|[еои]м)(?:ый|ая|ое|ые|ого|ой|ому|ую|ою|ым|ом|ых|ыми)$/u.test(form) ||
    /(?:[аяеё]н[аоы]?|[еои]м[аоы]|ом)$/u.test(form)
  );
}

function phraseForms(phrase: Pick<Verb, 'headword' | 'aspect'>, verbs: Map<string, Verb[]>) {
  const words = phrase.headword.split(' ');
  const key = plain(phrase.headword);
  // The source classifies these expressions as verbs without an infinitive.
  if (key === 'да здравствует') return ['да здра́вствуют'];
  const adjective = key === 'шитый белыми нитками';
  const index = adjective ? 0 : verbIndex(words);
  if (index < 0) return [];
  const head = words[index]!;
  const base = plain(head);
  const entries = verbs.get(base);
  // Imported phrase aspect can be wrong even when the verb is unambiguous.
  // Use aspect to distinguish homographs only after checking written stress.
  const stressed = entries?.filter(
    (v) =>
      !head.includes('́') ||
      !v.headword.includes('́') ||
      head.toLowerCase() === v.headword.toLowerCase(),
  );
  const compatible =
    stressed && stressed.length > 1 && phrase.aspect && phrase.aspect !== 'biaspectual'
      ? stressed.filter(
          (v) => !v.aspect || v.aspect === 'biaspectual' || v.aspect === phrase.aspect,
        )
      : stressed;
  const forms = compatible?.flatMap((v) => v.forms) ?? missingVerbs.get(base)?.split(' ') ?? [];

  const result = new Map<string, string>();
  const invert = words.length === 2 && index === 0 && plain(words[1]!) === 'себя';
  const reflexive = (word: string) => /(?:ся|сь)$/u.test(word);
  for (const form of [head, ...forms]) {
    // Some tables include a related reflexive infinitive or a compound future.
    if (/\s/u.test(form) || reflexive(plain(form)) !== reflexive(base)) continue;
    if (!adjective && passive(plain(form))) continue;
    const surface = words.with(index, form).join(' ');
    if (plain(surface) !== key) result.set(plain(surface), surface);
    if (invert) result.set(plain(words[1]! + ' ' + form), words[1]! + ' ' + form);
  }
  return [...result.values()];
}

// Save complete spellings once so chapter parsing, dictionary search and manual
// merges use the same index and the same exclusions. Keep curator edits intact.
export async function importRussianVerbPhrases(tx: Pick<DB, 'execute'>) {
  const phrases = await tx.execute<{ id: string; headword: string; aspect: string | null }>(sql`
    SELECT id,headword,aspect FROM lemmas
    WHERE language='ru' AND pos='VERB' AND headword LIKE '% %'
      AND source='official_dictionary' AND NOT curator_locked AND paradigm_id IS NULL
    ORDER BY id FOR UPDATE`);
  if (!phrases.length) return 0;
  const heads = new Set<string>(['шитый']);
  for (const phrase of phrases) {
    const words = phrase.headword.split(' ');
    const head = words[verbIndex(words)];
    if (head) heads.add(plain(head));
  }
  const verbs = await tx.execute<Verb>(sql`
    SELECT l.headword,l.aspect,ARRAY(
      SELECT surface FROM (
        SELECT surface FROM lemma_forms WHERE lemma_id=l.id AND quarantined_at IS NULL
        UNION SELECT surface FROM dictionary_pattern_forms WHERE lemma_id=l.id
      ) f WHERE NOT EXISTS (SELECT FROM jsonb_array_elements_text(e.entry->'excluded_forms') x(word)
        WHERE russian_spelling(x.word)=russian_spelling(f.surface))
      ORDER BY surface
    ) AS forms
    FROM lemmas l LEFT JOIN dictionary_entries e ON e.lemma_id=l.id
    WHERE l.language='ru' AND (l.pos='VERB' OR (l.pos='ADJ' AND russian_spelling(l.headword)='шитый'))
      AND russian_spelling(l.headword)=ANY(${sql.param([...heads])}::text[])
    ORDER BY l.id`);
  const byHead = Map.groupBy(verbs, (v) => plain(v.headword));
  const rows = phrases.flatMap((p) =>
    phraseForms(p, byHead).map((surface) => ({ id: p.id, surface })),
  );
  // Only refresh forms generated for these unlocked phrases. Imported forms,
  // curated spellings, quarantined rows and paradigm slots retain their IDs.
  const records = sql`jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) r(id uuid,surface text)`;
  await tx.execute(sql`DELETE FROM lemma_forms f
    WHERE f.lemma_id=ANY(${sql.param(phrases.map((p) => p.id))}::uuid[])
      AND f.created_by='generator' AND f.paradigm_slot_id IS NULL AND f.quarantined_at IS NULL
      AND NOT EXISTS (SELECT FROM ${records} WHERE r.id=f.lemma_id AND r.surface=f.surface)`);
  const [added] = await tx.execute<{ count: number }>(sql`
    WITH inserted AS (
      INSERT INTO lemma_forms(lemma_id,surface,created_by)
      SELECT r.id,r.surface,'generator'
      FROM ${records}
      LEFT JOIN dictionary_entries e ON e.lemma_id=r.id
      WHERE NOT EXISTS (SELECT FROM lemma_forms f WHERE f.lemma_id=r.id
        AND russian_spelling(f.surface)=russian_spelling(r.surface))
      AND NOT EXISTS (SELECT FROM jsonb_array_elements_text(e.entry->'excluded_forms') x(word)
        WHERE russian_spelling(x.word)=russian_spelling(r.surface))
      RETURNING 1
    ) SELECT count(*)::int AS count FROM inserted`);
  return added!.count;
}
