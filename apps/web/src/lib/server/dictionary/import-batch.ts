import { createHash, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { DB } from '../db/index.js';
import type { DictionaryImportSource, ImportEntry, ImportResult } from './types.js';

// Hold row locks until all spellings, meanings and evidence for this batch are saved.
// The source lock also covers new identities that have no row to lock yet.
export async function writeImportBatch(
  tx: Pick<DB, 'execute'>,
  source: DictionaryImportSource,
  entries: ImportEntry[],
  result: ImportResult,
) {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext(${source.language}), hashtext(${source.name}))`,
  );
  const keys = entries.map((e) => e.sourceId);
  const saved = await tx.execute<{
    id: string;
    source_id: string;
    curator_locked: boolean;
    digest: string;
  }>(sql`
    SELECT l.id,l.source_id,l.curator_locked,e.entry->>'import_digest' AS digest
    FROM lemmas l LEFT JOIN dictionary_entries e ON e.lemma_id=l.id
    WHERE l.language=${source.language} AND l.source='official_dictionary'
      AND l.source_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(keys)}::jsonb))
    FOR UPDATE OF l`);
  const existing = new Map(saved.map((row) => [row.source_id, row]));
  const rows = [];
  for (const entry of entries) {
    const old = existing.get(entry.sourceId);
    if (old?.curator_locked) {
      result.lemmasSkippedCuratorLocked++;
      continue;
    }
    const attribution = entry.sourceAttribution ?? source.sourceAttribution;
    const digest = createHash('sha256')
      .update(JSON.stringify([attribution, source.license, entry]))
      .digest('hex');
    if (old?.digest === digest) continue;
    if (old) result.lemmasUpdated++;
    else result.lemmasCreated++;
    rows.push({
      ...entry,
      id: old?.id ?? randomUUID(),
      fresh: !old,
      attribution,
      evidence: { ...entry.evidence, source: attribution, import_digest: digest },
    });
  }
  if (!rows.length) return;

  const records = sql`jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r(
    id uuid, fresh boolean, "sourceId" text, headword text, pos text, script text,
    gender text, animacy text, aspect text, motion text, "frequencyRank" integer,
    "glossDefault" text, attribution text, forms jsonb, translations jsonb, evidence jsonb)`;
  if (rows.some((r) => r.fresh)) {
    await tx.execute(sql`INSERT INTO lemmas
      (id,language,source,source_id,headword,pos,script,gender,animacy,aspect,motion,frequency_rank,gloss_default,source_attribution)
      SELECT id,${source.language},'official_dictionary',"sourceId",headword,pos,script,gender,animacy,
        aspect,motion,"frequencyRank","glossDefault",attribution FROM ${records} WHERE fresh`);
  }
  const updates = rows.filter((r) => !r.fresh);
  if (updates.length) {
    await tx.execute(sql`UPDATE lemmas l SET headword=r.headword,pos=r.pos,gender=r.gender,animacy=r.animacy,
      aspect=r.aspect,motion=r.motion,frequency_rank=coalesce(r."frequencyRank",l.frequency_rank),
      gloss_default=r."glossDefault",source_attribution=r.attribution,updated_at=now()
      FROM ${records} WHERE l.id=r.id AND NOT l.curator_locked`);
  }
  // Keep translation IDs, hidden decisions, and any votes across revisions.
  const translations = sql`SELECT r.id, t->>'sourceId' AS key, t->>'body' AS body,
    coalesce(t->>'targetLanguage','en') AS lang, coalesce(t->>'sourceAttribution',r.attribution) AS attribution,
    ordinal AS rank FROM ${records} CROSS JOIN LATERAL jsonb_array_elements(r.translations) WITH ORDINALITY a(t,ordinal)`;
  const identity = sql`t.target_type='lemma' AND t.target_id=s.id AND t.source='official_dictionary' AND t.source_id=s.key`;
  if (updates.length) {
    const changed = await tx.execute(sql`UPDATE translations t SET body=s.body, display_rank=s.rank,
      source_attribution=s.attribution, target_language=s.lang, updated_at=now()
      FROM (${translations}) s WHERE ${identity} RETURNING t.id`);
    result.translationsUpdated += changed.length;
  }
  const added = await tx.execute(sql`INSERT INTO translations
    (target_type,target_id,source,source_id,body,target_language,source_attribution,display_rank)
    SELECT 'lemma',s.id,'official_dictionary',s.key,s.body,s.lang,s.attribution,s.rank
    FROM (${translations}) s ${updates.length ? sql`WHERE NOT EXISTS(SELECT FROM translations t WHERE ${identity})` : sql``}
    RETURNING target_id`);
  result.translationsCreated += added.length;

  // A starter spelling may already have a study history. Add stress in place
  // when the imported table supplies a single accented version.
  if (updates.some((r) => 'starter' in r.evidence)) {
    await tx.execute(sql`WITH spellings AS (
      SELECT r.id, replace(f->>'surface',chr(769),'') AS plain, min(f->>'surface') AS accented
      FROM ${records} CROSS JOIN LATERAL jsonb_array_elements(r.forms) f
      WHERE NOT fresh AND evidence ? 'starter' AND strpos(f->>'surface',chr(769)) > 0
      GROUP BY 1,2 HAVING count(*)=1)
      UPDATE lemma_forms f SET surface=s.accented FROM spellings s
      WHERE f.lemma_id=s.id AND f.surface=s.plain AND f.created_by='import'
        AND f.quarantined_at IS NULL AND NOT EXISTS (
          SELECT FROM lemma_forms prior WHERE prior.lemma_id=s.id AND prior.surface=s.accented
        )`);
  }
  const forms = await tx.execute(sql`WITH inserted AS (
    INSERT INTO lemma_forms(lemma_id,surface,features,romanization)
    SELECT r.id,f->>'surface',coalesce(f->'features','{}'::jsonb),f->>'romanization'
    FROM ${records} CROSS JOIN LATERAL jsonb_array_elements(r.forms) f
    ${
      updates.length
        ? sql`WHERE r.fresh OR (
      NOT EXISTS(SELECT FROM lemma_forms old WHERE old.lemma_id=r.id AND old.surface=f->>'surface')
      AND NOT EXISTS(SELECT FROM dictionary_entries e, jsonb_array_elements_text(e.entry->'excluded_forms') x(surface)
        WHERE e.lemma_id=r.id AND x.surface=f->>'surface'))`
        : sql``
    }
    RETURNING 1)
    SELECT count(*) AS n FROM inserted`);
  result.formsCreated += Number(forms[0]?.n);
  await tx.execute(sql`INSERT INTO dictionary_entries(lemma_id,external_id,entry)
    SELECT id,"sourceId",evidence FROM ${records}
    ON CONFLICT(lemma_id) DO UPDATE SET entry=dictionary_entries.entry || excluded.entry`);
}
