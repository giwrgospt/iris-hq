[English](README.md)

# Iris HQ

Τοπική εφαρμογή Electron που δείχνει ένα γραφείο pixel-art, όπου AI coding agents εμφανίζονται ως χαρακτήρες που κινούνται ανάμεσα στα δωμάτια ενώ εργάζονται. Παρακολούθησε τους agents (όπως ο Pi coding agent και τα subagents) να περνούν μέσα από ένα hacker workspace, να εγκρίνουν σχέδια, να γράφουν κώδικα και να χειρίζονται builds—όλα ζωντανά, με προαιρετικό έλεγχο φωνής στα ελληνικά.

## Τι είναι

Το Iris HQ είναι μια **Windows εφαρμογή** που οπτικοποιεί την εργασία των AI agents σε ένα ζωντανό γραφείο 2D. Αντί να βλέπεις μόνο terminal logs, βλέπεις:

- **Το γραφείο**: Ένα pixel-art νυχτερινό tech office με οχτώ δωμάτια και εννέα μέλη της ομάδας
- **Ζωντανή κίνηση**: Χαρακτήρες μετακινούνται καθώς οι agents ξεκινούν, εργάζονται και ολοκληρώνουν εργασίες
- **Έγκριση σχεδίων**: Εγκρίνε σχέδια απευθείας στη διεπαφή πριν την εκτέλεση
- **Ενσωματωμένο terminal**: Εκτέλεσε τον Pi agent χωρίς να φύγεις από την εφαρμογή
- **Ελληνική φωνή (προαιρετική)**: Μίλησε ελληνικά για εντολές, σημειώσεις, χρονόμετρα ή ερωτήσεις
- **Αυτόματες ενημερώσεις**: Background downloads από GitHub Releases με ασφαλείς restart prompts

## Κύριες δυνατότητες

- **Pixel-art workspace**: Crisp χαρακτήρες και διάταξη δωματίων (χωρίς gradients, περιορισμένη παλέτα)
- **Ζωντανή τηλεμετρία**: Κατάσταση, θέση και περιγραφή εργασίας των agents ανανεώνονται σε πραγματικό χρόνο
- **Φωνητική εισαγωγή & εξαγωγή**: Ελληνικό STT (Meta OmniASR) και Piper TTS (προαιρετικά)
- **Ορατότητα σχεδίων**: Δες και έγκρινε τα σχέδια των agents πριν εκτελεστούν
- **Project adapter**: Αυτόματη φόρτωση πλαισίου από το workspace σου
- **Ανάκαμψη από crashes**: Error boundaries σταματούν τις μαύρες οθόνες
- **Καθημερινά backups**: Αποθήκευση config και registry (κρατάνε τα 7 πιο πρόσφατα)
- **Terminal μέσα στο γραφείο**: xterm.js PTY με πλήρες ιστορικό

## Εγκατάσταση

### Επιλογή 1: Download installer

1. Πήγαινε στο [GitHub Releases](https://github.com) και κατέβασε `Iris HQ-X.X.X-x64.exe`
2. Τρέξε το installer
3. Κάνε κλικ στο desktop shortcut για να ξεκινήσεις
4. (Προαιρετικά) Στο **Settings**, ενεργοποίησε τη φωνή (χρειάζεται Python 3.11+)

### Επιλογή 2: Κατασκευή από source

**Απαιτήσεις:**
- **Windows 7 ή νεότερο** (Intel ή ARM64)
- **Node.js 20+** και npm 10+
- **Python 3.11+** (για προαιρετική ελληνική φωνή)

**Βήματα:**

```bash
git clone <repository-url>
cd iris-hq

# Install dependencies
cd app
npm ci
cd ..

# Δημιουργία team και assets
node scripts/card.mjs
node scripts/build-assets.mjs

# Εκτέλεση σε development mode
cd app
npm run dev
```

**Κατασκευή του installer:**

```bash
cd app
npm run typecheck  # Έλεγχος τύπων
npm test           # Δοκιμές
npm run build      # Build
npm run build:app  # Package installer
```

## Εκκίνηση του Iris HQ

### Από την εγκατεστημένη έκδοση
- Double-click το desktop shortcut

### Από source (development)
```bash
cd app && npm run dev
```

### Πρώτη εκκίνηση
1. Η εφαρμογή ξεκινά χωρίς projects
2. Κάνε κλικ **Launch pi** στο terminal για να ξεκινήσει η συνεδρία
3. Εγγράψε ένα project στο **Settings** → **Projects**
4. Παρακολούθησε τους agents να κινούνται καθώς ο Pi εκτελεί εργασίες

## Φωνή (προαιρετική)

Για ελληνική φωνή χρειάζεται ξεχωριστή ρύθμιση:

1. Βεβαιώσου ότι έχεις Python 3.11+ εγκατεστημένο
2. Στο **Settings** → **Voice**, κάνε κλικ το κουμπί setup
3. Η εφαρμογή εγκαθιστά τοπικά packages (χωρίς cloud services)
4. Χρησιμοποίησε **Ctrl+Alt+Space** ή το κουμπί Listen για εντολές

Υποστηριζόμενες εντολές:
- **Άνοιγμα apps**: "Άνοιξε Notepad"
- **Ώρα**: "Τι ώρα είναι;"
- **Χρονόμετρα**: "Βάλε χρονόμετρο για 5 λεπτά"
- **Σημειώσεις**: "Κράτα σημείωση να αγοράσω γάλα"
- **Μαθηματικά**: "Πόσο κάνει 25 συν 3 επί 2;"
- **Ελεύθερες εντολές**: Οποιοδήποτε κείμενο προς τον Pi

Η φωνή είναι **πάντα προαιρετική**. Το terminal δουλεύει χωρίς αυτήν.

## Ρυθμίσεις

**Config file**: `.satoru/config.json`
- Διαδρομές projects
- Ρυθμίσεις φωνής (mic, TTS, γλώσσα)
- UI theme (violet by default)
- Auto-paste

**Logs**: `.satoru/logs/crash.log`

## Απαιτήσεις

| Συστατικό | Min | Σημείωση |
|-----------|-----|----------|
| **OS** | Windows 7 SP1 | Installed: AppData; dev: `.satoru/` |
| **Οθόνη** | 1280×720 | Βέλτιστη: 1920×1080 |
| **RAM** | 2 GB | 4 GB+ συνιστάται |
| **Pi** | 1.6.0+ | Οποιοσδήποτε provider |
| **Python** (voice) | 3.11+ | ~4 GB για ASR + TTS |
| **Node.js** (build) | 20+ | Για build από source |

## Περιορισμοί

- **Μόνο Windows**: macOS και Linux δεν υποστηρίζονται
- **Φωνή προαιρετική**: Χρειάζεται Python και ~4 GB χώρου
- **Τοπικά όλα**: Backups και config παραμένουν στο `.satoru/`
- **Χωρίς υπογραφή**: Το installer δεν έχει υπογραφή
- **Demo data**: Τα δεδομένα "DEMO" είναι μόνο για τεστ

## Αντιμετώπιση προβλημάτων

### Δεν ξεκινά η εφαρμογή
- Δες `.satoru/logs/crash.log`
- Βεβαιώσου: `node --version`
- Restart την εφαρμογή

### Δεν δουλεύει η φωνή
- Βεβαιώσου: `python --version`
- Έλεγχος microphone στο Windows Settings
- Τρέξε το voice setup στο **Settings**

### Ο Pi δεν συνδέεται
- Βεβαιώσου: `pi --version`
- Επιλέξ έναν provider στο **Settings**

## Άδεια

MIT (δες [LICENSE](LICENSE)). Τρίτα εργαλεία αναφέρονται στο `app/build/THIRD_PARTY_NOTICES.txt`.

---

Χτισμένο με Electron, React 19, TypeScript, Tailwind CSS. Φωνή: Meta ASR και Piper TTS.
