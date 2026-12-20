import { isDeepStrictEqual } from 'node:util';
import { relationTypes } from '$lib/dictionary/relations';
import { relatedWords, pendingReviews, saveRelations, moveRelations } from './relations';
import { genders, animacies, aspects, motions, lemmaGrammar, type LemmaGrammar } from '$lib/dictionary/grammar';
import { sql } from 'drizzle-orm';
import { createHash, randomUUID } from 'node:crypto';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { db, schema } from '../db/index.js';
import { visibleAlternatives, type StoredHeadwords } from './alternative-headwords.js';
import { dictionarySearch } from './search.js';
import { archiveKey, workshopAdapter } from './workshop-adapters';
import { replacePatternForms } from './pattern-forms.js';
import { getLanguage, type LanguageCode } from '@ciareader/shared-types';
import { dictionaryProfile } from '$lib/dictionary/profiles';
import { englishLoan } from './english-loan.js';
import {
  canMatchAfterPossessive, singularOnly, supportsNounNumber,
  type Draft, type Inventory, type Match, type Excerpt,
} from '$lib/dictionary/workshop';

export function draftInputFor(language: LanguageCode) {
  const profile = dictionaryProfile(language);
  const word = z.string().trim().min(1).max(400).transform(profile.normalize);
  const words = z.array(word).max(12000);
  const slot = z
    .object({
      id: z.string(),
      label: z.string(),
      forms: words,
      include: z.boolean(),
      applicability: z.enum(['applicable', 'unknown', 'not_applicable']),
    })
    .passthrough();
  return z.object({
    id: z.string().uuid().toLowerCase().nullable(),
    version: z.string(),
    relations: z.array(z.object({
      targetId: z.string().uuid().toLowerCase(),
      type: z.enum(relationTypes),
      note: z.string().trim().max(240).nullish().transform((s) => s || null),
    })).optional(),
    reviewed: z.array(z.object({ type: z.enum(relationTypes), spelling: word })).optional(),
    lemma: word,
    pos: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .refine((s) => !profile.strictPartsOfSpeech || Object.hasOwn(profile.partsOfSpeech, s)),
    gender: z.enum(genders).nullish(),
    animacy: z.enum(animacies).nullish(),
    aspect: z.enum(aspects).nullish(),
    motion: z.enum(motions).nullish(),
    meaning: z.string().trim().max(64000),
    paradigm: z.string().max(80),
    singularOnly: z.boolean().optional(),
    alternatives: words,
    hiddenAlternatives: words.optional(),
    afterPossessivePronoun: z.boolean().optional(),
    other: words,
    excluded: words,
    loan: z.boolean(),
    inventory: z
      .object({
        version: z.string(),
        lemma: z.string(),
        pos: z.string(),
        paradigm: z.string(),
        slots: z.array(slot).max(240),
      })
      .nullable(),
    excerpts: z
      .array(
        z.object({
          url: z.string().max(2048),
          original: z.string().max(16000),
          english: z.string().max(16000),
        }),
      )
      .max(100),
  }).refine((draft) => {
    const choices = profile.grammar[draft.pos.toUpperCase()];
    return (draft.singularOnly === undefined || supportsNounNumber(language, draft.pos))
      && (!draft.gender || choices?.gender?.includes(draft.gender))
      && (!draft.animacy || choices?.animacy?.includes(draft.animacy))
      && (!draft.aspect || choices?.aspect?.includes(draft.aspect))
      && (!draft.motion || choices?.motion?.includes(draft.motion));
  }, 'Choose properties supported by this language and part of speech');
}

type Executor = Pick<typeof db, 'execute'>;
type Source = Record<string, unknown> & {
  paradigm?: string;
  singular_only?: boolean;
  form_evidence?: Record<string, unknown[]>;
  alternative_headwords?: string[];
  hidden_alternative_headwords?: string[];
  after_possessive_pronoun?: boolean;
  excluded_forms?: string[];
  english_loan?: boolean;
  form_inventory?: Inventory;
  workshop_excerpts?: Excerpt[];
  definitions?: {
    language?: string;
    original?: string;
    translation?: string;
    source_url?: string;
  }[];
  group_id?: string;
  group_primary?: string;
  group_uses?: { id: string; pos: string }[];
};
async function readEntry(language: LanguageCode, id: string, conn: Executor = db) {
  const [row] = await conn.execute<LemmaGrammar & {
    id: string;
    lemma: string;
    pos: string;
    meaning: string;
    external: string;
    entry: Source;
    forms: string[];
    inferred_loan: boolean;
  }>(sql`
    SELECT l.id,l.headword lemma,l.pos,l.gender,l.animacy,l.aspect,l.motion,coalesce(l.gloss_default,'') meaning,coalesce(h.external_id,'parhiba:'||l.id) external,coalesce(h.entry,'{}'::jsonb) entry,
      EXISTS(SELECT 1 FROM hindi_reference_cache WHERE key=${archiveKey(language, 'loan:')}||h.lemma_id) inferred_loan,
      ARRAY(SELECT DISTINCT surface FROM lemma_forms WHERE lemma_id=l.id AND quarantined_at IS NULL ORDER BY surface) forms
    FROM lemmas l LEFT JOIN dictionary_entries h ON h.lemma_id=l.id WHERE l.id=${id} AND l.language=${language} AND (NOT ${dictionaryProfile(language).requiresStoredEntry}::boolean OR h.lemma_id IS NOT NULL)`);
  if (!row) error(404, 'Dictionary entry not found');
  const { entry, forms } = row;
  const inventory = entry.form_inventory ?? null;
  const included = new Set(inventory?.slots.filter((s) => s.include).flatMap((s) => s.forms));
  const related = await relatedWords(conn, id);
  const reviews = await pendingReviews(conn, id);
  const relations = related.map(({ type, targetId, note }) => ({ type, targetId, note }));
  const draft: Draft = {
    id,
    relations,
    version: createHash('sha256').update(JSON.stringify([row, relations, reviews])).digest('hex'),
    lemma: row.lemma,
    pos: row.pos,
    ...lemmaGrammar(row),
    meaning: row.meaning,
    paradigm: entry.paradigm ?? 'invariant',
    ...(entry.singular_only !== undefined && { singularOnly: entry.singular_only }),
    alternatives: entry.alternative_headwords ?? [],
    hiddenAlternatives: entry.hidden_alternative_headwords ?? [],
    afterPossessivePronoun: entry.after_possessive_pronoun === true,
    other: forms.filter((f) => !included.has(f)),
    excluded: entry.excluded_forms ?? [],
    loan: entry.english_loan ?? row.inferred_loan,
    inventory,
    excerpts: entry.workshop_excerpts ?? [],
  };
  return { draft, related, reviews, entry, external: row.external };
}
export async function getWorkshopWord(id: string, language: LanguageCode) {
  const { draft, related, reviews, entry, external } = await readEntry(language, id);
  const uses =
    await db.execute<Match>(sql`SELECT id,headword lemma,pos,gender,animacy,aspect,motion,coalesce(gloss_default,'') meaning
    FROM lemmas WHERE language=${language} AND headword=${draft.lemma} ORDER BY pos`);
  const group = (entry.group_uses ?? [])
    .map((use) => use.id)
    .filter((id) => uses.some((u) => u.id === id));
  // The workshop shows the primary use first.
  const primary = entry.group_primary;
  if (primary) group.sort((a, b) => Number(b === primary) - Number(a === primary));
  const evidence = (entry.definitions ?? []).map((d) => ({
    url: d.source_url ?? '',
    original: d.original ?? '',
    english: d.translation ?? (d.language === 'en' ? d.original : '') ?? '',
  }));
  const [archive] = await db.execute<{ result: Excerpt[] }>(
    sql`SELECT result FROM hindi_reference_cache WHERE key=${archiveKey(language, 'excerpts:' + draft.lemma)}`,
  );
  return {
    draft,
    related,
    reviews,
    external,
    uses: [...uses],
    group,
    evidence: [...evidence, ...(archive?.result ?? [])],
  };
}
export async function searchWorkshop(
  language: LanguageCode,
  query: string,
  limit: number,
  offset = 0,
) {
  const search = dictionarySearch(language, {
    mode: 'workshop',
    query,
    id: sql`l.id`,
    headword: sql`l.headword`,
    strippedHeadword: sql`l.headword_nukta_stripped`,
    entry: sql`h.entry`,
    gloss: sql`l.gloss_default`,
  });
  const rows = await db.execute<Match & StoredHeadwords>(sql`SELECT l.id,l.headword lemma,l.pos,l.gender,l.animacy,l.aspect,l.motion,coalesce(l.gloss_default,'') meaning,
      ${englishLoan(sql`h.entry`, sql`${archiveKey(language, 'loan:')} || h.lemma_id`)} AS "englishLoan",
      h.entry->'alternative_headwords' AS alternatives, h.entry->'hidden_alternative_headwords' AS "hiddenAlternatives"
    FROM lemmas l LEFT JOIN dictionary_entries h ON h.lemma_id=l.id WHERE l.language=${language}
      AND (NOT ${dictionaryProfile(language).requiresStoredEntry}::boolean OR h.lemma_id IS NOT NULL)
      AND ${search.matches}
    ORDER BY ${search.order ? sql`${search.order},` : sql``} l.headword,l.pos,l.id LIMIT ${limit} OFFSET ${offset}`);
  return rows.map((row) => ({
    id: row.id, lemma: row.lemma, pos: row.pos, meaning: row.meaning, englishLoan: row.englishLoan,
    ...lemmaGrammar(row),
    alternativeHeadwords: visibleAlternatives(row.lemma, row),
  }));
}
function lexicalEntry(language: LanguageCode, d: Draft, raw: Source) {
  if (
    !dictionaryProfile(language)
      .patterns(d.lemma, d.pos, '', d)
      .some((p) => p.id === d.paradigm) &&
    (language === 'ru' || d.paradigm !== raw.paradigm)
  )
    error(400, 'Choose a pattern for this part of speech and spelling');
  const forms = [
    ...new Set([
      ...d.other,
      ...(d.inventory?.slots.filter((s) => s.include).flatMap((s) => s.forms) ?? []),
    ]),
  ];
  return {
    ...raw,
    lemma: d.lemma,
    pos: d.pos,
    paradigm: d.paradigm,
    singular_only: supportsNounNumber(language, d.pos) ? singularOnly(d) : undefined,
    forms,
    alternative_headwords: d.alternatives,
    hidden_alternative_headwords: (d.hiddenAlternatives ?? raw.hidden_alternative_headwords ?? [])
      .filter((word) => word !== d.lemma && d.alternatives.includes(word)),
    excluded_forms: d.excluded,
    after_possessive_pronoun: canMatchAfterPossessive(language, d.lemma)
      ? d.afterPossessivePronoun ?? raw.after_possessive_pronoun : undefined,
    form_inventory: d.inventory,
    english_loan: d.loan,
    workshop_excerpts: d.excerpts,
    source: raw.source ?? 'Parhiba curator',
  };
}
type LexicalEntry = ReturnType<typeof lexicalEntry>;
async function previewEntry(
  language: LanguageCode,
  entry: LexicalEntry,
  options: { inventory?: boolean; validate_inventory?: boolean; grammar?: LemmaGrammar } = {},
) {
  const profile = dictionaryProfile(language);
  const adapter = workshopAdapter(language);
  const { grammar, ...previewOptions } = options;
  if (adapter.preview) return adapter.preview(entry, previewOptions);
  const pattern = { ...grammar, alternatives: entry.alternative_headwords, singularOnly: entry.singular_only };
  const forms = new Map<string, string[]>();
  function add(surface: string, rule: string) {
    const key = profile.normalize(surface.trim().replace(/\s+/gu, ' '));
    forms.set(key, [...(forms.get(key) ?? []), rule]);
  }
  add(entry.lemma, 'citation');
  for (const alias of entry.alternative_headwords) add(alias, 'alternative-headword');
  for (const surface of entry.forms) add(surface, 'explicit-form');
  for (const surface of profile.generate(entry.lemma, entry.pos, entry.paradigm, pattern))
    add(surface, entry.paradigm);
  const excluded = new Set(
    entry.excluded_forms.map((surface) => profile.spellingKey(profile.normalize(surface))),
  );
  for (const [surface, rules] of forms) {
    if (!excluded.has(profile.spellingKey(surface))) continue;
    if (rules.includes('citation') || rules.includes('alternative-headword'))
      error(400, 'Restore the form before using it as a headword');
    forms.delete(surface);
  }
  const saved = entry.form_inventory;
  if (!options.inventory && !(options.validate_inventory && saved))
    return { forms: Object.fromEntries(forms), inventory: undefined };
  const inventory = profile.inventory(entry.lemma, entry.pos, entry.paradigm, pattern);
  if (
    options.validate_inventory &&
    saved &&
    (saved.lemma !== inventory.lemma ||
      saved.pos !== inventory.pos ||
      saved.paradigm !== inventory.paradigm ||
      saved.version !== inventory.version ||
      saved.slots.some((slot) => !inventory.slots.some((s) => s.id === slot.id)))
  )
    error(400, 'Refresh the inflection slots for this entry');
  return { forms: Object.fromEntries(forms), inventory: options.inventory ? inventory : undefined };
}
export async function previewDraft(language: LanguageCode, d: Draft, inventory: boolean) {
  const raw = d.id ? (await readEntry(language, d.id)).entry : {};
  const entry = lexicalEntry(language, d, raw);
  if (inventory && workshopAdapter(language).preview) {
    const [foundation] = await db.execute<{
      evidence: Record<string, unknown[]>;
    }>(sql`SELECT result->'form_evidence' evidence
      FROM hindi_reference_cache WHERE key=${archiveKey(language, 'foundation:' + lexicalId(language, d.lemma, d.pos))}`);
    const existing = (raw.form_evidence as Record<string, unknown[]>) ?? {};
    const evidence = { ...existing };
    for (const [surface, records] of Object.entries(foundation?.evidence ?? {})) {
      evidence[surface] = [
        ...new Map(
          [...(existing[surface] ?? []), ...records].map((r) => [JSON.stringify(r), r]),
        ).values(),
      ];
    }
    return previewEntry(language, { ...entry, form_evidence: evidence }, { inventory });
  }
  return previewEntry(language, entry, { inventory, grammar: lemmaGrammar(d) });
}
export async function previewPhrase(
  language: LanguageCode,
  phrase: string,
  verb: string,
  negative: boolean,
) {
  const profile = dictionaryProfile(language);
  const words = profile.normalize(phrase).trim().split(/\s+/u);
  verb = profile.normalize(verb);
  const index = words.indexOf(verb);
  if (words.length < 2 || index < 0 || words.lastIndexOf(verb) !== index)
    error(400, 'The phrase must contain the selected verb exactly once as a whole word');
  if (words.some((word) => !profile.phraseWord.test(word)))
    error(400, 'Enter the phrase without punctuation');
  const [row] = await db.execute<{ id: string }>(
    sql`SELECT id FROM lemmas WHERE language=${language}
      AND ${language === 'ru' ? sql`russian_matches(${verb}, headword)` : sql`headword=${verb}`}
      AND upper(pos) IN ('VERB','AUX') ORDER BY
      ${language === 'ru' ? sql`(russian_spelling(headword)=russian_spelling(${verb})) DESC,` : sql``}
      upper(pos) DESC,id LIMIT 1`,
  );
  if (!row) error(400, 'Add the verb and its forms to this dictionary first');
  const { draft, entry } = await readEntry(language, row.id);
  const lexical = lexicalEntry(language, draft, entry);
  const adapter = workshopAdapter(language);
  const frames = [words];
  if (negative) {
    const variants = profile.negativeVariants ?? [];
    if (index === 0 || !variants.includes(words[index - 1]!))
      error(400, 'Select a phrase with a configured negative marker before the verb');
    for (const variant of variants.filter((v) => v !== words[index - 1])) {
      const frame = [...words];
      frame[index - 1] = variant;
      frames.push(frame);
    }
  }
  const candidates = await (adapter.phraseForms?.(lexical) ?? previewEntry(language, lexical));
  const provenance = [
    'phrase:verb-substitution',
    'phrase:verb-entry:' + lexicalId(language, verb, draft.pos),
  ];
  const forms: Record<string, string[]> = {};
  for (const frame of frames) {
    for (const surface of Object.keys(candidates.forms)) {
      if (!profile.phraseWord.test(surface)) continue;
      const result = [...frame];
      result[index] = surface;
      forms[result.join(' ')] = provenance;
    }
  }
  return { forms };
}

function lexicalFields(d: Draft) {
  const copy = { ...d };
  delete copy.relations;
  delete copy.reviewed;
  // The editor sends null for unselected properties that the stored draft omits.
  for (const key of ['gender', 'animacy', 'aspect', 'motion'] as const) {
    if (copy[key] == null) delete copy[key];
  }
  return copy;
}

export async function saveDraft(d: Draft, actor: string, language: LanguageCode) {
  return db.transaction(async (tx) => {
    const id = d.id ?? randomUUID();
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${'workshop:' + language}),hashtext(${d.lemma}))`,
    );
    // Acquire locks in the same order when both ends are being edited.
    const ids = [id, ...(d.relations ?? []).map((link) => link.targetId)];
    await tx.execute(sql`SELECT id FROM lemmas WHERE language=${language}
      AND id IN (SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))
      ORDER BY id FOR UPDATE`);
    const current = d.id ? await readEntry(language, id, tx) : null;
    if (current && current.draft.version !== d.version)
      error(409, 'This entry changed since you opened it. Reopen it before saving.');
    const saveLinks = () => saveRelations(tx, language, id, d, current?.draft.relations ?? []);
    const linksChanged = d.reviewed?.length ||
      (d.relations && !isDeepStrictEqual(d.relations, current?.draft.relations));
    if (current && linksChanged && isDeepStrictEqual(lexicalFields(current.draft), lexicalFields(d))) {
      await saveLinks();
      await tx.insert(schema.lemmaEditHistory).values({
        lemmaId: id, editorId: actor, changeType: 'lemma_update', reason: 'Related words',
        change: { before: current.draft, after: d },
      });
      return id;
    }
    if (
      !current || current.draft.lemma !== d.lemma ||
      current.draft.pos !== d.pos || current.draft.meaning !== d.meaning
    ) {
      const [duplicate] = await tx.execute(
        sql`SELECT id FROM lemmas WHERE language=${language} AND headword=${d.lemma} AND pos=${d.pos}
          AND coalesce(gloss_default,'')=${d.meaning} AND id<>${id} LIMIT 1`,
      );
      if (duplicate)
        error(409, 'An entry with this dictionary form, part of speech, and meaning already exists.');
    }
    const entry = lexicalEntry(language, d, current?.entry ?? {});
    const preview = await previewEntry(language, entry, { validate_inventory: true, grammar: lemmaGrammar(d) });
    if (current?.entry.group_id && (d.lemma !== current.draft.lemma || d.pos !== current.draft.pos))
      error(409, 'Ungroup this POS use before changing its identity.');
    if (current)
      await tx.execute(
        sql`UPDATE lemmas SET headword=${d.lemma},pos=${d.pos},
          gender=${d.gender ?? null},animacy=${d.animacy ?? null},
          aspect=${d.aspect ?? null},motion=${d.motion ?? null},curator_locked=true,updated_at=now() WHERE id=${id}`,
      );
    else
      await tx.insert(schema.lemmas).values({
        id,
        language,
        headword: d.lemma,
        pos: d.pos,
        ...lemmaGrammar(d),
        script: getLanguage(language).script,
        source: 'curator',
        curatorLocked: true,
      });
    await saveLinks();
    const formList = JSON.stringify(entry.forms);
    await tx.execute(
      sql`DELETE FROM lemma_forms WHERE lemma_id=${id} AND quarantined_at IS NULL AND NOT (${formList}::text::jsonb ? surface)`,
    );
    await tx.execute(sql`INSERT INTO lemma_forms(lemma_id,surface,created_by)
      SELECT ${id},value,'curator' FROM jsonb_array_elements_text(${formList}::text::jsonb) WHERE NOT EXISTS
      (SELECT 1 FROM lemma_forms WHERE lemma_id=${id} AND surface=value AND quarantined_at IS NULL)`);
    const saved = {
      ...entry,
      review_status: 'reviewed',
      reviewer: actor,
      reviewed_at: new Date().toISOString(),
    };
    await tx
      .insert(schema.dictionaryEntries)
      .values({ lemmaId: id, externalId: 'parhiba:' + id, entry: saved })
      .onConflictDoUpdate({ target: schema.dictionaryEntries.lemmaId, set: { entry: saved } });
    await replacePatternForms(tx, id, preview.forms);
    if (d.meaning !== (current?.draft.meaning ?? '')) {
      const canonical = sql`target_id=${id} AND target_type='lemma' AND target_language='en' AND source IN ('curator','official_dictionary') AND NOT hidden AND NOT is_private`;
      const [first] = await tx.execute<{ id: string }>(
        sql`SELECT id FROM translations WHERE ${canonical} ORDER BY display_rank NULLS LAST,created_at,id LIMIT 1`,
      );
      if (first) {
        await tx.execute(
          sql`UPDATE translations SET hidden=true WHERE ${canonical} AND id<>${first.id}`,
        );
        await tx.execute(
          sql`UPDATE translations SET body=coalesce(nullif(${d.meaning},''),body),hidden=${!d.meaning},updated_at=now() WHERE id=${first.id}`,
        );
      } else if (d.meaning)
        await tx.insert(schema.translations).values({
          targetId: id,
          targetType: 'lemma',
          source: 'curator',
          body: d.meaning,
          targetLanguage: 'en',
        });
    }
    await tx.insert(schema.lemmaEditHistory).values({
      lemmaId: id,
      editorId: actor,
      changeType: 'lemma_update',
      reason: 'Dictionary workshop',
      change: { before: current?.draft ?? {}, after: d },
    });
    return id;
  });
}
function lexicalId(language: LanguageCode, lemma: string, pos: string) {
  return (
    language +
    '_' +
    createHash('sha256')
      .update([language, lemma.normalize('NFC'), pos].join('\0'))
      .digest('hex')
      .slice(0, 24)
  );
}
export async function groupUses(
  language: LanguageCode,
  id: string,
  members: string[],
  actor: string,
) {
  if (new Set(members).size !== members.length || (members.length && !members.includes(id)))
    error(400, 'Select distinct uses including the active word');
  await db.transaction(async (tx) => {
    const base = await readEntry(language, id, tx);
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${'workshop:' + language}),hashtext(${base.draft.lemma}))`,
    );
    const rows = await tx.execute<{
      id: string;
      pos: string;
      entry: Source;
    }>(sql`SELECT l.id,l.pos,coalesce(h.entry,'{}'::jsonb) entry FROM lemmas l LEFT JOIN dictionary_entries h ON h.lemma_id=l.id
      WHERE l.language=${language} AND (NOT ${dictionaryProfile(language).requiresStoredEntry}::boolean OR h.lemma_id IS NOT NULL) AND l.headword=${base.draft.lemma} ORDER BY l.id FOR UPDATE OF l`);
    const active = rows.find((r) => r.id === id);
    if (!active || members.some((m) => !rows.some((r) => r.id === m)))
      error(409, 'These POS uses no longer share a dictionary form');
    const gid = active.entry.group_id ?? randomUUID();
    const uses = members.map((id) => ({ id, pos: rows.find((row) => row.id === id)!.pos }));
    for (const row of rows) {
      if (!members.includes(row.id) && row.entry.group_id !== gid) continue;
      if (row.entry.group_id && row.entry.group_id !== gid)
        error(409, 'Ungroup this use from its current word first');
      const entry = { ...row.entry };
      delete entry.group_uses;
      delete entry.group_primary;
      delete entry.group_id;
      if (members.includes(row.id) && uses.length > 1)
        Object.assign(entry, { group_id: gid, group_uses: uses, group_primary: uses[0]!.id });
      await tx.execute(
        sql`INSERT INTO dictionary_entries(lemma_id,external_id,entry) VALUES(${row.id},${'parhiba:' + row.id},${JSON.stringify(entry)}::text::jsonb) ON CONFLICT(lemma_id) DO UPDATE SET entry=excluded.entry`,
      );
      await tx.insert(schema.lemmaEditHistory).values({
        lemmaId: row.id,
        editorId: actor,
        changeType: 'lemma_update',
        change: { before: row.entry, after: entry },
        reason: 'Group dictionary POS uses',
      });
    }
  });
}

type WorkshopTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function mergeWorkshopWords(
  language: LanguageCode,
  tx: WorkshopTransaction,
  id: string,
  target: string,
  actor: string,
  version?: string,
  spellingOnly = false,
) {
  if (id === target) error(400, 'Choose a different destination');
  await tx.execute(
    sql`SELECT id FROM lemmas WHERE language=${language} AND id IN (${id},${target}) ORDER BY id FOR UPDATE`,
  );
  const from = await readEntry(language, id, tx),
    to = await readEntry(language, target, tx);
  if (version && from.draft.version !== version)
    error(409, 'The source entry changed. Reopen it before merging.');
  if (from.entry.group_id) error(409, 'Ungroup the source POS use before merging.');
  const fromForms = await previewEntry(language, lexicalEntry(language, from.draft, from.entry), { grammar: lemmaGrammar(from.draft) });
  const profile = dictionaryProfile(language);
  const key = (s: string) => profile.spellingKey(profile.normalize(s));
  const excluded = new Set(to.draft.excluded.map(key));
  const accepted = Object.keys(fromForms.forms).filter((s) => !excluded.has(key(s)));
  const aliases = [
    ...new Set([
      ...((to.entry.merged_entry_ids as string[]) ?? []),
      from.external,
      ...((from.entry.merged_entry_ids as string[]) ?? []),
    ]),
  ];
  const alternatives = [...new Set([...to.draft.alternatives, ...from.draft.alternatives, from.draft.lemma])]
    .filter((word) => word !== to.draft.lemma && !excluded.has(key(word)));
  // Keep the destination's display choice when both entries have the same spelling.
  const hidden = new Set([
    ...(to.draft.hiddenAlternatives ?? []),
    ...(from.draft.hiddenAlternatives ?? []).filter((word) => !to.draft.alternatives.includes(word)),
  ]);
  const entry = {
    ...to.entry,
    merged_entry_ids: aliases,
    alternative_headwords: alternatives,
    hidden_alternative_headwords: alternatives.filter((word) => hidden.has(word)),
    workshop_excerpts: [...to.draft.excerpts, ...from.draft.excerpts],
    definitions: spellingOnly
      ? to.entry.definitions
      : [...(to.entry.definitions ?? []), ...(from.entry.definitions ?? [])],
  };
  await tx.execute(sql`INSERT INTO dictionary_entries (lemma_id,external_id,entry)
    VALUES (${target},${to.external},${JSON.stringify(entry)}::text::jsonb)
    ON CONFLICT (lemma_id) DO UPDATE SET entry=excluded.entry`);
  // Keep current scheduling and mined context together when both statuses exist.
  await tx.execute(sql`INSERT INTO user_known_lemmas(user_id,lemma_id,status,updated_at,mined_sentence,mined_chapter_id,mined_token_idx)
    SELECT user_id,${target},status,updated_at,mined_sentence,mined_chapter_id,mined_token_idx FROM user_known_lemmas WHERE lemma_id=${id}
    ON CONFLICT(user_id,lemma_id) DO UPDATE SET status=excluded.status,updated_at=excluded.updated_at,
      mined_sentence=coalesce(excluded.mined_sentence,user_known_lemmas.mined_sentence),
      mined_chapter_id=coalesce(excluded.mined_chapter_id,user_known_lemmas.mined_chapter_id),
      mined_token_idx=coalesce(excluded.mined_token_idx,user_known_lemmas.mined_token_idx)
    WHERE excluded.updated_at>user_known_lemmas.updated_at`);
  await tx.execute(sql`UPDATE user_languages ul SET known_words_count_cache=(SELECT count(*) FROM user_known_lemmas k JOIN lemmas l ON l.id=k.lemma_id
    WHERE k.user_id=ul.user_id AND k.status='known' AND l.language=${language} AND l.id<>${id})
    WHERE ul.language=${language} AND EXISTS(SELECT 1 FROM user_known_lemmas k WHERE k.user_id=ul.user_id AND k.lemma_id=${id})`);
  for (const record of spellingOnly ? [to] : [to, from]) {
    if (!record.draft.meaning) continue;
    await tx.execute(sql`INSERT INTO translations(target_type,target_id,target_language,source,body)
      SELECT 'lemma',${record.draft.id}::uuid,'en','curator',${record.draft.meaning} WHERE NOT EXISTS (
        SELECT 1 FROM translations WHERE target_type='lemma' AND target_id=${record.draft.id}
          AND target_language='en' AND source IN ('curator','official_dictionary') AND NOT hidden AND NOT is_private)`);
  }
  if (spellingOnly)
    await tx.execute(
      sql`UPDATE translations SET hidden=true WHERE target_id=${id} AND target_type='lemma' AND source IN ('official_dictionary','curator')`,
    );
  await tx.execute(
    sql`UPDATE translations SET target_id=${target} WHERE target_type='lemma' AND target_id=${id}`,
  );
  await tx.execute(sql`UPDATE lemma_forms SET lemma_id=${target} WHERE lemma_id=${id}
    AND (quarantined_at IS NOT NULL OR ${JSON.stringify(accepted)}::text::jsonb ? surface)`);
  await tx.execute(sql`INSERT INTO lemma_forms(lemma_id,surface,created_by) SELECT ${target},value,'curator'
    FROM jsonb_array_elements_text(${JSON.stringify(accepted)}::text::jsonb)
    WHERE NOT EXISTS(SELECT 1 FROM lemma_forms WHERE lemma_id=${target} AND surface=value AND quarantined_at IS NULL)`);
  await tx.execute(
    sql`UPDATE form_lemma_overrides SET chosen_lemma_id=${target} WHERE chosen_lemma_id=${id}`,
  );
  await tx.execute(
    sql`UPDATE token_corrections SET chosen_lemma_id=${target} WHERE chosen_lemma_id=${id}`,
  );
  await tx.execute(sql`UPDATE phrase_tokens SET lemma_id=${target} WHERE lemma_id=${id}`);
  // The durable count queue is written in the same transaction as the merge.
  await tx.execute(sql`SET LOCAL parhiba.dictionary_merge = 'on'`);
  // A token may mention the source only as an alternative. Keep the first
  // copy of each identical reading and preserve distinct scores and features.
  await tx.execute(sql`UPDATE text_tokens t SET
    lemma_id=CASE WHEN t.lemma_id=${id} THEN ${target} ELSE t.lemma_id END,
    (lemma_candidates,is_ambiguous)=(
      SELECT coalesce(jsonb_agg(reading ORDER BY first_seen),'[]'::jsonb),
        t.is_ambiguous AND count(*)>1
      FROM (
        SELECT CASE WHEN candidate->>'lemmaId'=${id}::text
          THEN jsonb_set(candidate,'{lemmaId}',to_jsonb(${target}::text)) ELSE candidate END AS reading,
          min(n) AS first_seen
        FROM jsonb_array_elements(t.lemma_candidates) WITH ORDINALITY v(candidate,n)
        GROUP BY 1
      ) unique_readings
    )
  WHERE t.lemma_id=${id} OR (t.lemma_candidates <> '[]'::jsonb
    AND t.lemma_candidates @> jsonb_build_array(jsonb_build_object('lemmaId',${id}::text)))`);
  await tx.execute(sql`DELETE FROM hindi_occurrences a USING hindi_occurrences b WHERE a.lemma_id=${id} AND b.lemma_id=${target}
    AND a.chapter_id=b.chapter_id AND a.start_idx=b.start_idx AND a.end_idx=b.end_idx`);
  await tx.execute(sql`UPDATE hindi_occurrences SET lemma_id=${target} WHERE lemma_id=${id}`);
  // Test the original pair before replacing the source ID. Keep the AI note
  // in the history without treating the remaining reading as human-confirmed.
  for (const column of [sql`selected_lemma_ids`, sql`candidate_lemma_ids`]) {
    await tx.execute(sql`UPDATE hindi_context_choices SET
      status=CASE WHEN origin='ai' AND status IN ('uncertain','none_fit')
        AND selected_lemma_ids='[]' AND jsonb_array_length(candidate_lemma_ids)=2
        AND candidate_lemma_ids ? ${target} THEN 'unconfirmed' ELSE status END,
      ${column}=(SELECT jsonb_agg(val ORDER BY n)
        FROM (SELECT CASE WHEN v=${id} THEN ${target} ELSE v END val,min(n) n
          FROM jsonb_array_elements_text(${column}) WITH ORDINALITY a(v,n) GROUP BY 1) merged)
      WHERE ${column} ? ${id}`);
  }
  await tx.execute(sql`SET LOCAL parhiba.dictionary_merge = 'off'`);
  await tx.insert(schema.lemmaEditHistory).values({
    lemmaId: target,
    editorId: actor,
    changeType: 'lemma_merge',
    change: {
      before: from.entry,
      after: entry,
      mergedFrom: { ...from.draft, externalId: from.external },
    },
    reason: 'Dictionary workshop',
  });
  await moveRelations(tx, id, target);
  await tx.execute(sql`DELETE FROM lemmas WHERE id=${id}`);
}
