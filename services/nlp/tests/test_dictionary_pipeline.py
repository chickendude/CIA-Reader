"""Check the reader's saved-form lookups, including edits and ambiguous spellings."""

import os
import unicodedata
from contextlib import nullcontext

import psycopg
import pytest

from app.pipelines import dictionary, get_pipeline
from app.pipelines.dictionary import saved_matches


@pytest.mark.parametrize(
    ("language", "form", "root"),
    [
        ("eu", "etxeetan", "etxe"),
        ("mr", "घरात", "घर"),
        ("or", "ଘରେ", "ଘର"),
        ("yi", "הײַזער", "הויז"),
    ],
)
def test_saved_form_and_unknown_word(monkeypatch, language, form, root):
    key = unicodedata.normalize("NFC", form)
    calls = []

    def lookup(lang, words):
        calls.append((lang, words))
        return [(key, "root-id", root, "noun", {"Case": "Loc"}, "reading", 1)], None

    monkeypatch.setattr(dictionary, "saved_matches", lookup)
    passage = f"{form} {form} {form}{form}!\n12"
    result = get_pipeline(language).process(passage)
    assert "".join(t.surface for t in result.tokens) == passage
    assert calls == [(language, [key, key + key])]
    saved, _, repeat, _, unknown, _, _, number = result.tokens
    assert repeat.candidates == saved.candidates
    assert saved.romanization == "reading"
    assert not saved.is_oov
    assert [(c.dictionary_id, c.lemma, c.features) for c in saved.candidates] == [
        ("root-id", root, {"Case": "Loc"})
    ]
    assert unknown.is_oov and unknown.candidates == []
    assert number.number_forms.digits_latin == "12"


def test_generated_reading_cache_respects_dictionary_edits(monkeypatch):
    pipeline = get_pipeline("mr")
    form = "घर"
    rows = []
    monkeypatch.setattr(dictionary, "saved_matches", lambda language, words: (rows, None))
    reading = pipeline.process(form).tokens[0].romanization
    assert reading
    rows.append((form, "id", form, "noun", {}, "edited reading", 1))
    assert pipeline.process(form).tokens[0].romanization == "edited reading"
    rows.clear()
    assert pipeline.process(form).tokens[0].romanization == reading


@pytest.mark.skipif(
    not os.getenv("DICTIONARY_TEST_DATABASE_URL"), reason="requires migrated test DB"
)
def test_saved_forms_in_postgres(monkeypatch):
    url = os.environ["DICTIONARY_TEST_DATABASE_URL"]
    with psycopg.connect(url) as conn, conn.transaction(force_rollback=True):
        monkeypatch.setenv("DATABASE_URL", url)
        monkeypatch.setattr(dictionary, "saved_matches", saved_matches)
        # All lookups use this transaction so the sample entries roll back together.
        monkeypatch.setattr(psycopg, "connect", lambda _: nullcontext(conn))

        def add_root(headword, language="eu", attribution=None):
            return conn.execute(
                """INSERT INTO lemmas (language, headword, pos, script, source, source_attribution)
                   VALUES (%s, %s, 'noun', 'Latn', 'official_dictionary', %s) RETURNING id""",
                (language, headword, attribution),
            ).fetchone()[0]

        first = add_root("dictprobealpha")
        second = add_root("dictprobebeta")
        foreign = add_root("dictprobegamma", language="mr")
        add_root("dictprobelegacy", attribution="Stanza UD")
        for uid in (first, second, foreign):
            conn.execute(
                """INSERT INTO lemma_forms (lemma_id, surface, features, romanization)
                   VALUES (%s, 'dictprobecafé', '{"Number":"Plur"}', 'saved reading')""",
                (uid,),
            )
        pipeline = get_pipeline("eu")
        spelling = "dictprobecafe\u0301"
        hit = pipeline.process(spelling).tokens[0]
        assert hit.surface == spelling and hit.is_ambiguous
        assert {c.dictionary_id for c in hit.candidates} == {str(first), str(second)}
        assert hit.romanization == "saved reading"
        assert all(c.features == {"Number": "Plur"} for c in hit.candidates)
        assert pipeline.process("DICTPROBEALPHA").tokens[0].candidates[0].dictionary_id == str(
            first
        )
        assert pipeline.process("dictprobelegacy").tokens[0].is_oov

        conn.execute(
            """INSERT INTO form_lemma_overrides (chosen_lemma_id, language, surface_nfc)
               VALUES (%s, 'eu', 'dictprobecafé')""",
            (second,),
        )
        corrected = pipeline.process(spelling).tokens[0]
        assert [c.dictionary_id for c in corrected.candidates] == [str(second)]
        assert corrected.candidates[0].features == {"Number": "Plur"}
        conn.execute("DELETE FROM form_lemma_overrides WHERE chosen_lemma_id = %s", (second,))
        conn.execute(
            "UPDATE lemma_forms SET quarantined_at = now() WHERE lemma_id IN (%s, %s)",
            (first, second),
        )
        assert pipeline.process(spelling).tokens[0].is_oov

        conn.execute(
            """INSERT INTO dictionary_entries(lemma_id, external_id, entry)
               VALUES (%s, 'test:basque', '{"excluded_forms":["dictprobedropped"]}')""",
            (first,),
        )
        conn.execute(
            """INSERT INTO lemma_forms(lemma_id, surface)
               VALUES (%s, 'dictprobedropped'), (%s, 'dictprobealias')""",
            (first, second),
        )
        conn.execute(
            """INSERT INTO dictionary_pattern_forms(lemma_id, surface)
               VALUES (%s, 'dictprobealias'), (%s, 'dictprobealias zaharra')""",
            (first, first),
        )
        passage = "DICTPROBEALIAS  zaharra! dictprobedropped"
        result = pipeline.process(passage)
        assert "".join(token.surface for token in result.tokens) == passage
        assert {c.dictionary_id for c in result.tokens[0].candidates} == {str(first), str(second)}
        assert any(c.features.get("Compound") for c in result.tokens[0].candidates)
        assert not result.tokens[2].is_oov
        assert result.tokens[-1].is_oov
        assert not any(
            c.features.get("Compound")
            for c in pipeline.process("dictprobealias\nzaharra").tokens[0].candidates
        )


def test_russian_rules_stay_out_of_default_dictionary_lookups(monkeypatch):
    calls = []

    def lookup(language, words):
        calls.append((language, words))
        return [], 1 if language == "ru" else None

    monkeypatch.setattr(dictionary, "saved_matches", lookup)
    text = "Бу́ль-буль-буль 14-ти"
    russian = get_pipeline("ru").process(text)
    basque = get_pipeline("eu").process(text)
    assert calls == [
        ("ru", ["буль-буль-буль", "буль"]),
        ("eu", ["бу́ль-буль-буль", "ти"]),
    ]
    assert [t.surface for t in russian.tokens] == ["Бу́ль", "-", "буль", "-", "буль", " ", "14-ти"]
    assert [t.surface for t in basque.tokens] == ["Бу́ль-буль-буль", " ", "14", "-", "ти"]
    assert basque.hindi_analysis is None


def test_russian_spelling_alternatives_respect_current_overrides(monkeypatch):
    rows = [
        ("все", "all", "все", "PRON", {}, None, 2),
        ("всё", "everything", "всё", "PRON", {}, None, 2),
    ]
    monkeypatch.setattr(dictionary, "saved_matches", lambda lang, words: (rows, 1))
    pipeline = get_pipeline("ru")
    assert [c.lemma for c in pipeline.process("Все").tokens[0].candidates] == ["все", "всё"]
    rows.insert(0, ("все", "all", "все", "PRON", {}, None, 0))
    assert [c.lemma for c in pipeline.process("Все").tokens[0].candidates] == ["все"]
    assert [c.lemma for c in pipeline.process("Всё").tokens[0].candidates] == ["всё"]


def test_russian_ordinals_are_numbers_without_dictionary_endings(monkeypatch):
    text = "Сейчас 2018-й год, а я закончил университет в 2010-м году."

    def lookup(language, words):
        assert language == "ru"
        assert words == ["сейчас", "год", "а", "я", "закончил", "университет", "в", "году"]
        return [("году", "year", "год", "NOUN", {}, None, 1)], 42

    monkeypatch.setattr(dictionary, "saved_matches", lookup)
    result = get_pipeline("ru").process(text)
    assert "".join(t.surface for t in result.tokens) == text
    numbers = [t for t in result.tokens if t.number_forms]
    assert [(t.surface, t.number_forms.value) for t in numbers] == [
        ("2018-й", "2018"), ("2010-м", "2010")
    ]
    assert all(not t.is_word and not t.is_oov and not t.candidates for t in numbers)
    assert result.hindi_analysis["stats"] == {"source_words": 8, "unresolved_occurrences": 7}
    (year,) = result.hindi_analysis["occurrences"]
    assert text[year["source_start"]:year["source_end"]] == "году"


def test_russian_cardinal_ending_stays_with_the_number(monkeypatch):
    def lookup(language, words):
        assert language == "ru"
        assert words == ["с", "лет", "типный"]
        return [], 42

    monkeypatch.setattr(dictionary, "saved_matches", lookup)
    text = "с 14-ти лет 25‑ти 80‐ТИ 14-типный"
    result = get_pipeline("ru").process(text)
    assert "".join(t.surface for t in result.tokens) == text
    numbers = [t for t in result.tokens if t.number_forms]
    assert [(t.surface, t.number_forms.value) for t in numbers] == [
        ("14-ти", "14"), ("25‑ти", "25"), ("80‐ТИ", "80"), ("14", "14")
    ]
    assert all(not t.is_word and not t.is_oov for t in numbers)
    assert result.hindi_analysis["stats"]["source_words"] == 3


def test_only_join_russian_ordinal_endings():
    text = "1-я 2‐го 3‑му 90-х 10 м 10-метровый 5-йод 123"
    tokens = get_pipeline("ru").process(text).tokens
    assert [t.surface for t in tokens if t.number_forms] == [
        "1-я", "2‐го", "3‑му", "90-х", "10", "10", "5", "123"
    ]
    assert [t.surface for t in tokens if t.is_word] == ["м", "метровый", "йод"]
    assert get_pipeline("eu").process("2018-й").tokens[0].surface == "2018"


def test_russian_hyphenated_words_skip_latin_parts_and_keep_offsets(monkeypatch):
    def lookup(language, words):
        assert language == "ru"
        assert {"membership-программа", "программа", "телеграм", "чате"} <= set(words)
        assert "membership" not in words
        return [
            ("программа", "program", "програ́мма", "NOUN", {}, None, 2),
            ("телеграм", "telegram", "Телеграм", "PROPN", {}, None, 2),
            ("чате", "chat", "чат", "NOUN", {"Case": "Loc"}, None, 1),
            ("ёлка", "tree", "ёлка", "NOUN", {}, None, 2),
        ], 42

    monkeypatch.setattr(dictionary, "saved_matches", lookup)
    text = "🙂 membership-програ́мма! Телеграм-чате елка-online"
    result = get_pipeline("ru").process(text)
    tokens = result.tokens
    assert "".join(t.surface for t in tokens) == text
    assert [t.idx for t in tokens] == list(range(len(tokens)))
    assert [t.surface for t in tokens if t.is_word] == ["програ́мма", "Телеграм", "чате", "елка"]
    assert [t.surface for t in tokens if not t.is_word and t.surface.isalpha()] == [
        "membership", "online"
    ]
    assert not any(t.is_oov for t in tokens)
    assert result.hindi_analysis["stats"] == {"source_words": 4, "unresolved_occurrences": 0}
    assert [
        (o["lemma_id"], text[o["source_start"]:o["source_end"]])
        for o in result.hindi_analysis["occurrences"]
    ] == [("program", "програ́мма"), ("telegram", "Телеграм"), ("chat", "чате"), ("tree", "елка")]


def test_russian_hyphenated_words_prefer_whole_and_require_known_parts(monkeypatch):
    rows = [
        ("telegram-чат", "whole", "Телеграм-чат", "NOUN", {}, None, 1),
        ("чат", "chat", "чат", "NOUN", {}, None, 2),
    ]
    monkeypatch.setattr(dictionary, "saved_matches", lambda lang, words: (rows, 42))
    text = "Telegram-чат чат-неизвестное abc-xyz"
    result = get_pipeline("ru").process(text)
    whole, _, unknown, _, english = result.tokens
    assert [c.dictionary_id for c in whole.candidates] == ["whole"]
    assert unknown.surface == "чат-неизвестное" and unknown.is_oov
    assert english.surface == "abc-xyz" and not english.is_word
    assert result.hindi_analysis["stats"] == {"source_words": 2, "unresolved_occurrences": 1}


def test_russian_hyphenated_word_only_stays_whole_inside_matching_phrase(monkeypatch):
    rows = [
        ("наш телеграм-чат", "group", "наш Телеграм-чат", "NOUN", {}, None, 2),
        ("телеграм", "telegram", "Телеграм", "PROPN", {}, None, 2),
        ("чат", "chat", "чат", "NOUN", {}, None, 2),
    ]
    monkeypatch.setattr(dictionary, "saved_matches", lambda lang, words: (rows, 42))
    text = "Наш Телеграм-чат. Телеграм-чат"
    result = get_pipeline("ru").process(text)
    assert [t.surface for t in result.tokens if t.is_word] == [
        "Наш", "Телеграм-чат", "Телеграм", "чат"
    ]
    assert [
        text[o["source_start"]:o["source_end"]] for o in result.hindi_analysis["occurrences"]
    ] == ["Наш Телеграм-чат", "Телеграм", "чат"]


def test_russian_repetition_falls_back_to_two_occurrences(monkeypatch):
    def lookup(language, words):
        assert language == "ru"
        assert set(words) == {"очень-очень", "очень", "сложно", "кто-то", "кто", "то"}
        return [
            ("очень", "very", "очень", "ADV", {}, None, 2),
            ("сложно", "hard", "сложно", "ADV", {}, None, 2),
        ], 42

    monkeypatch.setattr(dictionary, "saved_matches", lookup)
    text = "Кто-то? О́чень-очень сложно!"
    result = get_pipeline("ru").process(text)
    tokens = result.tokens
    assert [t.surface for t in tokens] == [
        "Кто-то", "?", " ", "О́чень", "-", "очень", " ", "сложно", "!"
    ]
    assert [t.idx for t in tokens] == list(range(len(tokens)))
    assert not tokens[4].is_word and not tokens[4].is_oov
    assert tokens[3].sentence_idx == tokens[4].sentence_idx == tokens[5].sentence_idx == 1
    assert [tokens[i].candidates[0].dictionary_id for i in (3, 5)] == ["very", "very"]
    assert result.hindi_analysis["stats"] == {"source_words": 4, "unresolved_occurrences": 1}
    assert [
        (o["start_idx"], o["end_idx"], text[o["source_start"]:o["source_end"]])
        for o in result.hindi_analysis["occurrences"]
    ] == [(3, 4, "О́чень"), (5, 6, "очень"), (7, 8, "сложно")]


def test_russian_triple_repetition_uses_single_word_even_when_pair_is_saved(monkeypatch):
    def lookup(language, words):
        assert set(words) == {"буль-буль-буль", "буль-буль", "буль", "буль-буль-бах", "бах"}
        return [
            ("буль", "single", "буль", "INTJ", {}, None, 2),
            ("буль-буль", "pair", "буль-бу́ль", "INTJ", {}, None, 2),
        ], 42

    monkeypatch.setattr(dictionary, "saved_matches", lookup)
    text = "Буль-бу́ль-буль, буль-буль, буль-буль-бах"
    result = get_pipeline("ru").process(text)
    assert "".join(t.surface for t in result.tokens) == text
    assert [
        (o["lemma_id"], text[o["source_start"]:o["source_end"]])
        for o in result.hindi_analysis["occurrences"]
    ] == [("single", "Буль"), ("single", "бу́ль"), ("single", "буль"), ("pair", "буль-буль")]
    assert result.hindi_analysis["stats"] == {"source_words": 5, "unresolved_occurrences": 1}


def test_russian_repetition_prefers_saved_form_including_yo(monkeypatch):
    rows = [
        ("всё-всё", "whole", "всё-всё", "PRON", {}, None, 1),
        ("всё", "part", "всё", "PRON", {}, None, 2),
    ]
    monkeypatch.setattr(dictionary, "saved_matches", lambda lang, words: (rows, 42))
    result = get_pipeline("ru").process("Все-все")
    (token,) = result.tokens
    assert token.surface == "Все-все"
    assert [c.dictionary_id for c in token.candidates] == ["whole"]
    assert result.hindi_analysis["stats"] == {"source_words": 1, "unresolved_occurrences": 0}


def test_russian_occurrences_and_unlisted_forms(monkeypatch):
    def lookup(language, spellings):
        assert language == "ru"
        assert spellings == ["шла", "стали", "шли", "идти", "latin"]
        return [
            ("шла", "go", "идти", "VERB", {}, None, 1),
            ("стали", "steel", "сталь", "NOUN", {}, None, 1),
            ("стали", "become", "стать", "VERB", {}, None, 1),
            ("идти", "go", "идти", "VERB", {}, None, 2),
        ], 42

    monkeypatch.setattr(dictionary, "saved_matches", lookup)
    text = "🙂 Шла  стали!\nШли идти Latin"
    pipeline = get_pipeline("ru")
    matches = list(pipeline.match_passage(text).matches)
    assert [(text[m.source_start : m.source_end], m.candidate.lemma) for m in matches] == [
        ("Шла", "идти"), ("стали", "сталь"), ("стали", "стать"), ("идти", "идти")
    ]
    result = pipeline.process(text)
    assert result.pipeline_id == "dictionary-ru"
    assert result.hindi_analysis == {
        "revision": 42,
        "parser_version": "dictionary-ru",
        "stats": {"source_words": 4, "unresolved_occurrences": 1},
        "occurrences": [match.as_record() for match in matches],
    }
    assert "".join(t.surface for t in result.tokens) == text
    assert all(t.romanization is None for t in result.tokens)
    walked, ambiguous, missing, infinitive = [t for t in result.tokens if t.is_word]
    assert walked.candidates == infinitive.candidates
    assert ambiguous.is_ambiguous
    assert missing.is_oov and not missing.candidates


@pytest.mark.skipif(
    not os.getenv("DICTIONARY_TEST_DATABASE_URL"), reason="requires migrated test DB"
)
def test_russian_stress_and_yo_in_postgres(monkeypatch):
    monkeypatch.setattr(dictionary, "saved_matches", saved_matches)
    url = os.environ["DICTIONARY_TEST_DATABASE_URL"]
    with psycopg.connect(url) as conn, conn.transaction(force_rollback=True):
        monkeypatch.setenv("DATABASE_URL", url)
        monkeypatch.setattr(psycopg, "connect", lambda _: nullcontext(conn))

        def root(word, pos="NOUN"):
            return conn.execute(
                """INSERT INTO lemmas (language, headword, pos, script, source)
                   VALUES ('ru', %s, %s, 'Cyrl', 'curator') RETURNING id""",
                (word, pos),
            ).fetchone()[0]

        book = root("тест-кни́га")
        root("тест-ёлка")
        root("тест-всё")
        root("тест-все")
        root("тест-ёё")
        root("тест-её")
        root("тест-ёлка тест-растёт")
        # Use one word for the exclusion. Both тест and лёд can match independently.
        conn.execute(
            """INSERT INTO lemma_forms (lemma_id, surface, features)
               VALUES (%s, 'тест-кни́ги', '{"Number":"Plur"}'), (%s, 'тестлёд', '{}')""",
            (book, book),
        )
        conn.execute(
            """INSERT INTO dictionary_entries (lemma_id, external_id, entry)
               VALUES (%s, 'test:ru', '{"excluded_forms":["ТЕСТЛЁД"]}')""",
            (book,),
        )
        pipeline = get_pipeline("ru")
        text = "🙂 Тест-КНИГА тест-кни́га тест-книги тест-елка тест-растет"
        matches = list(pipeline.match_passage(text).matches)
        assert [(text[m.source_start : m.source_end], m.candidate.lemma) for m in matches] == [
            ("Тест-КНИГА", "тест-кни́га"),
            ("тест-кни́га", "тест-кни́га"),
            ("тест-книги", "тест-кни́га"),
            ("тест-елка", "тест-ёлка"),
            ("тест-елка тест-растет", "тест-ёлка тест-растёт"),
        ]
        assert matches[2].candidate.features == {"Number": "Plur"}
        text = "ТЕСТ-ВСЕ тест-всё тест-ёе тестлед тест-ёлка"
        tokens = pipeline.process(text).tokens
        assert "".join(t.surface for t in tokens) == text
        assert [[c.lemma for c in t.candidates] for t in tokens if t.is_word] == [
            ["тест-все", "тест-всё"], ["тест-всё"], ["тест-ёё"], [], ["тест-ёлка"]
        ]

        table = root("тест-стол")
        adjective = root("тест-столовый")
        conn.execute("UPDATE lemmas SET frequency_rank=149 WHERE id=%s", (table,))
        conn.execute("UPDATE lemmas SET frequency_rank=1829 WHERE id=%s", (adjective,))
        conn.execute(
            """INSERT INTO lemma_forms (lemma_id, surface)
               VALUES (%s, 'тест-столо́в'), (%s, 'тест-столо́в')""",
            (adjective, table),
        )
        choices = pipeline.process("тест-столов").tokens[0].candidates
        assert [c.lemma for c in choices] == ["тест-стол", "тест-столовый"]

        root("тест-в")
        root("тест-в", "ADP")
        choices = pipeline.process("тест-в").tokens[0].candidates
        assert [c.pos for c in choices] == ["ADP", "NOUN"]

        # Use a distinct spelling so a populated test dictionary cannot supply the pair.
        part = root("тесточень", "ADV")
        text = "тесточень-тесточень тесточень"
        parsed = pipeline.process(text)
        assert [o["lemma_id"] for o in parsed.hindi_analysis["occurrences"]] == [str(part)] * 3

        whole = root("тесто́чень-тесто́чень", "ADV")
        parsed = pipeline.process(text)
        assert [o["lemma_id"] for o in parsed.hindi_analysis["occurrences"]] == [
            str(whole),
            str(part),
        ]


def test_russian_overlapping_spans_and_empty_chapter(monkeypatch):
    rows = [
        ("электронная почта", "mail", "электронная почта", "NOUN", {}, None, 2),
        ("электронная", "adjective", "электронный", "ADJ", {}, None, 1),
        ("почта", "post", "почта", "NOUN", {}, None, 2),
    ]
    monkeypatch.setattr(dictionary, "saved_matches", lambda lang, words: (rows if words else [], 8))
    pipeline = get_pipeline("ru")
    passage = "📮 Электро́нная почта"
    analysis = pipeline.process(passage).hindi_analysis
    assert analysis["stats"] == {"source_words": 2, "unresolved_occurrences": 0}
    assert {
        (o["lemma_id"], passage[o["source_start"] : o["source_end"]])
        for o in analysis["occurrences"]
    } == {("adjective", "Электро́нная"), ("mail", "Электро́нная почта"), ("post", "почта")}
    empty = pipeline.process("").hindi_analysis
    assert empty["revision"] == 8
    assert empty["occurrences"] == []
    assert empty["stats"] == {"source_words": 0, "unresolved_occurrences": 0}
