from functools import cached_property
from itertools import groupby

import hashlib
import json
import re
from pathlib import Path

from parhiba_dictionary.matching import matching_prefixes

from .morphology import excluded_forms
from .phrase_forms import phrase_verb_inflections, reading_forms, verb_frames
from .text import normalize, tokenize_form
from .spelling import nukta_key, omitted_nukta_match, OMITTED_NUKTA
from .entry_groups import apply_groups
from .headwords import alternative_headwords

SEED = Path(__file__).parent / "data" / "seed.json"
VALID_POS = {"NOUN", "VERB", "ADJ", "ADV", "PRON", "ADP", "PART", "CCONJ",
             "SCONJ", "DET", "NUM", "PROPN", "INTJ", "AUX", "VBASE", "ONOM"}
POSSESSIVE_PRONOUNS = frozenset(
    "मेरे तेरे हमारे तुम्हारे आपके अपने इसके उसके इनके उनके किसके किनके जिसके जिनके सबके".split()
)


def lexical_id(lemma: str, pos: str) -> str:
    value = "hi\0" + normalize(lemma.strip()) + "\0" + pos
    return "hi_" + hashlib.sha256(value.encode()).hexdigest()[:24]


class Lexicon:
    def __init__(self, paths=None, *, documents=None):
        self.entries = {}
        self.trie = {}
        self.spelling_tokens = {}
        self.documents = []
        if documents is None:
            documents = [json.loads(Path(path).read_text(encoding="utf-8"))
                         for path in ([SEED] if paths is None else paths)]
        for document in documents:
            self.documents.append(document)
            for raw in document["entries"]:
                entry = dict(raw)
                entry["lemma"] = normalize(entry["lemma"].strip())
                if not entry["lemma"] or entry["pos"] not in VALID_POS:
                    raise ValueError(f"Invalid lexical entry: {entry}")
                entry.setdefault("source", document.get("source", "unspecified"))
                entry.setdefault("review_status", "provisional")
                # Stored dictionary entries can share a spelling and part of speech.
                # Source files use the spelling-based ID to apply their overrides.
                entry["id"] = entry.pop("dictionary_id", None) or lexical_id(entry["lemma"], entry["pos"])
                if 'alternative_headwords' in entry:
                    entry['alternative_headwords'] = alternative_headwords(entry)
                # Additional files are complete, explicit overrides of matching entries.
                self.entries[entry["id"]] = entry
            for key in document.get('deleted_entries', []):
                self.entries.pop(key, None)
        apply_groups(self)
        self.verb_inflections = phrase_verb_inflections(self.entries.values())
        for entry in self.entries.values():
            for form, rules in reading_forms(entry, self.verb_inflections).items():
                words = tokenize_form(form)
                if not words or any(t.kind not in {"word", "foreign"} and t.surface not in {"-", "–"} for t in words):
                    raise ValueError(f"Unsupported lexical form: {form}")
                node = self.trie
                for token in words:
                    node = node.setdefault(token.normalized, {})
                    folded = nukta_key(token.normalized)
                    if folded != token.normalized:
                        self.spelling_tokens.setdefault(folded, set()).add(token.normalized)
                node.setdefault(None, {})[entry["id"]] = sorted(rules)
        # Cache the hash prefix so a small local override need not serialize the
        # entire imported dictionary again. Bytes match the original JSON hash.
        self._document_hash = hashlib.sha256(b"[")
        for index, document in enumerate(self.documents):
            if index:
                self._document_hash.update(b", ")
            self._document_hash.update(json.dumps(document, ensure_ascii=False, sort_keys=True).encode())
        self._finish_fingerprint()

    def _finish_fingerprint(self):
        digest = self._document_hash.copy()
        digest.update(b"]")
        self.fingerprint = digest.hexdigest()

    def extended(self, path):
        """Apply an override with copy-on-write trie paths; keep the base intact."""
        override = Lexicon([path])
        result = object.__new__(Lexicon)
        result.documents = self.documents + override.documents
        result.entries = {**self.entries, **override.entries}
        deleted = set(override.documents[0].get('deleted_entries', []))
        for key in deleted:
            result.entries.pop(key, None)
        apply_groups(result)
        result.verb_inflections = phrase_verb_inflections(result.entries.values())
        result.trie = self.trie
        # Immutable sets shared by older lexicons must not be changed by edits.
        # Removed words may remain in this small lookup index; matching still
        # requires a live trie branch, so deleted forms cannot be resurrected.
        result.spelling_tokens = self.spelling_tokens.copy()
        for folded, words in override.spelling_tokens.items():
            result.spelling_tokens[folded] = self.spelling_tokens.get(folded, set()) | words
        copies = {}

        def writable(node):
            # Copy each shared branch only once for this entire override. The
            # root can contain tens of thousands of forms; copying it for every
            # changed form makes a small dictionary edit unnecessarily expensive.
            key = id(node)
            if key not in copies:
                updated = dict(node)
                copies[key] = (node, updated)
                copies[id(updated)] = (updated, updated)
            return copies[key][1]

        def replace(node, words, key, rules, depth=0):
            updated = writable(node)
            if depth == len(words):
                leaves = writable(updated.get(None, {}))
                if rules is None:
                    leaves.pop(key, None)
                else:
                    leaves[key] = sorted(rules)
                if leaves:
                    updated[None] = leaves
                else:
                    updated.pop(None, None)
            else:
                word = words[depth]
                branch = replace(updated.get(word, {}), words, key, rules, depth + 1)
                if branch:
                    updated[word] = branch
                else:
                    updated.pop(word, None)
            return updated

        # Combine equivalent normalized token paths exactly as __init__ does.
        def paths(entry, inflections):
            return {tuple(t.normalized for t in tokenize_form(form)): rules
                    for form, rules in reading_forms(entry, inflections).items()} if entry else {}

        keys = override.entries.keys() | deleted
        changed_verbs = {verb for verb in self.verb_inflections.keys() | result.verb_inflections.keys()
                         if self.verb_inflections.get(verb) != result.verb_inflections.get(verb)}
        if changed_verbs:
            # Changing a standalone verb also changes phrases that use its inflections.
            keys.update(key for key, entry in result.entries.items()
                        if any(verb in changed_verbs for _, verb in verb_frames(entry)))
        for key in keys:
            previous = paths(self.entries.get(key), self.verb_inflections)
            changed = paths(result.entries.get(key), result.verb_inflections)
            for words in previous.keys() | changed.keys():
                if previous.get(words) != changed.get(words):
                    result.trie = replace(result.trie, words, key, changed.get(words))
        result._document_hash = self._document_hash.copy()
        if self.documents:
            result._document_hash.update(b", ")
        result._document_hash.update(json.dumps(override.documents[0], ensure_ascii=False, sort_keys=True).encode())
        result._finish_fingerprint()
        return result

    @cached_property
    def dotted_forms(self):
        # Only a complete dictionary reading can join the printed letters into one word.
        # Longer spellings take priority when an entry is a prefix of another.
        words = sorted((word for word, node in self.trie.items() if word.endswith(".") and None in node),
                       key=len, reverse=True)
        if not words:
            return None
        return re.compile("|".join(re.escape(word).replace(r"\ ", r"[ \t\u00a0]+") for word in words))

    def matches(self, text, tokens, start):
        previous = tokens[start - 1] if start else None
        if not (previous and previous.normalized in POSSESSIVE_PRONOUNS
                and previous.sentence == tokens[start].sentence
                and text[previous.end:tokens[start].start].isspace()):
            yield from self._matches(self.trie, text, tokens, start)
            return

        # The pronoun supplies के but keeps its own entry. Start the clickable
        # span at the following word and prefer this reading over a bare homograph.
        seen = set()
        # Older entries can also list the full pronoun phrase as an explicit form.
        for prefix in ("के", previous.normalized):
            branch = self.trie.get(prefix)
            if branch:
                for end, entry, rules in self._matches(branch, text, tokens, start, after_possessive=True):
                    key = (end, entry["id"])
                    if key not in seen:
                        seen.add(key)
                        yield end, entry, rules
        for end, entry, rules in self._matches(self.trie, text, tokens, start):
            if (end, entry["id"]) not in seen:
                yield end, entry, rules

    def _matches(self, trie, text, tokens, start, *, after_possessive=False):
        def spellings():
            for end in range(start, len(tokens)):
                token = tokens[end]
                if (token.kind != "word" and token.surface not in {"-", "–"}) or token.sentence != tokens[start].sentence:
                    break
                if end > start:
                    previous = tokens[end - 1]
                    gap = text[previous.end:token.start]
                    if gap and not gap.isspace():
                        break
                    if not gap and previous.kind == token.kind == "word":
                        break
                yield end, token.normalized

        def alternatives(observed):
            return [word for word in sorted(self.spelling_tokens.get(nukta_key(observed), ()))
                    if omitted_nukta_match(observed, word)]

        paths = matching_prefixes(trie, spellings(), alternatives)
        for end, routes in groupby(paths, key=lambda route: route[0]):
            exact, inferred = {}, {}
            for _, entries, path in routes:
                for entry_id, rules in entries.items():
                    evidence = (inferred if path else exact).setdefault(entry_id, set())
                    evidence.update(rules)
                    if path:
                        evidence.update({OMITTED_NUKTA, 'spelling:matched-form:' + ' '.join(path)})
            for entry_id in sorted(exact.keys() | inferred.keys()):
                entry = self.entries[entry_id]
                if after_possessive and not entry.get("after_possessive_pronoun"):
                    continue
                if (not after_possessive and entry.get("after_possessive_pronoun") and end > start
                        and tokens[start].normalized in POSSESSIVE_PRONOUNS
                        and text[tokens[start].end:tokens[start + 1].start].isspace()):
                    # This explicit form is emitted at the following word instead.
                    continue
                if entry.get('excluded_forms'):
                    surface = normalize(' '.join(text[tokens[start].start:tokens[end].end].split()))
                    excluded = excluded_forms(entry)
                    if surface in excluded or (after_possessive and
                            (f"के {surface}" in excluded or f"{tokens[start - 1].normalized} {surface}" in excluded)):
                        continue
                rules = exact[entry_id] if entry_id in exact else inferred[entry_id]
                if after_possessive:
                    rules.add("phrase:after-possessive-pronoun")
                yield end, entry, sorted(rules)
