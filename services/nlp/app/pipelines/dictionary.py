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
from .profiles import dictionary_profile
from .profiles.base import Fallback

# Dictionary readings can change. Only reuse the transliterator's generated word readings.
_generated_reading = lru_cache(maxsize=32_768)(to_roman)


def saved_matches(language: str, spellings: list[str]):
    """Read current entries once per passage so edits apply on the next lookup."""
    profile = dictionary_profile(language)
    headword = sql.SQL("l.headword")
    surface = sql.SQL("f.surface")
    with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
        revision = None
        if profile.track_revision:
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
                ranking=profile.ranking,
                headword=profile.spelling_sql(headword),
                surface=profile.spelling_sql(surface),
                headword_filter=profile.first_word_sql(headword),
                surface_filter=profile.first_word_sql(surface),
                pattern_filter=profile.first_word_sql(surface, pattern=True),
                override=profile.spelling_sql(sql.SQL("o.surface_nfc")),
                excluded=profile.spelling_sql(sql.SQL("excluded.surface")),
            ),
            {
                "language": language,
                "words": spellings,
                "keys": profile.lookup_keys(spellings),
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


@dataclass
class Tokenization:
    """Lookup keys and source offsets are indexed by token position."""

    tokens: list[Token] = field(default_factory=list)
    keys: dict[int, str] = field(default_factory=dict)
    offsets: dict[int, tuple[int, int]] = field(default_factory=dict)

    def append(self, token: Token, key: str | None, span: tuple[int, int] | None) -> None:
        token.idx = len(self.tokens)
        self.tokens.append(token)
        if key is not None:
            assert span is not None
            self.keys[token.idx] = key
            self.offsets[token.idx] = span

    def passage_words(self, start: int):
        index = start
        while index in self.keys:
            yield index, self.keys[index]
            if index + 1 >= len(self.tokens) or not self.tokens[index + 1].surface.isspace():
                break
            index += 2
            if index >= len(self.tokens) or (
                self.tokens[index].sentence_idx != self.tokens[start].sentence_idx
            ):
                break


class DictionaryPipeline(Pipeline):
    def __init__(self, language: str):
        self.language = language
        self.profile = dictionary_profile(language)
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
        if passage.analysis is not None and "stats" not in passage.analysis:
            # Count physical words after marking every word covered by a phrase.
            passage.analysis["stats"] = {
                "source_words": sum(t.is_word for t in tokens),
                "unresolved_occurrences": sum(t.is_word and t.is_oov for t in tokens),
            }
        # Keep the original response field for existing Hindi clients.
        return PipelineResult(self.pipeline_id, tokens, hindi_analysis=passage.analysis)

    def _tokenize(self, text: str) -> Tokenization:
        source = Tokenization()
        sentence = 0
        for match in self.profile.token_pattern.finditer(text):
            surface = match.group()
            word = match.lastgroup == "word" and bool(self.script.search(surface))
            token = Token(
                idx=len(source.tokens),
                sentence_idx=sentence,
                surface=surface,
                is_word=word,
                is_oov=word,
            )
            key = self.profile.normalize(surface) if match.lastgroup == "word" else None
            source.append(token, key, match.span())
            if match.lastgroup == "number":
                token.number_forms = number_forms(match["number"])
            if surface in (".", "!", "?", "।", "॥") or "\n" in surface:
                sentence += 1

        return source

    def _apply_fallbacks(self, source: Tokenization, splits: dict[int, Fallback]) -> Tokenization:
        """Reindex once, keeping offsets in the original text even when lookup removed marks."""
        result = Tokenization()
        for token in source.tokens:
            split = splits.get(token.idx)
            if split is None:
                result.append(token, source.keys.get(token.idx), source.offsets.get(token.idx))
                continue

            start = source.offsets[token.idx][0]
            for surface, part_key in split.parts:
                end = start + len(surface)
                part = Token(
                    idx=len(result.tokens),
                    sentence_idx=token.sentence_idx,
                    surface=surface,
                    is_word=part_key is not None,
                    is_oov=part_key is not None,
                )
                result.append(part, part_key, (start, end))
                start = end
        return result

    def match_passage(self, text: str) -> DictionaryPassage:
        source = self._tokenize(text)
        spellings = dict.fromkeys(source.keys.values())
        # Fetch fallbacks in the same dictionary revision as the complete spellings.
        fallbacks = {}
        for index in source.keys:
            fallback = self.profile.fallback(source.tokens[index].surface)
            if fallback is not None:
                fallbacks[index] = fallback
                spellings.update(dict.fromkeys(fallback.keys()))
        rows, revision = (
            saved_matches(self.language, list(spellings))
            if spellings or self.profile.track_revision else ([], None)
        )
        matches = defaultdict(dict)
        readings = {}
        overrides = {}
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
        longest_phrase = 1
        for spelling, candidates in matches.items():
            node = trie
            parts = spelling.split()
            longest_phrase = max(longest_phrase, len(parts))
            for part in parts:
                node = node.setdefault(part, {})
            # Keep the database's candidate priority within each spelling.
            node[None] = list(candidates.values())

        alternatives = self.profile.alternatives(matches.keys(), overrides.keys())

        def known(word: str) -> bool:
            return word in matches or (
                alternatives is not None and any(alt in matches for alt in alternatives(word))
            )

        def covered(index: int) -> bool:
            # A word without its own entry can still belong to a saved phrase.
            # Each previous word is two tokens back across a whitespace token.
            for start in range(index, max(-1, index - 2 * longest_phrase), -2):
                words = source.passage_words(start)
                if any(end >= index for end, _, _ in matching_prefixes(trie, words, alternatives)):
                    return True
            return False

        splits = {
            index: fallback
            for index, fallback in fallbacks.items()
            if not covered(index)
            and (not fallback.require_matches or all(known(key) for key in fallback.keys()))
        }
        if splits:
            source = self._apply_fallbacks(source, splits)
        tokens, keys, offsets = source.tokens, source.keys, source.offsets

        def matched_spans():
            for start in keys:
                seen = set()
                words = source.passage_words(start)
                for end, candidates, _ in matching_prefixes(trie, words, alternatives):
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
