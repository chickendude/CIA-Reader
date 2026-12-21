"""Default dictionary rules. Profiles are shared, so keep passage data local to each lookup."""

from __future__ import annotations

import unicodedata
from collections.abc import Callable, Collection, Iterable
from dataclasses import dataclass

import regex
from psycopg import sql

# Keep joining marks inside words, including pointed Hebrew and Devanagari conjuncts.
TOKEN_PATTERN = (
    r"(?P<word>\p{L}[\p{L}\p{M}\u200c\u200d]*(?:[-'’־׳״]\p{L}[\p{L}\p{M}\u200c\u200d]*)*)"
    r"|(?P<number>[+−-]?\d+(?:[.,]\d+)*)|\s+|."
)

Alternatives = Callable[[str], Iterable[str]]


@dataclass
class Fallback:
    """Keep each original substring with its lookup key, or None for plain text."""

    parts: list[tuple[str, str | None]]
    require_matches: bool = True

    def keys(self) -> Iterable[str]:
        return (key for _, key in self.parts if key is not None)


class DictionaryProfile:
    token_pattern = regex.compile(TOKEN_PATTERN)
    track_revision = False
    ranking = sql.SQL("")

    def normalize(self, surface: str) -> str:
        return unicodedata.normalize("NFC", surface).lower()

    def spelling_sql(self, column: sql.SQL) -> sql.Composed:
        return sql.SQL("lower(normalize({}))").format(column)

    def first_word_sql(self, column: sql.SQL, *, pattern: bool = False) -> sql.Composed:
        # Fetch a phrase once by its first word. The trie checks all following words.
        spelling = self.spelling_sql(column)
        if pattern:
            return sql.SQL("split_part({}, ' ', 1) = ANY(%(words)s)").format(spelling)
        return sql.SQL(
            "({0} = ANY(%(words)s) OR (strpos({1},' ')>0 AND "
            "split_part({0}, ' ', 1) = ANY(%(words)s)))"
        ).format(spelling, column)

    def lookup_keys(self, spellings: list[str]) -> list[str]:
        return spellings

    def alternatives(
        self, spellings: Collection[str], overrides: Collection[str]
    ) -> Alternatives | None:
        """Build a passage-local lookup for other saved spellings of a word."""
        return None

    def fallback(self, surface: str) -> Fallback | None:
        """Suggest parts to try if the complete spelling has no entry."""
        return None
