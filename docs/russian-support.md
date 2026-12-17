# Russian language support

## Summary

Add Russian using the same dictionary-driven parser, reader, and dictionary workshop as Hindi. Language-specific data will determine spelling rules, inflection patterns, and dictionary contents.

Russian will support English definitions, inflected word recognition, grammatical gender, dictionary stress marks, related words, ambiguous word review, and manual corrections.

## How words match

The reader looks up each observed spelling in an index of saved headwords, alternative spellings and forms. A single entry can own many forms. For example, an English dictionary would store `am`, `is` and `are` under `be`. Each spelling opens the same entry and shares its study state.

| Dictionary entry | Examples of saved forms |
|---|---|
| быть | был, была, было, были, буду, будешь |
| идти | иду, идёшь, шёл, шла |
| читать | читаю, читаешь, читали |

Apply the spelling rules in Phase 2 during lookup. Return every entry that lists the observed form and respect exclusions. If there is no match, leave the word unparsed. Never strip endings, predict a lemma or generate inflections while reading. An aspect or motion link alone cannot create a match.

Each phase will be independently usable and have a visible acceptance test.

## Dictionary sources

| Source | Purpose |
|---|---|
| [English Wiktionary via Kaikki](https://kaikki.org/dictionary/Russian/) | Primary dictionary, English definitions, inflections, stress and gender |
| [OpenRussian](https://en.openrussian.org/dictionary-data) | Supplementary dictionary for coverage gaps, translations and inflections |

Kaikki lists over 428,000 distinct Russian spellings in the October 2026 snapshot. This includes inflected forms, so the actual number of dictionary entries will be smaller. Use the maintained [raw Wiktextract downloads](https://kaikki.org/dictionary/rawdata.html) and measure coverage before incorporating supplementary data.

Preserve source attribution, licensing information, and original evidence. Curator edits take precedence over subsequent imports.

## Implementation phases

### Phase 1. Russian in the reader

- Register Russian (`ru`, `Cyrl`, Русский) across the database, shared language registries, web application and NLP service.
- Enable Russian language selection, book imports, reading, vocabulary tracking and dictionary editing.
- Extract the reusable analysis and occurrence logic from Hindi into the shared dictionary parser. Supply Russian tokenization and spelling rules through a language profile.
- Keep Hindi-specific constructions, spelling rules and romanization isolated.
- Include a small, reproducible Russian starter dictionary with explicit inflections.

**Acceptance test**

Select Russian, import a short passage and click words to see their dictionary entries. Unknown words remain visibly unparsed.

### Phase 2. Shared grammatical properties and Russian spelling

- Add an optional `gender` field to dictionary lemmas, workshop drafts, reader candidates and dictionary exports.
- Support masculine, feminine, neuter and common gender, with language-specific choices. Allow gender to remain unspecified.
- Enable gender editing and display for Russian and Hindi nouns and proper nouns. Leave existing Hindi entries unchanged until edited.
- Display gender alongside the part of speech in dictionary entries and reader popups. Use `m`, `f`, `n` and `m/f` for masculine, feminine, neuter and common gender. Omit the label when unspecified.
- Let each language profile specify which properties apply to each part of speech. Keep properties of the dictionary entry separate from the grammatical features of a particular inflected form.
- For Russian verbs, support imperfective, perfective and [biaspectual](https://en.wiktionary.org/wiki/Category:Russian_biaspectual_verbs) aspect. Allow unknown aspect and verbs with no known partner.
- Allow staff to mark a verb of motion and optionally specify unidirectional or multidirectional motion. Keep this choice independent of aspect. Show both properties beside the verb in the dictionary and reader when available.
- Add optional animate or inanimate marking to Russian nouns and proper nouns. Use it when previewing [accusative forms](https://russian.cornell.edu/grammar/html/gr04_c.htm) in Phase 5. Where animacy affects the result and is unknown, ask the curator to choose the relevant forms.
- Preserve Russian stress information separately from the normalized lookup spelling.
- Match case-insensitively and ignore stress marks during lookup. Allow plain `е` to match `ё`, prioritizing exact spellings while retaining alternative candidates. Preserve explicit `ё` distinctions.
- Preserve original book text and character offsets throughout.

**Acceptance test**

| Dictionary entry | Display |
|---|---|
| кни́га | f, inanimate |
| стол | m, inanimate |
| окно́ | n, inanimate |
| сирота́ | m/f, animate |
| किताब | f, once entered |
| घर | m, once entered |

Confirm that `книга`, `Книга` and `кни́га` resolve to the same entry, and `елка` can resolve to `ёлка`.

Mark `идти́` and `ходи́ть` as imperfective verbs of motion with different directions. Reopen each entry and verify the reader shows the saved values. Confirm Hindi still offers its own gender choices without Russian motion controls.

### Phase 3. Import the Russian base dictionary

- Extend the existing Kaikki importer with Russian-specific extraction.
- Import dictionary headwords, English meanings, parts of speech, gender, stressed spellings and inflected forms.
- Import explicit aspect, motion and animacy information where available. Retain source references to related words for resolution after all headwords have been loaded. Leave conflicting properties unset for review.
- Save the spellings from each entry's inflection tables and resolve explicit `form_of` references from standalone records. Flag unresolved references for review. Preserve genuine homographs and separate meanings where appropriate.
- Filter transliterations, malformed forms, obsolete spelling tables and extraction artifacts.
- Use batched, repeatable imports with stable source identities and indexed spelling lookups.
- Make imported entries immediately accessible through the existing dictionary workshop.
- Compare Wiktionary coverage against OpenRussian using the same representative Russian passages. Supplement missing entries and forms where the additional data is reliable, retaining source provenance.

**Acceptance test**

Browse the populated dictionary, inspect imported forms and reprocess a Russian chapter.

| Encountered word | Expected dictionary form |
|---|---|
| книгами | книга |
| столов | стол |
| окнами | окно |
| читали | читать |
| читаешь | читать |
| новыми | новый |
| был | быть |
| людей | человек |
| шёл | идти |

Record dictionary size, recognized word percentage, ambiguous words, missing definitions and remaining unparsed words. Manually inspect matches to measure correctness as well as coverage.

See the [Phase 3 import and verification report](russian-import.md) for the source comparison, results and repeatable checks.

### Phase 3A. Related words across languages

Allow staff to link any number of dictionary entries from the same language. Keep the original phase numbers for the remaining work.

- Offer **Related word** in every language. Let each language profile register additional relationship types, allowed parts of speech and the labels shown from either end. Enable **Aspect counterpart** and **Motion counterpart** for Russian verbs.
- In the workshop, let staff search by headword, distinguish entries by part of speech, meaning and grammatical properties, then attach or remove links in the draft. Allow a short usage note on each link when it applies to a particular meaning.
- Store each relationship once in a shared `lemma_relations` table with two lemma UUIDs, type, optional usage note and provenance. Allow multiple links of the same type at either end. Reject self-links, duplicates in either direction and cross-language links. Check editing rights on save.
- Show direct links from either entry in the dictionary and reader popup. Group them by relationship and label each target with its stressed headword when available, relevant properties and a short meaning. Opening a target must preserve the reader's place and provide a way back.
- Use explicit links for each valid pairing. Sharing a counterpart never creates an automatic link between two other words. Keep links separate from aliases, inflections and existing part-of-speech groups. Each word retains its own matches, counts and learning status.
- Resolve explicit source relationships after import when the target entry and relationship are unambiguous. Queue ambiguous links for staff review. Preserve manual edits and removals across reimports. Never infer an aspect pair solely from a prefix.
- On merge, move links to the surviving entry and remove duplicates and self-links. On deletion, remove incident links. Include related entry IDs, relationship types and public notes in dictionary exports. Relationship edits take effect without reprocessing books.

**Acceptance test**

| Open this entry | Expected related words |
|---|---|
| прочита́ть, perfective | Both чита́ть and прочи́тывать under imperfective counterparts |
| чита́ть, imperfective | прочита́ть as a perfective counterpart |
| идти́, unidirectional | ходи́ть as a multidirectional motion counterpart, both imperfective |
| ходи́ть, multidirectional | идти́ as a unidirectional motion counterpart |

These examples illustrate [Russian aspectual triplets](https://rjano.ruslang.ru/sites/default/files/journals/2005/2005-1.pdf#page=45) and [motion pairs](https://www.sussex.ac.uk/languages/ruslang/tolstoy/grammar.html). The usage note can distinguish the contexts in which each counterpart fits.

Remove one of the two links from `прочита́ть` and verify that only that link disappears at both ends. Confirm counts and learning status are unchanged. Add a generic related word to a Hindi entry and verify the same workflow without Russian relationship types.

### Phase 4. Hindi-style context review and word counts

- Generalize Hindi's saved chapter analyses, occurrence tracking, context selections and dictionary revisions for Russian.
- Scope dictionary revisions by language so Russian edits cannot invalidate Hindi books.
- Reuse the existing review interface for unparsed words, ambiguous occurrences, missing definitions, ignored words and stale decisions.
- Allow manual candidate confirmation from the reader and review page.
- Let staff request AI checks for ambiguous occurrences in Book review. Keep suggestions distinct from human confirmations.
- Preserve overlapping phrase matches, individual word matches and independent vocabulary states.
- Apply the existing Hindi frequency and study coverage rules to Russian, including ambiguous and confirmed readings.
- Preserve existing Hindi data, URLs and review history through compatible migrations.

**Acceptance test**

Import these sentences.

> Они стали читать.
>
> Мост сделан из стали.

The word `стали` should offer both `стать` and `сталь`. Confirm the appropriate entry in each sentence, reload the reader and verify selections, frequencies and study coverage.

See the [Phase 4 verification results](russian-import.md#phase-4-context-review-and-word-counts) for the confirmed readings and counts.

### Phase 5. Russian inflection patterns

Use patterns only in the dictionary editor. Staff can select a compatible pattern when adding or editing a word, preview the full list of spellings and correct exceptions before saving. The reader uses the saved list even for regular words.

Start with these pattern families.

| Category | Initial examples |
|---|---|
| Masculine nouns | стол, герой, словарь |
| Feminine nouns | книга, земля, ночь |
| Neuter nouns | окно, море |
| Adjectives | новый, синий |
| First-conjugation verbs | читать, делать |
| Second-conjugation verbs | говорить |
| Reflexive verbs | учиться |
| Indeclinable words | метро |

- Generate noun case and number forms, accounting for animacy and applicable spelling rules.
- Generate adjective agreement forms and regular verb conjugations, past tense and imperatives.
- Support explicit stems, irregular forms, alternative headwords and exclusions.
- Group previews into labeled grammatical slots using the existing workshop inventory.
- Keep irregular forms supplied by the dictionary or curator. Avoid automatically assigning patterns based solely on endings.
- Save generated spellings through the shared dictionary index used by the parser.

**Acceptance test**

Create a previously absent noun and verb, select patterns, inspect their generated forms and confirm that reprocessing recognizes those forms. Exclude one generated spelling and verify that it stops matching.

### Phase 6. Attach unparsed words to dictionary entries

- Show the unparsed spelling and its sentence in the workshop. Offer **Add as form** and **New entry**.
- Let staff search for an existing headword and use the part of speech and meaning to choose the correct entry. Prefill the observed spelling in the draft's **Other forms**.
- If a dictionary source explicitly lists the spelling under a headword, show that reference for review. Never propose a headword based on the spelling alone.
- Allow the same form to be attached to multiple entries. Save each link through the existing form editor and respect curator exclusions on subsequent imports.

**Acceptance test**

In a test dictionary, create `идти` without `шла` and verify that `шла` stays unparsed. Attach `шла` to `идти`, save and reprocess. Confirm that clicking `шла` opens `идти` and both share a study state. An unsaved form such as `шли` must remain unparsed until explicitly added.

## Additional markings to consider

Prioritize these after the initial release. Enable each through the language profile where relevant.

| Marking | How it helps the reader |
|---|---|
| Case and preposition required by a meaning | Show [помогать кому](https://en.wiktionary.org/wiki/помогать#Russian) with the dative and [зависеть от кого-либо](https://en.wiktionary.org/wiki/зависеть#Russian) with the genitive. Allow multiple constructions per entry. |
| Transitivity and reflexivity | Show how a verb takes an object. Allow an explicit link to a related reflexive or non-reflexive verb when their meanings correspond. |
| Number restrictions and indeclinability | Mark plural-only, singular-only and indeclinable nouns so the editor can avoid suggesting unsuitable forms. |
| Register | Mark colloquial, formal, literary or dated meanings individually. |
| Other relationship types | Reuse the link editor for synonyms, antonyms, diminutives and derived words. Support distinct labels in each direction where needed. |

## Architecture and verification

Use the existing `DictionaryPipeline`, dictionary profiles and workshop adapters as the foundation. Share Hindi's occurrence tracking and review behavior. Look up saved forms in `lemma_forms` and `dictionary_pattern_forms` using the same spelling rules for chapter processing, live reader lookup and review.

Add automated coverage for the following behaviors.

- Russian tokenization, capitalization, stress, `е` and `ё`, punctuation and original offsets.
- Dictionary imports, repeated imports, homographs and protected curator edits.
- Gender persistence and display in both languages, plus Russian aspect, motion and animacy.
- Multiple counterparts, reverse navigation, language and permission checks, merge and deletion behavior, and reimport protection for edited links.
- Editor pattern previews, saved regular and irregular forms, exclusions and unmatched spellings that resemble known forms.
- Ambiguous occurrences, saved choices, reprocessing and frequency calculations.
- Language isolation and regression tests against existing Hindi parser results.

Run the NLP tests, affected web tests, database integration tests, web type checking and linting after each phase. Verify visible changes in the browser at desktop and mobile widths.

## Assumptions

- English is the initial definition language.
- Russian uses native Cyrillic without a romanization feature.
- A root form means the dictionary lemma, such as `читать` for `читали`.
- All form matches come from the editable dictionary. No morphological analyzer is required for reading or editing.
- Hindi gender editing is included. Automatic backfilling of existing Hindi gender is deferred.
- Automatic stress annotation of book text and Russian-specific grammatical construction detection are deferred.

Complete and verify each phase separately before moving to the next so the parser and dictionary quality can be evaluated as they develop.
