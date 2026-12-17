"""Prepare public dictionary downloads. Keep the original rows for import review."""

import csv
import json
import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parents[1] / "data/dictionaries/kaikki-russian"
BASE = "https://worker.togetherdb.com"
PUBLIC = BASE + "/connections/fwoedz5fvtwvq03v/databases/openrussian_public/tables/"
TABLES = ("words", "translations", "nouns", "verbs", "words_forms", "words_rels")


def fetch(folder):
    for name in TABLES:
        path = folder / (name + ".csv")
        export = subprocess.check_output(
            [
                "curl",
                "-fsSL",
                "-X",
                "POST",
                PUBLIC + name + "/export?expand=false&filter=&separator=%2C",
            ]
        )
        key = json.loads(export)["result"]["exportKey"]
        subprocess.run(
            ["curl", "-fsSL", "--retry", "3", BASE + "/exports/" + key, "-o", str(path) + ".tmp"],
            check=True,
        )
        os.replace(str(path) + ".tmp", path)


def openrussian(folder):
    def records(name):
        with (folder / (name + ".csv")).open(encoding="utf-8-sig", newline="") as f:
            yield from csv.DictReader(f)

    words = {}
    for row in records("words"):
        if row["disabled"] != "0":
            continue
        words[row["id"]] = {
            "id": row["id"],
            "word": row["bare"],
            "pos": row["type"],
            "accented": row["accented"],
            "rank": row["rank"],
            "meanings": [],
            "forms": {},
            "related": [],
        }
    for row in records("translations"):
        word = words.get(row["word_id"])
        if word and row["lang"] == "en" and row["tl"].strip():
            word["meanings"].append([int(row["position"] or 0), row["tl"].strip(), row["id"]])
    for name in ("nouns", "verbs"):
        for row in records(name):
            word = words.get(row["word_id"])
            if word:
                word.update(row)
    for row in records("words_rels"):
        word = words.get(row["word_id"])
        if word:
            word["related"].append([row["relation"], row["rel_word_id"]])
    for row in records("words_forms"):
        word = words.get(row["word_id"])
        if word and row["form_type"].startswith(("ru_verb_", "ru_adj_", "ru_noun_")):
            form = row["form"].strip().replace("'", "\u0301")
            if form.replace("\u0301", "") == row["form_bare"].strip():
                word["forms"].setdefault(form, row["id"])
    for word in words.values():
        word["meanings"].sort()
        yield word


def russian_rows():
    # Nested translations in other languages can also carry a Russian language code.
    for line in sys.stdin.buffer:
        if b'"ru"' in line and json.loads(line).get("lang_code") == "ru":
            sys.stdout.buffer.write(line)


if __name__ == "__main__":
    if sys.argv[1] == "kaikki":
        russian_rows()
    elif sys.argv[1] == "openrussian":
        folder = HERE / "raw_openrussian"
        folder.mkdir(parents=True, exist_ok=True)
        if len(sys.argv) > 2:
            folder = Path(sys.argv[2])
        else:
            fetch(folder)
        path = HERE / "raw_openrussian.jsonl"
        with path.with_suffix(".tmp").open("w", encoding="utf-8") as dest:
            for word in openrussian(folder):
                print(json.dumps(word, ensure_ascii=False), file=dest)
        os.replace(path.with_suffix(".tmp"), path)
