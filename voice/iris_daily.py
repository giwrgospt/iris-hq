"""Bounded local daily commands. No eval, shell, network or model dependencies."""
import ast
from contextlib import closing
from dataclasses import dataclass
from datetime import datetime, timedelta
import math
from pathlib import Path
import re
import sqlite3
import time
import unicodedata


def normalize(text):
    return ' '.join(''.join(c for c in unicodedata.normalize('NFD', text.lower())
                           if unicodedata.category(c) != 'Mn').replace('ς', 'σ').split()).strip(' .?!;')


ONES = {'μηδεν': 0, 'ενα': 1, 'μια': 1, 'δυο': 2, 'τρια': 3, 'τεσσερα': 4,
        'πεντε': 5, 'εξι': 6, 'επτα': 7, 'εφτα': 7, 'οκτω': 8, 'οχτω': 8, 'εννεα': 9}
NUMBERS = {**ONES, 'δεκα': 10, 'εντεκα': 11, 'δωδεκα': 12, 'δεκατρια': 13,
           'δεκατεσσερα': 14, 'δεκαπεντε': 15, 'δεκαεξι': 16, 'δεκαεπτα': 17,
           'δεκαοκτω': 18, 'δεκαεννεα': 19}
for word, number in [('εικοσι', 20), ('τριαντα', 30), ('σαραντα', 40), ('πενηντα', 50),
                     ('εξηντα', 60), ('εβδομηντα', 70), ('ογδοντα', 80), ('ενενηντα', 90)]:
    NUMBERS[word] = number
    NUMBERS.update({word + ' ' + unit: number + value for unit, value in ONES.items() if value})
NUMBER_PATTERN = re.compile(r'(?<!\w)(' + '|'.join(re.escape(k) for k in sorted(NUMBERS, key=len, reverse=True)) + r')(?!\w)')


def numbers(text):
    return NUMBER_PATTERN.sub(lambda m: str(NUMBERS[m[0]]), text).replace(',', '.')


def calculate(expression):
    if len(expression) > 120:
        raise ValueError('Πολύ μεγάλη πράξη.')
    expression = numbers(expression)
    for word, symbol in [('δια', '/'), ('επι', '*'), ('συν', '+'), ('μειον', '-')]:
        expression = re.sub(r'\b' + word + r'\b', symbol, expression)
    if not re.fullmatch(r'[\d\s.+*/()\-]+', expression):
        raise ValueError('Χρησιμοποίησε αριθμούς, συν, μείον, επί ή διά.')
    try:
        tree = ast.parse(expression, mode='eval')
        if len(list(ast.walk(tree))) > 64:
            raise ValueError('Πολύ μεγάλη πράξη.')
        def visit(node):
            if isinstance(node, ast.Constant) and type(node.value) in (int, float):
                value = node.value
            elif isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.UAdd, ast.USub)):
                value = visit(node.operand) * (-1 if isinstance(node.op, ast.USub) else 1)
            elif isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Add, ast.Sub, ast.Mult, ast.Div)):
                a, b = visit(node.left), visit(node.right)
                if isinstance(node.op, ast.Add): value = a+b
                elif isinstance(node.op, ast.Sub): value = a-b
                elif isinstance(node.op, ast.Mult): value = a*b
                else: value = a/b
            else:
                raise ValueError('Υποστηρίζονται μόνο οι τέσσερις βασικές πράξεις.')
            if not math.isfinite(value) or abs(value) > 1e12:
                raise ValueError('Το αποτέλεσμα είναι έξω από τα υποστηριζόμενα όρια.')
            return value
        return visit(tree.body)
    except (SyntaxError, ZeroDivisionError, OverflowError) as exc:
        raise ValueError('Η πράξη δεν είναι έγκυρη ή περιέχει διαίρεση με το μηδέν.') from exc


UNITS = {}
for category, definitions in {
    'length': [(1, ['μετρο', 'μετρα']), (1000, ['χιλιομετρο', 'χιλιομετρα']), (.01, ['εκατοστο', 'εκατοστα'])],
    'mass': [(1, ['γραμμαριο', 'γραμμαρια']), (1000, ['κιλο', 'κιλα', 'κιλογραμμα', 'κιλογραμμο'])],
    'volume': [(1, ['λιτρο', 'λιτρα']), (.001, ['μιλιλιτρο', 'μιλιλιτρα'])],
    'time': [(1, ['δευτερολεπτο', 'δευτερολεπτα']), (60, ['λεπτο', 'λεπτα']), (3600, ['ωρα', 'ωρεσ'])],
}.items():
    for scale, names in definitions:
        for name in names: UNITS[name] = (category, scale)


@dataclass(frozen=True)
class Reminder:
    due: int  # POSIX timestamp resolved from the local wall clock at creation
    text: str

    def __str__(self):
        return f'{datetime.fromtimestamp(self.due):%d/%m/%Y %H:%M} · {self.text}'


def parse_reminder(raw, now=None):
    prefix = re.match(r'^θ[ύυ]μισ[εέ]\s+μου\b', raw, re.I)
    if not prefix:
        return None
    hint = ('clarify', 'Πες π.χ. «θύμισέ μου αύριο στις δέκα να πάρω τηλέφωνο», με μελλοντική ώρα σε 24ωρη μορφή.')
    parts = re.split(r'\s+(?=να\s+)', raw[prefix.end():].strip(), maxsplit=1, flags=re.I)
    if len(parts) != 2 or not 1 <= len(parts[1]) <= 2000:
        return hint
    schedule = re.fullmatch(r'(σημερα|αυριο) στισ (\d{1,2})(?::(\d{2}))?', numbers(normalize(parts[0])))
    if not schedule:
        return hint
    hour, minute = int(schedule[2]), int(schedule[3] or 0)
    if hour > 23 or minute > 59:
        return hint
    now = now or datetime.now()
    wall = (now + timedelta(days=int(schedule[1] == 'αυριο'))).replace(hour=hour, minute=minute, second=0, microsecond=0)
    due = int(wall.timestamp())
    if due <= now.timestamp() or datetime.fromtimestamp(due) != wall:
        return hint
    return 'reminder', Reminder(due, parts[1])


# ---- everyday commands in natural speech ---------------------------------------------------------
# parse_daily below accepts only exact phrases ("βάλε χρονόμετρο ..."). Natural speech such as
# "βάλε τάιμερ 25 λεπτά", "θύμισέ μου σε 10 λεπτά να ..." or "σημείωσε ότι ..." is handled here first.

def fold(text):
    """Lower-case, accent-free, final sigma folded, ONE char per input char (so slices line up with raw)."""
    out = []
    for c in text:
        base = ''.join(x for x in unicodedata.normalize('NFD', c.lower()) if unicodedata.category(x) != 'Mn')
        out.append((base or ' ')[0].replace('ς', 'σ'))
    return ''.join(out)


def fmt_duration(seconds):
    h, rest = divmod(int(seconds), 3600)
    m, s = divmod(rest, 60)
    parts = []
    if h: parts.append('1 ώρα' if h == 1 else f'{h} ώρες')
    if m: parts.append('1 λεπτό' if m == 1 else f'{m} λεπτά')
    if s: parts.append('1 δευτερόλεπτο' if s == 1 else f'{s} δευτερόλεπτα')
    return ' και '.join(parts) or '0 δευτερόλεπτα'


_UNIT = [(r'(?:δευτερολεπτ\w*|sec\w*|second\w*)', 1), (r'(?:λεπτ\w*|min\w*|minute\w*)', 60), (r'(?:ωρ\w*|hour\w*)', 3600)]
_EN_NUM = {'one': '1', 'a': '1', 'an': '1', 'two': '2', 'three': '3', 'four': '4', 'five': '5', 'six': '6', 'seven': '7',
           'eight': '8', 'nine': '9', 'ten': '10', 'fifteen': '15', 'twenty': '20', 'thirty': '30', 'forty': '40',
           'forty five': '45', 'sixty': '60', 'ninety': '90'}


def parse_duration(text):
    """Seconds in a spoken duration ("25 λεπτά", "μιάμιση ώρα", "1 ώρα και 20 λεπτά", "half an hour"), or None."""
    s = numbers(normalize(text))
    for word, num in sorted(_EN_NUM.items(), key=lambda kv: -len(kv[0])):
        s = re.sub(rf'\b{word}\b', num, s)
    special = {r'μιαμιση ωρα': 5400, r'μιση ωρα|half an? hour|1 half hour': 1800, r'(?:1 )?τεταρτο(?: τησ ωρασ)?|(?:a |1 )?quarter(?: of an hour)?': 900,
               r'3 τεταρτα': 2700}
    total, used = 0, False
    for pattern, seconds in special.items():
        if re.search(rf'(?<!\w)(?:{pattern})(?!\w)', s):
            s = re.sub(rf'(?<!\w)(?:{pattern})(?!\w)', ' ', s); total += seconds; used = True
    # "2 ωρεσ και μιση" / "2 και μιση ωρεσ"
    half = re.search(r'(\d+) (?:ωρ\w* )?και μιση(?: ωρ\w*)?', s)
    if half:
        total += int(half[1]) * 3600 + 1800; used = True; s = s.replace(half[0], ' ')
    for unit, scale in _UNIT:
        for m in re.finditer(rf'(\d+(?:\.\d+)?)\s*{unit}', s):
            total += float(m[1]) * scale; used = True
    if not used or not math.isfinite(total) or not 1 <= total <= 86400:
        return None
    return int(round(total))


def _clock(text, now):
    """Wall-clock time in "(σήμερα|αύριο) στις 9", "στις 18:30", "στις 7 και μισή", "at 7 pm" -> datetime."""
    s = numbers(normalize(text))
    m = re.search(r'(?:(σημερα|αυριο|tomorrow|today) )?(?:στισ|στη|at) (\d{1,2})(?:[:.](\d{2})| και (μιση|τεταρτο))?'
                  r'(?: (πμ|μμ|am|pm|το πρωι|το απογευμα|το βραδυ|το μεσημερι))?', s)
    if not m:
        return None
    hour = int(m[2]); minute = int(m[3]) if m[3] else (30 if m[4] == 'μιση' else 15 if m[4] == 'τεταρτο' else 0)
    if m[5] in {'μμ', 'pm', 'το απογευμα', 'το βραδυ'} and hour < 12: hour += 12
    if m[5] == 'το μεσημερι' and hour < 6: hour += 12
    if hour > 23 or minute > 59:
        return None
    day = now + timedelta(days=1) if m[1] in {'αυριο', 'tomorrow'} else now
    when = day.replace(hour=hour, minute=minute, second=0, microsecond=0)
    if when <= now and not m[1]:
        when += timedelta(days=1)  # "στις 7" when 7 has passed means tomorrow
    return when if when > now else None


_WAKE = re.compile(r'^(?:γεια σου |hey )?(?:ιρισ|αιρισ|αιρησ|αερισ|αερησ|iris)[,\s]+')
TIMER_WORD = r'(?:ταιμερ|ταημερ|χρονομετρ\w*|αντιστροφη μετρηση|timer)'


def when_text(when, now):
    day = 'σήμερα' if when.date() == now.date() else 'αύριο' if when.date() == (now + timedelta(days=1)).date() else f'{when:%d/%m}'
    return f'{day} στις {when:%H:%M}'


def parse_everyday(text, now=None):
    now = now or datetime.now()
    raw = ' '.join(unicodedata.normalize('NFC', text).split()).strip(' .!;?')
    key = fold(raw)
    wake = _WAKE.match(key)
    if wake:
        raw, key = raw[wake.end():], key[wake.end():]
    if not key:
        return None
    if re.match(r"(?:μην?|δεν|don['’]?t|do\s+not)\b", key):
        return None

    # timers
    if re.search(TIMER_WORD, key):
        if re.search(r'(?:ακυρωσε|σταματα|σβησε|κλεισε|cancel|stop)', key):
            return 'timer_cancel', ''
        if re.search(r'(?:ποσο|μενει|απομενει|remaining|left)', key):
            return 'timer_status', ''
        seconds = parse_duration(re.sub(TIMER_WORD, ' ', key))
        if seconds:
            return 'timer', str(seconds)
        if re.match(r'^(?:βαλε|ορισε|ξεκινα|κανε|set|start)\b', key) or re.fullmatch(TIMER_WORD, key):
            return 'clarify', 'Για πόση ώρα; Πες π.χ. «βάλε τάιμερ 25 λεπτά».'
        return 'timer_status', ''

    # alarm clock -> spoken reminder at that time
    if re.search(r'(?:ξυπνητηρι|alarm)', key):
        when = _clock(key, now)
        if when:
            return 'reminder', Reminder(int(when.timestamp()), 'Ξυπνητήρι')
        return 'clarify', 'Πες π.χ. «βάλε ξυπνητήρι στις 7» ή «αύριο στις 6 και μισή».'

    # reminders: "θύμισέ μου σε 10 λεπτά να ...", "υπενθύμισέ μου αύριο στις 9 να ...", "remind me in 5 minutes to ..."
    r = re.match(r'^(?:θυμισε|υπενθυμισε|θυμησε|remind)(?: μου| με| me)?\s+', key)
    if r:
        split = re.search(r'\s(?:να|οτι|πωσ|to|that)\s', key[r.end():])
        if not split:
            return 'clarify', 'Πες π.χ. «θύμισέ μου σε 10 λεπτά να πάρω τηλέφωνο».'
        when_part = key[r.end():r.end() + split.start()]
        what = raw[r.end() + split.end():].strip()
        if not 1 <= len(what) <= 2000:
            return 'clarify', 'Η υπενθύμιση χρειάζεται κείμενο έως 2000 χαρακτήρες.'
        rel = re.match(r'^(?:σε|μετα απο|in|after) (.+)$', when_part)
        if rel and parse_duration(rel[1]):
            return 'reminder', Reminder(int(now.timestamp()) + parse_duration(rel[1]), what)
        when = _clock(when_part, now)
        if when:
            return 'reminder', Reminder(int(when.timestamp()), what)
        return 'clarify', 'Πες πότε: «σε 10 λεπτά», «στις 18:30» ή «αύριο στις 9».'

    # notes
    n = re.match(r'^(?:σημειωσε|κρατα σημειωση|γραψε σημειωση|κρατα μια σημειωση|γραψε μια σημειωση|take a note|note)(?: οτι| that)?[:\s]+', key)
    if n and raw[n.end():].strip():
        content = raw[n.end():].strip()
        return ('note', content) if len(content) <= 2000 else ('clarify', 'Η σημείωση πρέπει να έχει έως 2000 χαρακτήρες.')
    if re.search(r'(?:διαβασε|δειξε|πεσ|read)(?: μου| me)? (?:την |τη |τισ |the )?(?:τελευταια |last )?(?:σημειωσ|note)', key):
        return 'note_show', ''

    # time / date
    if re.search(r'(?:τι ωρα|ωρα ειναι|ωρα εχουμε|what time)', key):
        return 'speak', time.strftime('Η ώρα είναι %H:%M.')
    if re.search(r'(?:τι μερα|ποια μερα|τι ημερομηνια|ποια ημερομηνια|ημερομηνια εχουμε|what day|the date)', key):
        days = ('Δευτέρα', 'Τρίτη', 'Τετάρτη', 'Πέμπτη', 'Παρασκευή', 'Σάββατο', 'Κυριακή')
        return 'speak', f'Σήμερα είναι {days[now.weekday()]}, {now:%d/%m/%Y}.'

    # volume
    if re.fullmatch(r'(?:κανε |βαλε )?(?:πιο δυνατα|δυναμωσε(?: την ενταση| τον ηχο)?|ανεβασε την ενταση|volume up|louder)', key):
        return 'volume', 'up'
    if re.fullmatch(r'(?:κανε |βαλε )?(?:πιο σιγα|χαμηλωσε(?: την ενταση| τον ηχο)?|κατεβασε την ενταση|volume down|quieter)', key):
        return 'volume', 'down'
    if re.fullmatch(r'(?:σιγαση|βαλε σιγαση|κλεισε τον ηχο|mute|unmute|ανοιξε τον ηχο)', key):
        return 'volume', 'mute'
    return None


def parse_daily(text):
    everyday = parse_everyday(text)
    if everyday is not None:
        return everyday
    raw = unicodedata.normalize('NFC', text).strip()
    note = re.fullmatch(r'(?:κρ[άα]τα|γρ[άα]ψε|αποθ[ήη]κευσε)(?: μου)?(?: μ[ίι]α)? σημε[ίι]ωση(?: [όο]τι)?[\s:]+(.+)', raw, re.I | re.S)
    if note:
        content = note[1].strip()
        return ('note', content) if len(content) <= 2000 else ('clarify', 'Η σημείωση πρέπει να έχει έως 2000 χαρακτήρες.')
    reminder = parse_reminder(raw)
    if reminder is not None:
        return reminder
    key = normalize(text)
    if key in {'δειξε την τελευταια σημειωση', 'δειξε μου την τελευταια σημειωση'}:
        return 'note_show', ''
    if key in {'ακυρωσε τα χρονομετρα', 'ακυρωσε ολα τα χρονομετρα'}:
        return 'timer_cancel', ''
    if key in {'ποσο μενει στο χρονομετρο', 'ποσα χρονομετρα εχω', 'δειξε τα χρονομετρα'}:
        return 'timer_status', ''
    for phrases, direction in [({'δυναμωσε', 'δυναμωσε την ενταση', 'ανεβασε την ενταση'}, 'up'),
                               ({'χαμηλωσε', 'χαμηλωσε την ενταση', 'κατεβασε την ενταση'}, 'down')]:
        if key in phrases: return 'volume', direction
    timer = re.fullmatch(r'(?:βαλε|ορισε|ξεκινα)(?: μου)?(?: ενα)? χρονομετρο(?: για)? (.+)', key)
    if timer:
        duration = re.fullmatch(r'(\d+(?:\.\d+)?) (δευτερολεπτα|δευτερολεπτο|λεπτα|λεπτο|ωρα|ωρεσ)', numbers(timer[1]))
        if duration:
            seconds = float(duration[1]) * UNITS[duration[2]][1]
            if math.isfinite(seconds) and seconds.is_integer() and 1 <= seconds <= 86400:
                return 'timer', str(int(seconds))
        return 'clarify', 'Πες χρονόμετρο με μία διάρκεια από 1 δευτερόλεπτο έως 24 ώρες, π.χ. βάλε χρονόμετρο πέντε λεπτά.'
    calculation = re.fullmatch(r'(?:υπολογισε|ποσο κανει) (.+)', key)
    if calculation:
        if not re.search(r'\d', numbers(calculation[1])):
            return None  # "πόσο κάνει το Claude Opus;" is a question for Pi, not arithmetic
        try: return 'speak', f'Το αποτέλεσμα είναι {calculate(calculation[1]):.10g}.'
        except ValueError as exc: return 'clarify', str(exc)
    conversion = re.fullmatch(r'(?:μετετρεψε|μετατρεψε|ποσα ειναι) (.+)', key)
    if conversion:
        parts = re.fullmatch(r'(\d+(?:\.\d+)?) (\w+) σε (\w+)', numbers(conversion[1]))
        if parts and parts[2] in UNITS and parts[3] in UNITS:
            source, dest = UNITS[parts[2]], UNITS[parts[3]]
            amount = float(parts[1])
            result = amount * source[1] / dest[1]
            if source[0] == dest[0] and math.isfinite(result) and 0 <= result <= 1e12:
                return 'speak', f'{amount:g} {parts[2]} είναι {result:.10g} {parts[3]}.'
        if not (parts and parts[2] in UNITS):
            return None  # "πόσα είναι τα tokens;" is not a unit conversion
        return 'clarify', 'Δοκίμασε: μετέτρεψε δύο κιλά σε γραμμάρια. Υποστηρίζονται μήκος, βάρος, όγκος και χρόνος, όχι νομίσματα.'
    return None


class PrivateStore:
    def __init__(self, root, name):
        self.root = Path(root).resolve()
        self.path = self.root / '.private' / name

    def checked_path(self):
        if not self.path.resolve().is_relative_to(self.root) or self.path.is_symlink():
            raise ValueError('Η βάση δεδομένων πρέπει να παραμένει μέσα στην εφαρμογή.')
        return self.path


class ReminderStore(PrivateStore):
    def __init__(self, root):
        super().__init__(root, 'reminders.sqlite3')

    def save(self, reminder):
        path = self.checked_path()
        path.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(path, timeout=2)) as db, db:
            db.execute('CREATE TABLE IF NOT EXISTS reminders (id INTEGER PRIMARY KEY AUTOINCREMENT, due INTEGER NOT NULL, text TEXT NOT NULL)')
            db.execute('INSERT INTO reminders(due, text) VALUES (?, ?)', (reminder.due, reminder.text))

    def due(self, now):
        path = self.checked_path()
        if not path.exists():
            return []
        with closing(sqlite3.connect(path, timeout=2)) as db:
            rows = db.execute('SELECT id, due, text FROM reminders WHERE due <= ? ORDER BY due, id LIMIT 20', (now,))
            return [(key, Reminder(due, text)) for key, due, text in rows]

    def acknowledge(self, key):
        with closing(sqlite3.connect(self.checked_path(), timeout=2)) as db, db:
            db.execute('DELETE FROM reminders WHERE id = ?', (key,))


class NoteStore(PrivateStore):
    def __init__(self, root):
        super().__init__(root, 'notes.sqlite3')

    def save(self, text):
        if not text.strip() or len(text) > 2000:
            raise ValueError('Μη έγκυρη ή πολύ μεγάλη σημείωση.')
        path = self.checked_path()
        path.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(path, timeout=2)) as db:
            db.execute('CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, text TEXT NOT NULL, created TEXT DEFAULT CURRENT_TIMESTAMP)')
            db.execute('INSERT INTO notes(text) VALUES (?)', (text,))
            db.commit()

    def latest(self):
        path = self.checked_path()
        if not path.exists(): return None
        with closing(sqlite3.connect(path, timeout=2)) as db:
            row = db.execute('SELECT text FROM notes ORDER BY id DESC LIMIT 1').fetchone()
            return row[0] if row else None


class TimerBook:
    def __init__(self, scheduler, notify, clock=time.monotonic):
        self.scheduler, self.notify, self.clock = scheduler, notify, clock
        self.items = {}
        self.next_id = 0

    def start(self, seconds):
        if type(seconds) is not int or not 1 <= seconds <= 86400:
            raise ValueError('Το χρονόμετρο πρέπει να είναι από 1 δευτερόλεπτο έως 24 ώρες.')
        if len(self.items) >= 8:
            raise ValueError('Υπάρχουν ήδη 8 χρονόμετρα.')
        self.next_id += 1
        key = self.next_id
        def finish():
            if self.items.pop(key, None) is not None:
                self.notify(key)
        handle = self.scheduler.after(seconds*1000, finish)
        self.items[key] = (self.clock()+seconds, handle)
        return key

    def remaining(self):
        return [(key, max(0, math.ceil(deadline-self.clock()))) for key, (deadline, _) in self.items.items()]

    def cancel(self, key):
        item = self.items.pop(key, None)
        if item is not None:
            self.scheduler.after_cancel(item[1])
        return item is not None

    def clear(self):
        handles = list(self.items.values())
        self.items.clear()
        for _, handle in handles:
            self.scheduler.after_cancel(handle)
