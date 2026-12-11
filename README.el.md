[English](README.md)

# Iris HQ

Ένα γραφείο pixel-art για AI coding agents, φτιαγμένο στην Ελλάδα. Παρακολούθησε agents να κινούνται σε έναν 2D workspace, να εγκρίνουν σχέδια και να γράφουν κώδικα. Προαιρετικός πειραματικός βοηθός φωνής στα ελληνικά (source σε `voice/`).

## Τι είναι

Το Iris HQ είναι μια **Windows εφαρμογή** που δουλεύει δίπλα στον Pi coding agent. Αντί για terminal logs, βλέπεις:

- **Το γραφείο**: Pixel-art δωμάτια με κινούμενα μέλη της ομάδας
- **Ζωντανή κίνηση**: Χαρακτήρες κινούνται καθώς οι agents εργάζονται
- **Έγκριση σχεδίων**: Εξέταση και έγκριση σχεδίων πριν την εκτέλεση
- **Ενσωματωμένο terminal**: Τρέξε Pi συνεδρίες χωρίς να φύγεις
- **Ενημερώσεις**: Οι εγκατεστημένες εκδόσεις ελέγχουν το GitHub Releases (20 s μετά την εκκίνηση, μετά κάθε 4 ώρες), κατεβάζουν την ενημέρωση στο background και την εγκαθιστούν όταν πατήσεις «Ενημέρωση»

## Γλώσσα / Language

Στην πρώτη εκτέλεση, το Iris HQ προτείνει τη γλώσσα των Windows (Ελληνικά ή Αγγλικά). Μπορείς να την αλλάξεις όποτε θέλεις από το **About** ή από το μενού του tray. Η φωνή Ίρις (αναγνώριση ομιλίας και απαντήσεις) μένει μόνο ελληνική.

## Δυνατότητες

- Pixel-art workspace με τηλεμετρία agents σε πραγματικό χρόνο
- Έγκριση σχεδίων πριν εκτελεστούν
- Ενσωματωμένο xterm.js terminal για Pi συνεδρίες
- Αυτόματη φόρτωση project context
- Ανάκαμψη από crashes με auto-reload
- Καθημερινά backups config και registry
- Ελληνικό voice input/output (πειραματικό, in progress)

## Δοκίμασέ το

**Απαιτήσεις:**
- Windows 10 ή 11
- Node.js 20+ (από [nodejs.org](https://nodejs.org))
- **[Pi coding agent](https://pi.dev)** (απαραίτητο): `npm install -g @earendil-works/pi-coding-agent`
  - Αν χρησιμοποιείς Claude Code ή Hermes, το Pi μπορεί να τρέξει με Claude. Δες https://pi.dev για ρύθμιση.
- Κλειδί model provider (OpenAI, Anthropic, NVIDIA κ.ά.; ρύθμιση ανά [pi.dev](https://pi.dev))

**Βήματα:**

1. Φτιάξε workspace folder: `%USERPROFILE%\ai-workspace` (ή όρισε `IRIS_HQ_WORKSPACE` σε άλλο φάκελο)
2. Κατέβασε `Iris.HQ-<version>-x64.exe` από [GitHub Releases](../../releases)
3. Τρέξε το installer; δημιουργεί desktop shortcut
4. Κάνε κλικ το shortcut για να ξεκινήσεις
5. Κάνε κλικ **Launch pi** στο terminal για να ξεκινήσεις; εγγράψε projects στο **Settings**

## Βρήκες bug; Έχεις μια ιδέα;

- [Αναφέρου ένα bug](../../issues/new?template=bug_report.yml)
- [Ζήτησε feature](../../issues/new?template=feature_request.yml)

Το feedback σου βοηθάει να σχεδιάσουμε την επόμενη έκδοση. Ευχαριστώ!

## Κατασκευή από source

```bash
git clone <repository-url> && cd iris-hq
cd app && npm ci && cd ..
node scripts/card.mjs && node scripts/build-assets.mjs
cd app && npm run typecheck && npm test && npm run build && npm run build:app
```

Το installer αποθηκεύεται στο `release/`.

## Κινητό και ειδοποιήσεις

Προαιρετικά, κλειστά από προεπιλογή. Δύο ξεχωριστές λειτουργίες, από **Ρυθμίσεις → Κινητό**:

- **Ειδοποιήσεις (ntfy):** τα σχέδια προς έγκριση έρχονται στο κινητό. Αν η σελίδα κινητού είναι ενεργοποιημένη, η ειδοποίηση περιέχει κουμπί «Άνοιγμα». Η έγκριση ή απόρριψη γίνεται μόνο στη σελίδα κινητού ή στο desktop. Χρειάζεται τη δωρεάν εφαρμογή ntfy.
- **Σελίδα κινητού (Tailscale):** μικρή σελίδα του HQ στο κινητό με πίνακα, εγκρίσεις και μηνύματα στο Pi. Χρειάζεται δικό σου λογαριασμό Tailscale στον υπολογιστή και στο κινητό.

Τα κλειδιά δημιουργούνται τυχαία στον υπολογιστή σου την πρώτη φορά και μένουν μόνο εκεί (ποτέ στο repo). Τον σύνδεσμο σύζευξης κράτα τον σαν κωδικό: επιτρέπει στο κινητό να γράφει στο terminal του Pi. Οι ειδοποιήσεις περνούν από προεπιλογή από το δημόσιο ntfy.sh, οπότε όποιος μάθει το topic σου βλέπει τους τίτλους τους. Λεπτομέρειες ρύθμισης και ασφάλειας: [docs/mobile.el.md](docs/mobile.el.md).

## Περιορισμοί

- **Μόνο Windows** (macOS και Linux δεν υποστηρίζονται)
- **Φωνή είναι πειραματική** και δεν περιλαμβάνεται ακόμα στη δημόσια έκδοση (source σε `voice/`)
- **Συνεδρίες από HQ terminal**: Agents εμφανίζονται μόνο σε συνεδρίες που ξεκινούν από το κουμπί **Launch pi** του HQ terminal
- Το installer δεν είναι υπογεγραμμένο· το SmartScreen ενδέχεται να προειδοποιήσει κατά την πρώτη εκτέλεση

## Άδεια

MIT (δες [LICENSE](LICENSE)). Οι άδειες τρίτων βρίσκονται στο `THIRD_PARTY_NOTICES.txt` στον φάκελο εγκατάστασης.
