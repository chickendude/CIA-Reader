/**
 * Drizzle-backed `DictionaryRepo`.
 *
 * Production counterpart to `InMemoryDictionaryRepo`. The shape mirrors
 * the test fake exactly — the import runner can't tell which one it's
 * holding. Per-method notes on invariants inline.
 */
import { lemmaGrammar } from '../../dictionary/grammar.js';
import { and, eq } from 'drizzle-orm';
import type { PgDatabase } from 'drizzle-orm/pg-core';

import { dictionaryImports, lemmaForms, lemmas, translations } from '../db/schema.js';
import type { Lemma, Translation } from '../db/schema.js';

import { importRussianVerbPhrases } from './russian-verb-phrases.js';
import { importRussianRelations } from './import-relations.js';
import { writeImportBatch } from './import-batch.js';
import type { DictionaryImportSource, ImportEntry, ImportResult } from './types.js';
import { missingImportForms } from './repo.js';
import type {
  DictionaryRepo,
  FormUpsertPayload,
  ImportRunAudit,
  LemmaLookupKey,
  LemmaUpsertPayload,
  TranslationUpsertPayload,
} from './repo.js';

// `PgDatabase` is generic over dialect + driver; we only care about the
// schema-typed surface the runner needs. Narrowing via `any` here keeps
// the runner decoupled from whichever postgres-js / node-postgres driver
// the caller wired.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DrizzleDb = PgDatabase<any, any, any>;

export class DrizzleDictionaryRepo implements DictionaryRepo {
  constructor(private readonly db: DrizzleDb) {}

  async importRussianVerbPhrases() {
    return this.db.transaction((tx) => importRussianVerbPhrases(tx));
  }

  async resolveRussianRelations() {
    return this.db.transaction((tx) => importRussianRelations(tx));
  }

  async importBatch(source: DictionaryImportSource, entries: ImportEntry[], result: ImportResult) {
    await this.db.transaction((tx) => writeImportBatch(tx, source, entries, result));
  }

  async findLemmaBySource(key: LemmaLookupKey): Promise<Lemma | null> {
    const rows = await this.db
      .select()
      .from(lemmas)
      .where(
        and(
          eq(lemmas.language, key.language),
          eq(lemmas.source, key.source),
          eq(lemmas.sourceId, key.sourceId),
        ),
      )
      .limit(1);
    return (rows[0] as Lemma | undefined) ?? null;
  }

  async insertLemma(payload: LemmaUpsertPayload): Promise<Lemma> {
    const [row] = await this.db
      .insert(lemmas)
      .values({
        language: payload.language,
        headword: payload.headword,
        pos: payload.pos,
        ...lemmaGrammar(payload),
        script: payload.script,
        glossDefault: payload.glossDefault,
        frequencyRank: payload.frequencyRank,
        source: payload.source,
        sourceAttribution: payload.sourceAttribution,
        sourceId: payload.sourceId,
      })
      .returning();
    return row as Lemma;
  }

  async updateLemmaFromSource(id: string, payload: LemmaUpsertPayload): Promise<Lemma> {
    // Guard: the runner already checks curatorLocked, but if this ever
    // gets called directly we want the constraint enforced at the SQL
    // layer so a bug upstream can't quietly overwrite a curator edit.
    const [row] = await this.db
      .update(lemmas)
      .set({
        headword: payload.headword,
        pos: payload.pos,
        ...lemmaGrammar(payload),
        script: payload.script,
        glossDefault: payload.glossDefault,
        frequencyRank: payload.frequencyRank,
        sourceAttribution: payload.sourceAttribution,
        sourceId: payload.sourceId,
        updatedAt: new Date(),
      })
      .where(and(eq(lemmas.id, id), eq(lemmas.curatorLocked, false)))
      .returning();
    if (!row) {
      throw new Error(
        `Refused to update lemma ${id}: row is curator_locked or missing`,
      );
    }
    return row as Lemma;
  }

  async findTranslation(
    lemmaId: string,
    source: Translation['source'],
    sourceId: string,
  ): Promise<Translation | null> {
    const rows = await this.db
      .select()
      .from(translations)
      .where(
        and(
          eq(translations.targetType, 'lemma'),
          eq(translations.targetId, lemmaId),
          eq(translations.source, source),
          eq(translations.sourceId, sourceId),
        ),
      )
      .limit(1);
    return (rows[0] as Translation | undefined) ?? null;
  }

  async insertTranslation(payload: TranslationUpsertPayload): Promise<Translation> {
    const [row] = await this.db
      .insert(translations)
      .values({
        targetType: 'lemma',
        targetId: payload.lemmaId,
        source: payload.source,
        body: payload.body,
        targetLanguage: payload.targetLanguage,
        sourceAttribution: payload.sourceAttribution,
        sourceId: payload.sourceId,
      })
      .returning();
    return row as Translation;
  }

  async updateTranslation(
    id: string,
    payload: TranslationUpsertPayload,
  ): Promise<Translation> {
    const [row] = await this.db
      .update(translations)
      .set({
        body: payload.body,
        targetLanguage: payload.targetLanguage,
        sourceAttribution: payload.sourceAttribution,
        sourceId: payload.sourceId,
        updatedAt: new Date(),
      })
      .where(eq(translations.id, id))
      .returning();
    if (!row) throw new Error(`Translation ${id} not found for update`);
    return row as Translation;
  }

  async insertMissingForms(lemmaId: string, forms: FormUpsertPayload[]): Promise<number> {
    return this.db.transaction(async (tx) => {
      // Two imports of the same entry can run at the same time.
      await tx.select({ id: lemmas.id }).from(lemmas).where(eq(lemmas.id, lemmaId)).for('update');
      const saved = await tx.select({ surface: lemmaForms.surface, features: lemmaForms.features })
        .from(lemmaForms).where(eq(lemmaForms.lemmaId, lemmaId));
      const missing = missingImportForms(saved, forms);
      for (let start = 0; start < missing.length; start += 1000) {
        await tx.insert(lemmaForms).values(missing.slice(start, start + 1000));
      }
      return missing.length;
    });
  }

  async recordImportRun(audit: ImportRunAudit): Promise<void> {
    await this.db.insert(dictionaryImports).values({
      sourceName: audit.sourceName,
      language: audit.language,
      lemmasCreated: audit.lemmasCreated,
      lemmasUpdated: audit.lemmasUpdated,
      lemmasSkippedCuratorLocked: audit.lemmasSkippedCuratorLocked,
      translationsCreated: audit.translationsCreated,
      translationsUpdated: audit.translationsUpdated,
      notes: audit.notes,
      triggeredByUserId: audit.triggeredByUserId ?? null,
      status: audit.status ?? 'succeeded',
      errorMessage: audit.errorMessage ?? null,
    });
  }
}
