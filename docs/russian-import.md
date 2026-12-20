# Russian base dictionary

## Phase 3 results, 16 December 2026

The local dictionary contains **78,274 Russian entries**, **106,503 English translations** and **1,094,390 active form rows**. A spelling can belong to several entries. Every entry has a definition. The import preserved all 29 starter IDs and skipped the curator-locked entry for `кни́га`. Repeating the import created or updated zero entries, translations or forms.

| Saved property                | Entries |
| ----------------------------- | ------: |
| Headword with an acute accent |  71,686 |
| Gender                        |  40,003 |
| Animacy                       |  40,289 |
| Aspect                        |  16,880 |
| Motion                        |      28 |

### Source comparison

The [six sample passages](../apps/web/scripts/russian-passages.txt) contain 175 word occurrences. They cover everyday conversation, travel, public services and narrative prose, including the nine acceptance words. The offline comparison counts a hit when a headword or form matches the individual spelling. It ignores stress and case, accepts `е` for `ё`, and respects an explicit `ё`. Ambiguity means multiple candidate entries for one occurrence.

| Source                         | Entries |     Forms |       Recognized | Ambiguous | Unparsed |
| ------------------------------ | ------: | --------: | ---------------: | --------: | -------- |
| Wiktionary                     |  59,712 |   894,188 |   175/175 (100%) |        56 | None     |
| OpenRussian                    |  90,318 |   997,733 | 174/175 (99.43%) |        26 | со       |
| Combined before local edits    |  78,274 | 1,094,378 |   175/175 (100%) |        60 | None     |
| Saved dictionary in the reader |  78,274 | 1,094,390 |   175/175 (100%) |        63 | None     |

The OpenRussian baseline counts valid spellings before applying the supplement rules. The supplement added 18,562 entries and 11,741 form variants to existing entries. It broadened the dictionary without improving recognition on this small sample. The reader also considers saved starter forms and multiword entries such as `электро́нная по́чта`.

### Manual review

All nine acceptance words returned the expected entry first. The reader kept alternative candidates for `столов`, `новыми` and `людей`.

| Word    | First result | Word    | First result | Word  | First result |
| ------- | ------------ | ------- | ------------ | ----- | ------------ |
| книгами | кни́га        | читали  | чита́ть       | был   | быть         |
| столов  | стол         | читаешь | чита́ть       | людей | челове́к      |
| окнами  | окно́         | новыми  | но́вый        | шёл   | идти́         |

On a manual check of the first headword for each occurrence, 170/175 (97.14%) fit the sentence. This measures headword choice only. The five exceptions below all included the expected entry among the alternatives. Results can vary for tied candidates on a fresh database.

| Passage fragment     | First result | Expected |
| -------------------- | ------------ | -------- |
| В комнате было       | бы́ло         | быть     |
| Мост сделан из стали | стать        | сталь    |
| У дома               | до́ма         | дом      |
| мы поехали           | пое́хали      | пое́хать  |
| на другом берегу     | друго́е       | друго́й   |

Reprocessing the local Russian test chapter improved recognition from 9/10 to 10/10. The reader recognized `Космонавт` as `космона́вт`. Four words had alternatives (`Она`, `домой`, `Я`, `стали`). All ten first choices fit the chapter. The dictionary and workshop were checked at 360 and 1120 pixels, including opening the forms for `космона́вт` and finding `окно́` by `окнами`.

## Phase 3A related words, 17 December 2026

After migration `0087_lemma_relations`, the Russian import resolves direct references once all entries are available. For an existing Phase 3 database, run `pnpm --filter @ciareader/web dictionary:import --relations-only` from the repository root with `DATABASE_URL` set. This reads saved dictionary evidence and writes only the link and review tables. It does not reprocess books.

The local Phase 3 snapshot produced 11,552 links. These include 4,553 direct derivations, 6,997 aspect pairs and two motion pairs. Another 2,171 references need review. Staff can open **Review related words** in the Russian workshop, select an entry, choose a reference and attach the intended match or dismiss the suggestion before saving.

The importer links Kaikki headword forms tagged `diminutive`, `augmentative`, `relational`, `noun-from-verb` or `derived`. For example, `у́тро` links to `у́тренний` and `у́тречко`. Kaikki headword forms and OpenRussian partner fields identify aspect counterparts. General related lists can include distant cognates and loose associations. The importer uses these lists only to confirm a unique match between verbs with opposite motion directions and the same explicit aspect.

Rerunning the import clears obsolete automatic related links and pending suggestions for Russian. It preserves manual links, notes, removals and review decisions. References to missing entries are skipped.

Verification covered both directions of `прочита́ть` with `чита́ть` and `прочи́тывать`, and `идти́` with `ходи́ть`. The dictionary and reader were checked at 360 and 1200 pixels. The Hindi workshop also saved a general relationship between `घर` and `मकान` in the test database.

## Phase 4. Context review and word counts

Migration `0089_dictionary_context` keeps the existing Hindi analyses and review history. The reader now checks the dictionary revision for the book's language. Older Russian books retain their token counts until reprocessing. Open **Book review** in the Russian workshop and select **Reprocess book** to update an older book.

In the reader, select **Choose definition** to confirm a reading for one occurrence. Staff can also open **Book review**, filter by **Uncertain**, and confirm an entry beside its sentence. The workshop's **Review** tab lists unresolved forms, missing definitions and ignored spellings. After reprocessing, a changed candidate list sends an earlier choice to **Needs review**.

Russian and Hindi Book review use the same AI settings. With `OPENAI_API_KEY` configured, staff can select **AI check next** for up to five eligible occurrences on the current page or **AI check all** for all eligible occurrences matching the filters. Each check sends the marked passage and candidate entries to the configured provider. Russian entries include available grammatical details such as gender and aspect. Open **AI suggested** to review the proposed readings and reasons. **Confirm entry** saves a human decision. AI checks skip human confirmations.

The browser check imported `Они стали читать. Мост сделан из стали.` with the starter dictionary. The reader confirmed `стать` in the first sentence and Book review confirmed `сталь` in the second. Each unresolved ambiguity contributed half a word to each possible study entry. Reader counts included only resolved readings.

| Saved choices | Reader count for стать | Reader count for сталь | Study count for стать | Study count for сталь |
| --- | ---: | ---: | ---: | ---: |
| Neither | 0 | 0 | 1 | 1 |
| First sentence | 1 | 0 | 1.5 | 0.5 |
| Both sentences | 1 | 1 | 1 | 1 |
| After reprocessing and reload | 1 | 1 | 1 | 1 |

Verification covered keyboard selection, desktop and mobile widths, reprocessing an older book, and opening the original Hindi review URL. The database tests also cover ignored occurrences, overlapping phrases, independent learning states and language-specific dictionary revisions.

A browser test with a simulated provider checked five Russian occurrences by keyboard and the remaining 19 at mobile width. It also verified that a human could confirm a suggestion. This test covered the review workflow without evaluating model accuracy.

## Multiword verbs

The Kaikki import saves inflected phrases after loading the base verbs. For an existing database, set `DATABASE_URL` and run `pnpm --filter @ciareader/web dictionary:import --russian-phrases`. Reprocess existing books to refresh their saved matches. Running the command again with unchanged inputs preserves the dictionary revision.

The importer substitutes saved forms of the first infinitive, keeping the other words fixed. For example, `дать знать` matches `дали знать` and `не спускать глаз` matches `не спускал глаз`. Two-word expressions ending in `себя` also accept reversed order. The matcher requires adjacent words, so `себя так ведёте` retains three independent readings. The importer skips locked entries and respects excluded spellings. Use the dictionary workshop for exceptions.

To fix one occurrence in an editable book, click the first word, Shift-click the last word and choose **Fix**. Confirm the matching entry with **Merge as**. **Merge with next word** also checks both the phrase and the spelling without spaces. Use **Undo merge** for a manual merge or **Split** for an automatically recognized phrase.

## Sources and review

The primary source was the 1 October 2026 [English Wiktextract dump from Kaikki](https://kaikki.org/dictionary/rawdata.html), filtered to 443,260 Russian records. Credit goes to [English Wiktionary contributors under CC BY-SA 4.0](https://en.wiktionary.org/wiki/Wiktionary:Copyrights). The [OpenRussian dictionary export](https://en.openrussian.org/dictionary-data) was downloaded on 16 December 2026 under CC BY-SA.

The importer indexes headwords before resolving standalone `form_of` records. It checks part of speech and uses explicit stress to distinguish homographs. It keeps separate lexical entries and English senses. OpenRussian supplements require a frequency rank, English meaning and supported part of speech. Adding forms to an existing entry requires a unique matching stressed headword and compatible grammar. A conflicting part of speech alone cannot create a second entry for an existing title.

The source cache keeps the original Russian records and OpenRussian tables. Entry evidence includes source links, record locations or IDs, and related word references for later review. Phase 3 retained these references for the Phase 3A resolver. The importer leaves conflicting properties blank and writes review events beside the input in `raw.jsonl.review.jsonl`.

| Review event                 |  Count |
| ---------------------------- | -----: |
| Unresolved form_of           | 25,577 |
| Ambiguous form_of            | 22,061 |
| Invalid reference            |  1,033 |
| Conflicting properties       |  1,116 |
| Disagreement between sources |    422 |

These counts include repeated spellings and forms already supplied by inflection tables. For example, the sources disagree on the aspect of `быть`, so the imported entry has no aspect value.

## Repeat the checks

Set `DATABASE_URL` to a migrated database. Run from the repository root. The Kaikki download requires several GB of temporary space. The OpenRussian download is optional for import and required for comparison.

```sh
cd apps/web
bash scripts/fetch-dictionary-sources.sh kaikki-russian
bash scripts/fetch-dictionary-sources.sh openrussian
pnpm exec tsx scripts/russian-coverage.ts
pnpm dictionary:import kaikki-russian
cd ../../services/nlp
PYTHONPATH="$PWD:../../packages/shared-types/python" .venv/bin/python scripts/check_russian_dictionary.py
```

The default cache is `apps/web/data/dictionaries/kaikki-russian/`. Set `KAIKKI_RUSSIAN_FILE` and `OPENRUSSIAN_FILE` to use specific JSONL inputs. With a custom Kaikki path the importer only uses a supplement if explicitly supplied. Set `OPENRUSSIAN_FILE` to an empty string to disable supplementation for the default import.

The importer commits 1,000 entries per batch. Run the same import again after an interruption. Wiktionary identities use the title, part of speech, etymology number and ordinal within that group. OpenRussian identities use the word ID. Starter entries retain their original identifiers. The importer skips unchanged records and curator locks. It does not purge old entries or forms when upstream records disappear.

The source downloads change over time. The SHA-256 hashes below identify the inputs for this run.

| File                  | SHA-256                                                            |
| --------------------- | ------------------------------------------------------------------ |
| raw.jsonl             | `3fcf91b92acba235fa93aecc723bfef71465d6b0467c15b44dd5aba27af6f609` |
| raw_openrussian.jsonl | `d3d275a75d2ca0a2ed68632b5fe7e0d6cc4a21aa68d1c0f19eabe7d152465bbb` |
