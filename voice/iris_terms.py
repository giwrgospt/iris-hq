"""Restore English technical terms that Greek ASR writes phonetically in Greek letters.

Greek models hear "terminal", "model", "commit" correctly but spell them "τέρμαναλ", "μόντελ",
"καμίτ". Each Greek word (and pairs of words, for splits like "τέρομα ναλ") is reduced to a
phonetic key and compared with the keys of known spellings. Only close matches of words of
reasonable length are replaced, so ordinary Greek words are left alone.

Extend or override the list in english_terms.json next to this file:
    {"Kubernetes": ["κουμπερνέτις"], "model": []}      # [] removes a built-in term
"""
from __future__ import annotations

import json
import re
import unicodedata
from difflib import SequenceMatcher
from pathlib import Path

TERMS_PATH = Path(__file__).resolve().parent / "english_terms.json"

# English term -> Greek phonetic spellings (one is enough; similar variants match fuzzily).
BUILTIN: dict[str, list[str]] = {
    "terminal": ["τέρμιναλ", "τέρμαναλ"], "model": ["μόντελ"], "models": ["μόντελς"],
    "commit": ["κόμιτ", "καμίτ"], "push": ["πους"], "pull": ["πουλ"], "GitHub": ["γκίτχαμπ", "γκιτχάμπ"],
    "git": ["γκιτ"], "branch": ["μπράντς"], "merge": ["μερτζ"], "test": ["τεστ"], "tests": ["τεστς"],
    "project": ["πρότζεκτ"], "projects": ["πρότζεκτς"], "session": ["σέσιον"], "server": ["σέρβερ"],
    "script": ["σκριπτ"], "Python": ["πάιθον"], "token": ["τόκεν"], "tokens": ["τόκενς"],
    "log": ["λογκ"], "logs": ["λογκς"], "restart": ["ρίσταρτ"], "subagent": ["σαμπέιτζεντ"],
    "subagents": ["σαμπέιτζεντς"], "agent": ["έιτζεντ"], "agents": ["έιτζεντς"], "Whisper": ["γουίσπερ"],
    "Parakeet": ["πάρακιτ"], "deploy": ["ντιπλόι"], "build": ["μπιλντ"], "debug": ["ντιμπάγκ"],
    "bug": ["μπαγκ"], "file": ["φάιλ"], "folder": ["φόλντερ"], "workspace": ["γουόρκσπεις"],
    "prompt": ["πρόμπτ"], "browser": ["μπράουζερ"], "extension": ["εξτένσιον"], "extensions": ["εξτένσιονς"],
    "update": ["απντέιτ"], "install": ["ινστόλ"], "settings": ["σέτινγκς"], "online": ["ονλάιν"],
    "offline": ["οφλάιν"], "frontend": ["φροντέντ"], "backend": ["μπάκεντ"], "database": ["ντέιταμπεϊς"],
    "TypeScript": ["τάιπσκριπτ"], "JavaScript": ["τζαβασκριπτ"], "Electron": ["ιλέκτρον"],
    "Tabby": ["τάμπι"], "Iris HQ": ["άιρις έιτς κιου"],
    # AI models and providers
    "Claude": ["κλοντ", "κλόουντ"], "Claude Opus": ["κλόντοπους", "κλοντόπους"], "Opus": ["όπους"],
    "Sonnet": ["σόνετ"], "Haiku": ["χάικου"], "Gemini": ["τζέμινι"], "Nemotron": ["νεμοτρόν"],
    "Mistral": ["μίστραλ"], "DeepSeek": ["ντιπσίκ"], "OpenRouter": ["όπενρουτερ"], "Anthropic": ["άνθρωπικ"],
    "OpenAI": ["όπεναϊ"], "Codex": ["κόντεξ"],
    # keys (Iris HQ presses them instead of typing the word)
    "Enter": ["έντερ"], "Escape": ["εσκέιπ", "εσκέι"], "Tab": ["ταμπ"], "Backspace": ["μπάκσπεις"],
}
# Too short or too close to real Greek words for fuzzy matching: exact spellings only.
EXACT: dict[str, str] = {"πάι": "Pi", "πι": "Pi", "τζιπιτι": "GPT", "τζιπιτί": "GPT", "ενβιντια": "NVIDIA", "ενβιδια": "NVIDIA"}
# After "Claude" the next word is a model family even when it sounds like a Greek word ("όπως", "σόνε").
CLAUDE_FAMILY = {"Opus": "οπους", "Sonnet": "σονετ", "Haiku": "χαικου"}
# A word right before a number is often a model name ("σόνε τέσσερα" -> "Sonnet 4").
MODEL_NAMES = {"Opus": "όπους", "Sonnet": "σόνετ", "Haiku": "χάικου", "Gemini": "τζέμινι", "Claude": "κλοντ",
               "Nemotron": "νεμοτρόν", "Mistral": "μίστραλ", "Qwen": "κουέν", "GPT": "τζιπιτί"}
NUMBERS = {"μηδέν": "0", "ένα": "1", "δύο": "2", "δυο": "2", "τρία": "3", "τέσσερα": "4", "πέντε": "5", "έξι": "6",
           "επτά": "7", "εφτά": "7", "οκτώ": "8", "οχτώ": "8", "εννιά": "9", "εννέα": "9", "δέκα": "10",
           "zero": "0", "one": "1", "two": "2", "three": "3", "four": "4", "five": "5", "six": "6",
           "seven": "7", "eight": "8", "nine": "9", "ten": "10"}
_NUM_KEYS = {"".join(c for c in __import__("unicodedata").normalize("NFD", k) if not __import__("unicodedata").combining(c)): v
             for k, v in NUMBERS.items()}

_DIGRAPHS = [("ει", "ι"), ("οι", "ι"), ("υι", "ι"), ("αι", "ε"), ("ου", "u"), ("γκ", "g"), ("γγ", "g"),
             ("μπ", "b"), ("ντ", "d"), ("τζ", "j"), ("τσ", "c"), ("κσ", "ξ"), ("πσ", "ψ")]
_SINGLE = str.maketrans({"ω": "ο", "η": "ι", "υ": "ι", "ς": "σ", "θ": "τ", "δ": "d"})
_WORD = re.compile(r"[\u0370-\u03ff\u1f00-\u1fff]+")


def phonetic(word: str) -> str:
    w = "".join(c for c in unicodedata.normalize("NFD", word.lower()) if not unicodedata.combining(c))
    for a, b in _DIGRAPHS:
        w = w.replace(a, b)
    w = w.translate(_SINGLE)
    return re.sub(r"(.)\1+", r"\1", w)  # doubled letters sound single


def _load() -> list[tuple[str, str]]:
    terms = {k: list(v) for k, v in BUILTIN.items()}
    try:
        extra = json.loads(TERMS_PATH.read_text(encoding="utf-8")) if TERMS_PATH.exists() else {}
        for term, spellings in (extra.items() if isinstance(extra, dict) else []):
            if isinstance(spellings, list):
                terms[str(term)] = [str(s) for s in spellings]
    except (OSError, ValueError):
        pass  # a broken user file must never break recognition
    return [(phonetic(s), term) for term, spellings in terms.items() for s in spellings]


_KEYS: list[tuple[str, str]] | None = None


_VOWELS = set("αειοuι")


def _match(word: str, threshold: float = 0.84) -> str | None:
    global _KEYS
    exact = EXACT.get("".join(c for c in unicodedata.normalize("NFD", word.lower()) if not unicodedata.combining(c)))
    if exact:
        return exact
    key = phonetic(word)
    if len(key) < 4:
        return None
    if _KEYS is None:
        _KEYS = _load()
    best, score = None, 0.0
    for k, term in _KEYS:
        if abs(len(k) - len(key)) > 3:
            continue
        # English terms spelled in Greek end in a consonant (μόντελ, κόμιτ); a Greek word ending in a
        # vowel (μοντέλο, πρώτα, Παρασκευή) is a real Greek word, not a mangled English term.
        if key[-1] in _VOWELS and k[-1] not in _VOWELS:
            continue
        r = SequenceMatcher(None, key, k).ratio()
        if r > score:
            best, score = term, r
    return best if score >= threshold else None


def _family(word: str) -> str | None:
    key = phonetic(word)
    best = max(CLAUDE_FAMILY, key=lambda k: SequenceMatcher(None, key, phonetic(CLAUDE_FAMILY[k])).ratio())
    return best if SequenceMatcher(None, key, phonetic(CLAUDE_FAMILY[best])).ratio() >= 0.6 else None


def _number(word: str) -> str | None:
    w = "".join(c for c in unicodedata.normalize("NFD", word.lower()) if not unicodedata.combining(c))
    return _NUM_KEYS.get(w)  # keys are accent-free; English number words are already lower-case


def _model_before_number(m: re.Match) -> str:
    word, num = m[1], m[2]
    key = phonetic(word)
    best = max(MODEL_NAMES, key=lambda k: SequenceMatcher(None, key, phonetic(MODEL_NAMES[k])).ratio())
    if SequenceMatcher(None, key, phonetic(MODEL_NAMES[best])).ratio() < 0.75:
        return m[0]
    return f"{best} {_number(num) or num}"


def restore_english_terms(text: str) -> str:
    text = _restore(text)
    # "Claude όπως" / "Claude σόνε" -> "Claude Opus" / "Claude Sonnet"
    text = re.sub(r"\bClaude\s+([\u0370-\u03ff\u1f00-\u1fff]+)", lambda m: f"Claude {_family(m[1]) or m[1]}", text)
    # "σόνε τέσσερα" / "Sonnet τέσσερα" -> "Sonnet 4": a word followed by a number is checked against model
    # names (every word with its neighbour, so pairs are not skipped); the number becomes a digit.
    tokens = list(re.finditer(r"[\u0370-\u03ff\u1f00-\u1fffA-Za-z]+|\d+", text))
    out, last = [], 0
    for a, b in zip(tokens, tokens[1:]):
        if text[a.end():b.start()].strip() or not (b[0].isdigit() or _number(b[0])):
            continue
        name = a[0] if a[0] in MODEL_NAMES else None
        if name is None and not a[0].isascii():
            key = phonetic(a[0])
            best = max(MODEL_NAMES, key=lambda k: SequenceMatcher(None, key, phonetic(MODEL_NAMES[k])).ratio())
            name = best if SequenceMatcher(None, key, phonetic(MODEL_NAMES[best])).ratio() >= 0.75 else None
        if name and a.start() >= last:
            out.append(text[last:a.start()] + name + text[a.end():b.start()] + (_number(b[0]) or b[0]))
            last = b.end()
    out.append(text[last:])
    text = "".join(out)
    # "5 πέντε" -> "5-5": a number word right after a digit continues a version (the Greek model writes "5-5").
    pattern = re.compile(r"(\d)\s+([\u0370-\u03ff\u1f00-\u1fffA-Za-z]+)")
    return pattern.sub(lambda m: f"{m[1]}-{_number(m[2])}" if _number(m[2]) else m[0], text)


def _restore(text: str) -> str:
    words = list(_WORD.finditer(text))
    out, last, i = [], 0, 0
    while i < len(words):
        m = words[i]
        term = None
        # Try a split pair first ("τέρομα ναλ" -> terminal) when only spaces separate the words.
        nxt = words[i + 1] if i + 1 < len(words) else None
        if nxt and text[m.end():nxt.start()].strip() == "" and len(m.group()) >= 3 and len(nxt.group()) >= 3:
            pair = _match(m.group() + nxt.group(), threshold=0.88)
            if pair and not _match(m.group()) and not _match(nxt.group()):
                out.append(text[last:m.start()] + pair)
                last, i = nxt.end(), i + 2
                continue
        term = _match(m.group())
        if term:
            out.append(text[last:m.start()] + term)
            last = m.end()
        i += 1
    out.append(text[last:])
    return "".join(out)


# ---- choosing between the Greek model and the multilingual model --------------------------------
# Common English words (plus the technical terms above) used to tell real English speech from the
# multilingual model writing Greek speech in Latin letters ("Yeshua Iris", "Minä niks tosimataria").
_ENGLISH = set("""
a an the and or but not no yes to of in on at for from with by as is are was were be been am do does did
have has had will would can could should may might must shall i you he she it we they me him her us them my
your his its our their this that these those what which who whom whose when where why how all any each every
some many much more most other another such only own same so than too very just also again then there here
now up down out off over under into onto about after before above below between through during without
open close start stop run go get set make take give show tell say use find try call ask need want let put
keep turn switch change add remove delete create write read save load check fix test tests build install
update upgrade restart reset clear copy paste move rename list send push pull commit merge branch deploy
please press type select scroll next previous back new old first last one two three four five six seven
eight nine ten zero hundred thousand file files folder folders project projects terminal model models
session server script code app window tab enter escape backspace space key keys line lines page error errors
log logs message messages task tasks agent agents subagent subagents settings version mode voice text word
words name names it's don't can't what's let's i'm ok okay hello hi thanks thank good great fine done ready
yes stop wait cancel continue repeat again help today time
""".split())
# Function words alone ("Ah, it is." = Greek "Ίρις") are not evidence of English speech.
_FUNCTION = set("""
a an the and or but not to of in on at for from with by as is are was were be been am do does did it its
this that these those i you he she we they me him her us them my your his our their so than too then there
here it's i'm
""".split())
_LATIN_ONLY = re.compile(r"^[A-Za-z0-9\s.,;:!?'\"()\-+/]+$")


def is_english(text: str) -> bool:
    """True if text looks like real English (not another language or Greek written in Latin letters)."""
    t = text.strip()
    if not t or not _LATIN_ONLY.match(t):
        return False  # empty, Greek, or diacritics (í, ć, ä) that English does not use
    known = unknown = common = content = 0
    tech = {k.lower() for k in BUILTIN} | {w.lower() for k in BUILTIN for w in k.split()}
    for raw in re.findall(r"[A-Za-z']+", t):
        w = raw.lower()
        if w in _ENGLISH or w in tech:
            known += 1
            common += w in _ENGLISH
            content += w not in _FUNCTION
        elif not raw[0].isupper():
            unknown += 1  # capitalised unknown words (Claude, GitHub) are names: neutral
    # At least one ordinary English word: names alone ("Yeshua Iris") are Greek speech in Latin letters.
    return common >= 1 and content >= 1 and known / (known + unknown) >= 0.7


def choose_transcript(greek: str, multilingual: str) -> str:
    """Greek model by default; the multilingual model only when the speech was clearly English."""
    return multilingual.strip() if is_english(multilingual) else greek
