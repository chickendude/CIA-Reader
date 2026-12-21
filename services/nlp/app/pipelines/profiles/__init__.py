"""Select the spelling and tokenization rules used by the shared dictionary pipeline."""

from .base import DictionaryProfile
from .russian import RussianProfile

_DEFAULT = DictionaryProfile()
_PROFILES = {"ru": RussianProfile()}


def dictionary_profile(language: str) -> DictionaryProfile:
    return _PROFILES.get(language, _DEFAULT)
