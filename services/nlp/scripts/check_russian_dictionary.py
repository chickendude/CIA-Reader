"""Verify the Russian base import with the same reader pipeline used for a chapter."""

import os
from pathlib import Path

import psycopg

from app.pipelines import get_pipeline

PASSAGES = Path(__file__).resolve().parents[3] / "apps/web/scripts/russian-passages.txt"
EXPECTED = {
    "книгами": "книга",
    "столов": "стол",
    "окнами": "окно",
    "читали": "читать",
    "читаешь": "читать",
    "новыми": "новый",
    "был": "быть",
    "людей": "человек",
    "шёл": "идти",
}


def check_verb_phrases():
    text = (
        "Веди́те себя прилично. Как ты себя ведешь? Она взяла себя в руки. "
        "Он вышел из себя. Мы дали знать. Он не спускал глаз. "
        "Ведите машину. Ведите. Себя. Почему вы себя так ведёте?"
    )
    passage = get_pipeline("ru").match_passage(text)
    matches = {
        (text[m.source_start : m.source_end], m.candidate.lemma.replace("\u0301", ""))
        for m in passage.matches
        if m.end > m.start + 1
    }
    expected = {
        ("Веди́те себя", "вести себя"),
        ("себя ведешь", "вести себя"),
        ("взяла себя в руки", "взять себя в руки"),
        ("вышел из себя", "выйти из себя"),
        ("дали знать", "дать знать"),
        ("не спускал глаз", "не спускать глаз"),
    }
    assert expected <= matches, expected - matches
    assert {pair for pair in matches if pair[1] == "вести себя"} == {
        ("Веди́те себя", "вести себя"),
        ("себя ведешь", "вести себя"),
    }


def main():
    check_verb_phrases()
    text = PASSAGES.read_text(encoding="utf-8")
    passage = get_pipeline("ru").process(text)
    assert "".join(t.surface for t in passage.tokens) == text
    words = [t for t in passage.tokens if t.is_word]
    missing = [t.surface for t in words if t.is_oov]
    ambiguous = [t.surface for t in words if t.is_ambiguous]
    with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
        count, undefined = conn.execute(
            """SELECT count(*), count(*) FILTER (WHERE coalesce(trim(gloss_default),'')='')
               FROM lemmas WHERE language='ru'"""
        ).fetchone()
        forms = conn.execute(
            """SELECT count(*) FROM lemma_forms f JOIN lemmas l ON l.id=f.lemma_id
               WHERE l.language='ru' AND f.quarantined_at IS NULL"""
        ).fetchone()[0]
    hits = len(words) - len(missing)
    print(f"{count} lemmas, {forms} forms, {undefined} missing definitions")
    print(f"{hits}/{len(words)} recognized ({hits / len(words):.2%})")
    print(f"{len(ambiguous)} ambiguous", ambiguous)
    print(f"{len(missing)} unparsed", missing)
    for word in words:
        print(word.surface, [f"{c.lemma} ({c.pos})" for c in word.candidates])
    for form, root in EXPECTED.items():
        assert any(
            c.lemma.replace("\u0301", "") == root
            for word in words
            if word.surface.lower() == form
            for c in word.candidates
        ), (form, root)


if __name__ == "__main__":
    main()
