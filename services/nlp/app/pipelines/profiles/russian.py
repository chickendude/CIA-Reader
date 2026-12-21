"""Russian spelling, tokenization and dictionary priorities."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Collection, Iterable

import regex
from psycopg import sql

from .base import TOKEN_PATTERN, Alternatives, DictionaryProfile

_REPEAT = regex.compile(r"(\p{Cyrillic}+)(?:-\1)+")


class RussianProfile(DictionaryProfile):
    # Capture only the digits for the number converter in 14-ти and 14-й.
    # A longer word such as 10-метровый must still reach the dictionary.
    token_pattern = regex.compile(
        r"(?P<number>[+−-]?[0-9]+)[-‐‑]"
        r"(?i:й|я|е|ю|м|х|го|му|ми|ти|ый|ой|ий|ая|ое|ую|ые|ого|ому|ом|ым|ых|ыми)"
        r"(?![\p{L}\p{M}\d]|[-‐‑]\p{L})|"
        + TOKEN_PATTERN
    )
    track_revision = True
    # Keep overrides first, then prefer headwords and common entries. Many common
    # prepositions also have unranked letter entries.
    ranking = sql.SQL(
        "(priority=0) DESC, (spelling=russian_spelling(headword)) DESC, "
        "frequency_rank NULLS LAST, (pos='ADP') DESC,"
    )

    def normalize(self, surface: str) -> str:
        return super().normalize(surface).replace("\u0301", "")

    def spelling_sql(self, column: sql.SQL) -> sql.Composed:
        return sql.SQL("russian_spelling({})").format(column)

    def first_word_sql(self, column: sql.SQL, *, pattern: bool = False) -> sql.Composed:
        return sql.SQL("split_part(russian_key({}), ' ', 1) = ANY(%(keys)s)").format(column)

    def lookup_keys(self, spellings: list[str]) -> list[str]:
        return [word.replace("ё", "е") for word in spellings]

    def alternatives(
        self, spellings: Collection[str], overrides: Collection[str]
    ) -> Alternatives | None:
        # Only consider saved spellings, even for words with many е's.
        variants = defaultdict(set)
        for spelling in spellings:
            for part in spelling.split():
                if "ё" in part:
                    variants[part.replace("ё", "е")].add(part)
        if not variants:
            return None

        def alternatives_for(word: str):
            if "е" not in word or word in overrides:
                return
            # Plain е can match ё, but every explicit ё must be preserved.
            for saved in sorted(variants.get(word.replace("ё", "е"), ())):
                if word != saved and all(
                    saved[i] == "ё" for i, letter in enumerate(word) if letter == "ё"
                ):
                    yield saved

        return alternatives_for

    def fallbacks(self, words: Collection[str]) -> dict[str, str]:
        return {
            key: repeat[1]
            for key in words
            if "-" in key and (repeat := _REPEAT.fullmatch(key))
        }

    def fallback_parts(self, surface: str, fallback: str) -> Iterable[tuple[str, str | None]]:
        for part in regex.split("(-)", surface):
            yield part, None if part == "-" else fallback
