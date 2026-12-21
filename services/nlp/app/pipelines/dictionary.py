"""Match words against root entries and their saved forms in the reader's dictionary."""

from __future__ import annotations

import os
import unicodedata
from collections import defaultdict
from collections.abc import Collection, Iterable
from dataclasses import dataclass, field
from functools import lru_cache

import psycopg
import regex
from psycopg import sql

from app.languages import LANGUAGES
from app.numbers import number_forms
from app.romanize import to_roman
from app.schemas import LemmaCandidate, Token
from parhiba_dictionary.matching import matching_prefixes

from .base import Pipeline, PipelineResult

# Keep joining marks inside words, including pointed Hebrew and Devanagari conjuncts.
_TOKENS = regex.compile(
    r"(?P<word>\p{L}[\p{L}\p{M}\u200c\u200d]*(?:[-'’־׳״]\p{L}[\p{L}\p{M}\u200c\u200d]*)*)"
    r"|(?P<number>[+−-]?\d+(?:[.,]\d+)*)|\s+|."
)


# Russian transcripts attach endings to digits in both 14-ти and 14-й. Keep the printed form
# intact and pass only the digits to the number converter. A longer word such
# as 10-метровый must still reach the dictionary.
_RUSSIAN_TOKENS = regex.compile(
    r"(?P<digits>[+−-]?[0-9]+)[-‐‑]"
    r"(?i:й|я|е|ю|м|х|го|му|ми|ти|ый|ой|ий|ая|ое|ую|ые|ого|ому|ом|ым|ых|ыми)"
    r"(?![\p{L}\p{M}\d]|[-‐‑]\p{L})|"
    + _TOKENS.pattern
)
_RUSSIAN_REPEAT = regex.compile(r"(\p{Cyrillic}+)(?:-\1)+")


def _split_repetitions(
    tokens: list[Token],
    keys: dict[int, str],
    offsets: dict[int, tuple[int, int]],
    split: dict[str, str],
):
    """Reindex once, using the original text for offsets even when lookup removed accents."""
    result, words, spans = [], {}, {}
    for token in tokens:
        index = token.idx
        key = keys.get(index)
        if key is None or key not in split:
            token.idx = len(result)
            if key is not None:
                words[token.idx] = key
                spans[token.idx] = offsets[index]
            result.append(token)
            continue

        start = offsets[index][0]
        for surface in regex.split("(-)", token.surface):
            word = surface != "-"
            idx = len(result)
            result.append(
                Token(
                    idx=idx,
                    sentence_idx=token.sentence_idx,
                    surface=surface,
                    is_word=word,
                    is_oov=word,
                )
            )
            if word:
                words[idx] = split[key]
                spans[idx] = (start, start + len(surface))
            start += len(surface)
    return result, words, spans


# Dictionary readings can change. Only reuse the transliterator's generated word readings.
_generated_reading = lru_cache(maxsize=32_768)(to_roman)


def saved_matches(language: str, spellings: list[str]):
    """Read current entries once per passage so edits apply on the next lookup."""
    russian = language == "ru"

    def spelling(column):
        template = "russian_spelling({})" if russian else "lower(normalize({}))"
        return sql.SQL(template).format(column)

    def first_word(column, pattern=False):
        # Fetch a phrase once by its first word. The trie checks all following words.
        if russian:
            return sql.SQL("split_part(russian_key({}), ' ', 1) = ANY(%(keys)s)").format(column)
        if pattern:
            return sql.SQL("split_part({}, ' ', 1) = ANY(%(words)s)").format(spelling(column))
        return sql.SQL(
            "({0} = ANY(%(words)s) OR (strpos({1},' ')>0 AND "
            "split_part({0}, ' ', 1) = ANY(%(words)s)))"
        ).format(spelling(column), column)

    headword = sql.SQL("l.headword")
    surface = sql.SQL("f.surface")
    with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
        revision = None
        if russian:
            # A concurrent edit after this read will fail the revision check at save time.
            revision = conn.execute(
                "SELECT revision FROM hindi_dictionary_state WHERE language=%s", (language,)
            ).fetchone()[0]
        if not spellings:
            return [], revision
        rows = conn.execute(
            sql.SQL("""
            WITH matches AS (
                SELECT {headword} AS spelling, l.id, l.headword, l.pos,
                       '{{}}'::jsonb AS features, NULL::text AS reading, 2 AS priority,
                       l.frequency_rank
                FROM lemmas l WHERE l.language = %(language)s
                  AND {headword_filter}
                  AND (l.source_attribution IS DISTINCT FROM 'Stanza UD' OR l.curator_locked
                       OR l.gloss_default IS NOT NULL
                       OR EXISTS (SELECT 1 FROM lemma_forms f WHERE f.lemma_id = l.id
                                  AND f.quarantined_at IS NULL)
                       OR EXISTS (SELECT 1 FROM translations t WHERE t.target_type = 'lemma'
                                  AND t.target_id = l.id AND NOT t.hidden AND NOT t.is_private))
                UNION ALL
                SELECT {surface}, l.id, l.headword, l.pos,
                       f.features, f.romanization, 1, l.frequency_rank
                FROM lemma_forms f JOIN lemmas l ON l.id = f.lemma_id
                WHERE l.language = %(language)s AND f.quarantined_at IS NULL
                  AND {surface_filter}
                UNION ALL
                SELECT {surface}, l.id, l.headword, l.pos, '{{}}'::jsonb, NULL, 2, l.frequency_rank
                FROM dictionary_pattern_forms f JOIN lemmas l ON l.id=f.lemma_id
                WHERE l.language = %(language)s
                  AND {pattern_filter}
                UNION ALL
                SELECT {override}, l.id, l.headword, l.pos,
                       '{{}}'::jsonb, NULL, 0, l.frequency_rank
                FROM form_lemma_overrides o JOIN lemmas l ON l.id = o.chosen_lemma_id
                WHERE o.language = %(language)s AND l.language = o.language
                  AND o.context_signature = '' AND {override} = ANY(%(words)s)
            )
            SELECT spelling, id, headword, pos, features, reading, priority FROM matches
            WHERE NOT EXISTS (
                SELECT 1 FROM dictionary_entries e,
                   LATERAL jsonb_array_elements_text(e.entry->'excluded_forms') excluded(surface)
                WHERE e.lemma_id = matches.id AND {excluded} = spelling
            )
            ORDER BY spelling, {ranking} priority, id, reading NULLS LAST, features
            """).format(
                # A shared spelling can have many Russian entries. Always keep
                # overrides first, then prefer common entries over arbitrary UUIDs.
                ranking=sql.SQL(
                    "(priority=0) DESC, (spelling=russian_spelling(headword)) DESC, "
                    # Many common prepositions also have unranked letter entries.
                    "frequency_rank NULLS LAST, (pos='ADP') DESC,"
                    if russian else ""
                ),
                headword=spelling(headword),
                surface=spelling(surface),
                headword_filter=first_word(headword),
                surface_filter=first_word(surface),
                pattern_filter=first_word(surface, pattern=True),
                override=spelling(sql.SQL("o.surface_nfc")),
                excluded=spelling(sql.SQL("excluded.surface")),
            ),
            {
                "language": language,
                "words": spellings,
                "keys": [word.replace("ё", "е") for word in spellings] if russian else [],
            },
        ).fetchall()
        return rows, revision


@dataclass(slots=True)
class DictionaryOccurrence:
    """One saved entry at a span. Both token and source ends are exclusive."""

    start: int
    end: int
    candidate: LemmaCandidate
    source_start: int
    source_end: int
    rules: list[str] = field(default_factory=list)

    def as_record(self) -> dict:
        return {
            "start_idx": self.start,
            "end_idx": self.end,
            "lemma_id": self.candidate.dictionary_id,
            "source_start": self.source_start,
            "source_end": self.source_end,
            "rules": self.rules,
        }


@dataclass
class DictionaryPassage:
    tokens: list[Token]
    word_indices: Collection[int]
    matches: Iterable[DictionaryOccurrence]
    readings: dict[str, str] = field(default_factory=dict)
    analysis: dict | None = None


class DictionaryPipeline(Pipeline):
    def __init__(self, language: str):
        self.language = language
        self.descriptor = LANGUAGES[language]
        self.pipeline_id = self.descriptor.pipeline_id
        self.script = regex.compile(rf"\p{{Script={self.descriptor.script}}}")

    def process(self, text: str) -> PipelineResult:
        passage = self.match_passage(text)
        tokens = passage.tokens
        # Keep every span for review even when the reader combines duplicate candidates.
        if passage.analysis is not None:
            passage.analysis["occurrences"] = []
        for match in passage.matches:
            if passage.analysis is not None:
                passage.analysis["occurrences"].append(match.as_record())
            start, end, candidate = match.start, match.end, match.candidate
            if end > start + 1:
                candidate = candidate.model_copy(
                    update={"features": {**candidate.features, "Compound": "Yes"}}
                )
            choices = tokens[start].candidates
            if candidate not in choices:
                choices.append(candidate)
            for index in range(start, end):
                if index in passage.word_indices:
                    tokens[index].is_word = True
                    tokens[index].is_oov = False

        for token in tokens:
            if not token.is_word:
                continue
            token.is_ambiguous = len(token.candidates) > 1
            key = unicodedata.normalize("NFC", token.surface).lower()
            if key not in passage.readings and self.descriptor.default_romanization:
                # A pasted run without spaces can be as long as the entire chapter.
                convert = _generated_reading if len(token.surface) <= 128 else to_roman
                passage.readings[key] = convert(
                    token.surface,
                    from_script=self.descriptor.script,
                    to_scheme=self.descriptor.default_romanization,
                    language=self.language,
                )
            token.romanization = passage.readings.get(key)
        if self.language == "ru" and passage.analysis is not None:
            # Count physical words after marking every word covered by a phrase.
            passage.analysis["stats"] = {
                "source_words": sum(t.is_word for t in tokens),
                "unresolved_occurrences": sum(t.is_word and t.is_oov for t in tokens),
            }
        # Keep the original response field for existing Hindi clients.
        return PipelineResult(self.pipeline_id, tokens, hindi_analysis=passage.analysis)

    def match_passage(self, text: str) -> DictionaryPassage:
        tokens = []
        keys = {}
        offsets = {}
        sentence = 0
        pattern = _RUSSIAN_TOKENS if self.language == "ru" else _TOKENS
        for match in pattern.finditer(text):
            surface = match.group()
            word = match.lastgroup == "word" and bool(self.script.search(surface))
            token = Token(
                idx=len(tokens), sentence_idx=sentence, surface=surface, is_word=word, is_oov=word
            )
            tokens.append(token)
            if match.lastgroup == "word":
                keys[token.idx] = unicodedata.normalize("NFC", surface).lower()
                if self.language == "ru":
                    keys[token.idx] = keys[token.idx].replace("\u0301", "")
                offsets[token.idx] = match.span()
            elif match.lastgroup == "digits":
                token.number_forms = number_forms(match["digits"])
            elif match.lastgroup == "number":
                token.number_forms = number_forms(surface)
            if surface in (".", "!", "?", "।", "॥") or "\n" in surface:
                sentence += 1

        matches = defaultdict(dict)
        readings = {}
        overrides = {}
        spellings = dict.fromkeys(keys.values())
        repeats = {}
        if self.language == "ru":
            # Fetch the fallback in the same dictionary revision as the full spelling.
            repeats = {
                key: repeat[1]
                for key in spellings
                if "-" in key and (repeat := _RUSSIAN_REPEAT.fullmatch(key))
            }
            spellings.update(dict.fromkeys(repeats.values()))
        rows, revision = (
            saved_matches(self.language, list(spellings))
            if keys or self.language == "ru" else ([], None)
        )
        for key, uid, root, pos, features, reading, priority in rows:
            if priority == 0:
                overrides.setdefault(key, uid)
            if key in overrides and overrides[key] != uid:
                continue
            if uid not in matches[key] or (priority == 1 and not matches[key][uid].features):
                matches[key][uid] = LemmaCandidate(
                    dictionary_id=str(uid),
                    lemma=root,
                    pos=pos,
                    features=features,
                    score=1,
                )
            if reading:
                readings.setdefault(key, reading)

        trie = {}
        russian_words = defaultdict(set)
        for spelling, candidates in matches.items():
            node = trie
            for part in spelling.split():
                if self.language == "ru" and "ё" in part:
                    russian_words[part.replace("ё", "е")].add(part)
                node = node.setdefault(part, {})
            # Keep the database's candidate priority within each spelling.
            node[None] = list(candidates.values())

        def passage_words(start):
            index = start
            while index in keys:
                yield index, keys[index]
                if index + 1 >= len(tokens) or not tokens[index + 1].surface.isspace():
                    break
                index += 2
                if index >= len(tokens) or tokens[index].sentence_idx != tokens[start].sentence_idx:
                    break

        def alternatives(word):
            # Only consider spellings in the dictionary, even for words with many е's.
            if "е" not in word or word in overrides:
                return
            for saved in sorted(russian_words.get(word.replace("ё", "е"), ())):
                if word != saved and all(
                    saved[i] == "ё" for i, letter in enumerate(word) if letter == "ё"
                ):
                    yield saved

        # Only a complete dictionary entry protects the repetition from splitting.
        split = {
            key: part
            for key, part in repeats.items()
            if key not in matches and not any(alt in matches for alt in alternatives(key))
        }
        if split:
            tokens, keys, offsets = _split_repetitions(tokens, keys, offsets, split)

        def matched_spans():
            for start in keys:
                seen = set()
                for end, candidates, _ in matching_prefixes(
                    trie, passage_words(start), alternatives if russian_words else None
                ):
                    for candidate in candidates:
                        # An entry with both spellings keeps the exact form's features.
                        identity = (end, candidate.dictionary_id)
                        if identity in seen:
                            continue
                        seen.add(identity)
                        yield DictionaryOccurrence(
                            start, end + 1, candidate, offsets[start][0], offsets[end][1]
                        )

        analysis = (
            {"revision": revision, "parser_version": self.pipeline_id}
            if revision is not None else None
        )
        return DictionaryPassage(tokens, keys.keys(), matched_spans(), readings, analysis)
