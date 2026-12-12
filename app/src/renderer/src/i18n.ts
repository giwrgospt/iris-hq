import {useCallback,useEffect,useState} from 'react'
import {DEFAULT_TUNE} from '../../contracts'
import type {Lang,Prefs,PrefsPatch} from '../../contracts'

export type {Lang}
type Dict=Record<string,string>

const el:Dict={
 // shell
 'tab.Office':'Γραφείο','tab.Projects':'Έργα','tab.Tasks':'Εργασίες','tab.Decisions':'Αποφάσεις','tab.Brief':'Σύνοψη','tab.Timeline':'Χρονολόγιο','tab.Voice':'Φωνή','tab.Settings':'Ρυθμίσεις',
 'app.workspace':'ΧΩΡΟΣ ΕΡΓΑΣΙΑΣ','app.missionControl':'ΚΕΝΤΡΟ ΕΛΕΓΧΟΥ','app.minimize':'Ελαχιστοποίηση','voice.name':'Ίρις','voice.on':'ON','voice.off':'OFF','voice.tipOn':'Η φωνή της Ίρις είναι ενεργή· πάτα για να την κλείσεις (όπως το κουμπί στο κινητό)','voice.tipOff':'Η φωνή της Ίρις είναι κλειστή· πάτα για να την ανοίξεις (όπως το κουμπί στο κινητό)','app.maximize':'Μεγιστοποίηση ή επαναφορά','app.close':'Κλείσιμο παραθύρου',
 'app.expandRail':'Ανάπτυξη μπάρας','app.collapseRail':'Σύμπτυξη μπάρας','app.railHint':'μπάρας (Ctrl+B)','app.expand':'Ανάπτυξη','app.collapse':'Σύμπτυξη',
 'app.live':'Ζωντανή τηλεμετρία','app.standby':'Τοπική αναμονή','app.nowWorking':'Τώρα δουλεύει στο {name}','app.working':'Δουλεύει στο {name}','app.noProject':'Δεν έχει φορτωθεί έργο',
 'app.plan':'Σχέδιο','app.about':'Πληροφορίες εφαρμογής','app.connected':'Συνδεδεμένο','app.local':'Τοπικό','app.needsYou':'ΧΡΕΙΑΖΕΤΑΙ ΕΣΕΝΑ','app.taskAlerts':'{n} ειδοποίηση(εις) εργασιών',
 'app.tabContent':'Περιεχόμενο καρτέλας','app.decisionWindow':'Παράθυρο απόφασης','app.app':'Εφαρμογή',
 'setup.missing':'Λείπει:','setup.openHint':'Άνοιξε τις ρυθμίσεις για οδηγίες','setup.title':'Έλεγχος εγκατάστασης','setup.desc':'Τι χρειάζεται το Iris HQ σε αυτόν τον υπολογιστή.','setup.checking':'Έλεγχος…','setup.recheck':'Έλεγχος ξανά',
 'update.current':'Τρέχουσα έκδοση {v}','update.ready':'⬆ Ενημέρωση έτοιμη — επανεκκίνηση {v}','update.available':'⬆ Ενημέρωση {v}',
 'am.title':'Μοντέλα agents','am.default':'Default (χωρίς γραμμή model)','am.thinking':'Thinking','am.thinkDefault':'Default','am.save':'Αποθήκευση','am.saved':'Αποθηκεύτηκε — ισχύει από το επόμενο spawn','am.noProject':'Δεν υπάρχει ενεργό project','am.search':'Αναζήτηση μοντέλου','am.modelsErr':'Αποτυχία φόρτωσης μοντέλων',
 'settings.eyebrow':'ΤΟΠΙΚΗ ΕΝΣΩΜΑΤΩΣΗ','settings.title':'Ρυθμίσεις','settings.adapter':'Καθολικός προσαρμογέας Pi',
 'settings.adapterDesc':'Η τηλεμετρία του έργου εντοπίζεται ήδη από αυτό το repo. Κάνε reload ή επανεκκίνηση του Pi μετά την εγκατάσταση ή αφαίρεση του προαιρετικού καθολικού προσαρμογέα.',
 'settings.preview':'Προεπισκόπηση του ακριβούς κώδικα επέκτασης','settings.saved':'Αποθηκεύτηκε. Κάνε reload το Pi για εφαρμογή.','settings.noChanges':'Καμία αλλαγή','settings.remove':'Αφαίρεση προσαρμογέα','settings.install':'Εγκατάσταση προσαρμογέα…',
 // about
 'about.loading':'Φόρτωση…','about.version':'Έκδοση:','about.license':'Άδεια:','about.logs':'Φάκελος logs:','about.openLogs':'Άνοιγμα φακέλου logs','about.backups':'Φάκελος backups:',
 'about.updates':'Οι ενημερώσεις έρχονται αυτόματα από το GitHub.','about.notices':'Οι άδειες των βιβλιοθηκών τρίτων βρίσκονται στο {file} μέσα στον φάκελο εγκατάστασης.','about.language':'Γλώσσα','about.close':'Κλείσιμο',
 // error boundary
 'err.wrong':'Κάτι πήγε στραβά σε: {label}','err.retry':'Δοκίμασε ξανά','err.close':'Κλείσιμο',
 // iris badge
 'iris.off':'εκτός','iris.speaking':'μιλάει','iris.listening':'ακούει','iris.idle':'σε αναμονή','iris.stop':'Κλικ: σταμάτα την Ίρις','iris.name':'Ίρις','iris.voice':'φωνή · {state}',
 // timer
 'timer.hour1':'1 ώρα','timer.hours':'{n} ώρες','timer.min1':'1 λεπτό','timer.mins':'{n} λεπτά','timer.secs':'{n} δευτ.','timer.zero':'0 δευτ.','timer.title':'Τάιμερ','timer.titleWith':'Τάιμερ {d}','timer.alarm':'Ξυπνητήρι','timer.over':'Τέλος χρόνου','timer.stop':'Σταμάτα','timer.cancel':'Ακύρωση','timer.cancelTimer':'Ακύρωση τάιμερ',
 // terminal
 'term.width':'Πλάτος τερματικού','term.launch':'Εκκίνηση pi','term.shell':'Κέλυφος {n}','term.newShell':'Νέα καρτέλα κελύφους','term.scrollHint':'Shift+PgUp/PgDn · κύλιση','term.clear':'Καθαρισμός','term.kill':'Τερματισμός',
 // office
 'office.kicker':'ΧΩΡΟΣ ΛΕΙΤΟΥΡΓΙΩΝ','office.title':'Γραφείο','office.noActivity':'Καμία δραστηριότητα','office.coords':'Συντεταγμένες',
 'office.live':'Ζωντανή συνεδρία: βλέπεις τη ζωντανή δραστηριότητα του Pi χωρίς project. Για ξεχωριστό board ανά project, πρόσθεσέ το στα Έργα.',
 'office.mapAlt':'Κάτοψη χώρου λειτουργιών','office.inspect':'Επιθεώρηση {name}','office.closeInspector':'Κλείσιμο επιθεώρησης','office.portrait':'Πορτρέτο χαρακτήρα','office.noTask':'Καμία ενεργή εργασία','office.now':'τώρα','office.unattributed':'Χωρίς απόδοση',
 // boards
 'b.noProject':'Δεν υπάρχει ενεργό έργο. Φόρτωσε ή δήλωσε έναν φάκελο στα Έργα.',
 'proj.eyebrow':'ΕΛΕΓΧΟΣ / ΧΩΡΟΙ ΕΡΓΑΣΙΑΣ','proj.title':'Έργα','proj.addExisting':'+ Προσθήκη υπάρχοντος φακέλου','proj.new':'+ Νέο έργο','proj.launchFirst':'Εκκίνησε πρώτα το pi στο τερματικό κάτω','proj.empty':'Δήλωσε ένα έργο μέσα στον χώρο εργασίας για να αποδίδεται η πραγματική δραστηριότητα του Pi.',
 'proj.noBranch':'Χωρίς Git branch','proj.unknown':'Άγνωστο','proj.dirty':'Με αλλαγές','proj.clean':'Καθαρό','proj.active':'Ενεργό','proj.load':'Φόρτωση','proj.actionFailed':'Η ενέργεια απέτυχε',
 'proj.name':'Όνομα έργου','proj.path':'Διαδρομή φακέλου','proj.base':'Βασικός φάκελος (προαιρετικό)','proj.baseHint':'Φάκελος projects του workspace','proj.cancel':'Ακύρωση','proj.browse':'Περιήγηση…','proj.create':'Δημιουργία','proj.register':'Δήλωση',
 'tasks.eyebrow':'ΠΑΡΑΔΟΣΗ / ΠΙΝΑΚΑΣ','tasks.title':'Εργασίες','tasks.planned':'προγραμματισμένες','tasks.in-progress':'σε εξέλιξη','tasks.review':'σε έλεγχο','tasks.blocked':'μπλοκαρισμένες','tasks.done':'ολοκληρωμένες','tasks.verified':'✓ Επαληθευμένο','tasks.unverified':'⚠ Μη επαληθευμένο',
 'brief.eyebrow':'ΕΡΓΟ / ΣΚΟΠΟΣ','brief.title':'Σύνοψη','brief.none':'Δεν έχει γραφτεί σύνοψη αποστολής.',
  'usage.title':'Κόστος & tokens','usage.agent':'Μέλος','usage.runs':'Εκτελέσεις','usage.tokens':'Tokens','usage.cost':'Κόστος','usage.total':'Σύνολο','usage.since':'από {date}','usage.empty':'Δεν υπάρχουν ακόμα δεδομένα κόστους — εμφανίζονται από την επόμενη συνεδρία Pi.',
 'phase.executing':'εκτέλεση','phase.ready':'έτοιμο','phase.validation':'επικύρωση',
 'dec.eyebrow':'ΧΕΙΡΙΣΤΗΣ / ΑΠΟΦΑΣΕΙΣ','dec.title':'Αποφάσεις','dec.risk':'{r} ρίσκο','dec.none':'Καμία απόφαση για αυτό το έργο.',
 'dec.conflictPaths':'Συγκρουόμενες διαδρομές: {list}','dec.failed':'Η απόφαση απέτυχε','dec.savedNoLive':'Η απόφαση αποθηκεύτηκε. Δεν υπάρχει ζωντανό τερματικό — πες το στον/στην {name} μόνος σου.','dec.savedSent':'Η απόφαση αποθηκεύτηκε και στάλθηκε στο ζωντανό τερματικό.',
 'dec.inspectPlan':'Επιθεώρηση σχεδίου','dec.inspectApproval':'Επιθεώρηση έγκρισης','dec.close':'Κλείσιμο','dec.opPlan':'ΧΕΙΡΙΣΤΗΣ / ΣΧΕΔΙΟ','dec.opApproval':'ΧΕΙΡΙΣΤΗΣ / ΕΓΚΡΙΣΗ','dec.resolveOverlap':'Λύσε τις επικαλυπτόμενες διαδρομές πριν την έγκριση: {list}',
 'dec.note':'Σημείωση απόφασης (προαιρετικό)','dec.reject':'Απόρριψη','dec.changes':'Ζήτα αλλαγές','dec.discuss':'Συζήτηση','dec.approveStart':'Έγκριση & εκκίνηση','dec.approve':'Έγκριση','dec.approveAll':'Έγκριση όλων ({n})','dec.approveAllTitle':'Έγκριση όλων των εκκρεμών εγκρίσεων;','dec.cancel':'Άκυρο',
 'tl.eyebrow':'ΕΛΕΓΧΟΣ / ΤΕΛΕΥΤΑΙΕΣ 14 ΗΜΕΡΕΣ','tl.title':'Χρονολόγιο','tl.projectFilter':'Φίλτρο έργου','tl.memberFilter':'Φίλτρο μέλους','tl.eventFilter':'Φίλτρο τύπου γεγονότος','tl.allProjects':'Όλα τα έργα','tl.allMembers':'Όλα τα μέλη','tl.allEvents':'Όλα τα γεγονότα','tl.unattributed':'Χωρίς απόδοση','tl.none':'Δεν υπάρχουν σχετικά γεγονότα ακόμα.','tl.older':'Φόρτωση παλαιότερων',
 // voice
 'v.needsMemory':'Περιμένει μνήμη…','v.needsMode':'Χρειάζεται λειτουργία','v.loadingModel':'Φορτώνει μοντέλο…','v.listening':'Ακούει…','v.active':'Ενεργή','v.standby':'Σε αναμονή',
 'v.devicesFail':'Αποτυχία φόρτωσης συσκευών','v.deviceUpdateFail':'Αποτυχία ενημέρωσης συσκευής','v.notStarted':'Η Ίρις Voice δεν ξεκίνησε.','v.loadingIris':'Φορτώνω την Ίριδα…','v.title':'Ίρις Voice',
 'v.shortcut':'Συντόμευση: {keys} από οπουδήποτε','v.decisions':'Φωνητικές αποφάσεις: «έγκρινε», «απόρριψε», «ζήτα αλλαγές»','v.announce':'Η Ίρις ανακοινώνει τι γίνεται στο Pi','v.chat':'Συνομιλία: στέλνει στο Pi και διαβάζει την απάντηση',
 'v.chatTitle':'Ό,τι πεις στέλνεται στο Pi και η Ίρις σου διαβάζει την απάντηση. Κλειστό: μόνο γράφεται στο terminal για έλεγχο.','v.tabFlow':'Ροή','v.tabSettings':'Ρυθμίσεις',
 'v.pause':'Παύση ακρόασης','v.start':'Έναρξη ακρόασης','v.toggleListening':'ΑΚΡΟΑΣΗ…','v.toggleActive':'Πατήστε για ακρόαση','v.toggleWake':'Πες «Ίρις» για αφύπνιση','v.irisSpeaking':'Ίρις μιλάει: {text}',
 'v.noTranscripts':'Δεν υπάρχουν μεταγραφές ακόμα. Ξεκινήστε την ακρόαση.','v.test':'ΔΟΚΙΜΗ','v.final':'ΤΕΛΙΚΗ','v.partial':'ΜΕΡΙΚΗ','v.raw':'Ακατέργαστο: {raw}','v.intents':'Εντολές που εκτελέστηκαν',
 'v.draftPh':'Γράψτε κείμενο για χειροκίνητη αποστολή…','v.sendTerminal':'Αποστολή στο Terminal','v.speakIris':'Προφορά από Ίριδα','v.metrics':'Μετρικά απόδοσης',
 'v.previewText':'Γεια σου, είμαι η Ίρις. Το terminal είναι έτοιμο και το model φορτώθηκε.',
 'v.ttsEnable':'Ενεργοποίηση TTS','v.voice':'Φωνή','v.previewTitle':'Άκουσε τη φωνή (εφαρμόζεται αμέσως)','v.preview':'▶ Δοκιμή','v.ttsHint':'Οι φωνές Microsoft θέλουν internet· χωρίς σύνδεση η Ίρις μιλά αυτόματα με το Piper. Οι φράσεις που επαναλαμβάνονται αποθηκεύονται και παίζουν αμέσως.',
 'v.echo':'Η Ίρις επαναλαμβάνει ό,τι κατάλαβε','v.parser':'Parser εντολών (γρήγορη διαδρομή)','v.wakeToggle':'Wake phrase toggle','v.alwaysWake':'Ξεκινά ενεργή με wake word','v.wakeAck':'Ακρόαση wake acknowledgment','v.autoStop':'Αυτόματη παύση μετά από σιγή','v.silenceSecs':'Δευτερόλεπτα σιγής για παύση',
 'v.mic':'Μικρόφωνο','v.inputDevice':'Συσκευή εισόδου','v.winDefault':'Προεπιλογή των Windows','v.notFound':'{id} — δεν βρέθηκε','v.default':' (προεπιλογή)','v.refresh':'Ανανέωση λίστας','v.refreshDevices':'Ανανέωση λίστας συσκευών',
 'v.dictation':'Υπαγόρευση','v.dictationVal':'Γρήγορη · Parakeet ελληνικό (~0,6 s)','v.asrHint':'Ελληνικά και αγγλικά μαζί: όροι όπως terminal, model, commit γράφονται στα αγγλικά. Πρόσθεσε δικούς σου στο iris-voice/english_terms.json.','v.cancel':'Ακύρωση','v.apply':'Εφαρμογή',
 // picker (dev tool)
 'pk.seatInRoom':'Τοποθέτησε θέση μέσα σε δωμάτιο.','pk.nodeId':'Διάλεξε μοναδικό id κόμβου (π.χ. j_top).',
 // onboarding
 'ob.title':'Καλώς ήρθες στο Iris HQ','ob.langQ':'Επίλεξε γλώσσα','ob.langHint':'Μπορείς να την αλλάξεις αργότερα από τις πληροφορίες της εφαρμογής.','ob.next':'Επόμενο','ob.back':'Πίσω',
 'tune.title':'Βελτίωση ομάδας','tune.weekly':'Κάθε εβδομάδα για όλους','tune.onError':'Ανά λάθος','tune.manual':'Μόνο με εντολή','tune.day':'Ημέρα','tune.hour':'Ώρα','tune.help':'Δοκιμάζει παραλλαγές οδηγιών για κάθε μέλος· οι αλλαγές περνούν μόνο με έγκρισή σου (ntfy).','tune.helpErr':'Μόνο για μέλος που απέτυχε, το πολύ μία φορά την εβδομάδα.',
 'tune.d1':'Δευτέρα','tune.d2':'Τρίτη','tune.d3':'Τετάρτη','tune.d4':'Πέμπτη','tune.d5':'Παρασκευή','tune.d6':'Σάββατο','tune.d0':'Κυριακή',

 'ob.agentQ':'Ποιον βοηθό προγραμματισμού (coding agent) χρησιμοποιείς;','ob.agent.pi':'Pi','ob.agent.claude-code':'Claude Code','ob.agent.hermes':'Hermes','ob.agent.other':'Άλλον',
 'ob.exTitle':'Το Iris HQ δουλεύει με το Pi','ob.exBody':'Το Pi είναι ο coding agent για το τερματικό. Τρέχει και με Claude και άλλα μοντέλα, οπότε κρατάς το μοντέλο που ήδη χρησιμοποιείς.',
 'ob.exLink':'Μάθε περισσότερα στο pi.dev','ob.exInstall':'Εγκατάσταση:','ob.copy':'Αντιγραφή','ob.copied':'Αντιγράφηκε','ob.continue':'Συνέχεια','ob.finish':'Ολοκλήρωση','ob.stepOf':'Βήμα {n} από {m}','ob.install':'Εγκατάσταση στο τερματικό','ob.installPi':'Εγκατάσταση Pi στο τερματικό','ob.installOk':'Η εγκατάσταση τρέχει στο τερματικό','ob.exOther':'Η εγκατάσταση του {name} δεν κάνει το Office να το παρακολουθεί.','ob.exPiCmd':'Για το Pi:','agent.title':'Coding agent','agent.none':'Δεν έχει επιλεγεί','agent.current':'Τρέχων:','agent.note':'Το Office του Iris HQ δουλεύει με το Pi.','ob.langGroup':'Γλώσσα','ob.agentGroup':'Coding agent',
}
const en:Dict={
 'tab.Office':'Office','tab.Projects':'Projects','tab.Tasks':'Tasks','tab.Decisions':'Decisions','tab.Brief':'Brief','tab.Timeline':'Timeline','tab.Voice':'Voice','tab.Settings':'Settings',
 'app.workspace':'WORKSPACE','app.missionControl':'MISSION CONTROL','app.minimize':'Minimize','voice.name':'Iris','voice.on':'ON','voice.off':'OFF','voice.tipOn':'Iris voice is on; click to turn it off (same as the phone button)','voice.tipOff':'Iris voice is off; click to turn it on (same as the phone button)','app.maximize':'Maximize or restore','app.close':'Close window',
 'app.expandRail':'Expand sidebar','app.collapseRail':'Collapse sidebar','app.railHint':'sidebar (Ctrl+B)','app.expand':'Expand','app.collapse':'Collapse',
 'app.live':'Telemetry live','app.standby':'Local standby','app.nowWorking':'Now working on {name}','app.working':'Working on {name}','app.noProject':'No project loaded',
 'app.plan':'Plan','app.about':'About this app','app.connected':'Connected','app.local':'Local','app.needsYou':'NEEDS YOU','app.taskAlerts':'{n} task alert(s)',
 'app.tabContent':'Tab content','app.decisionWindow':'Decision window','app.app':'Application',
 'setup.missing':'Missing:','setup.openHint':'Open settings for instructions','setup.title':'Setup check','setup.desc':'What Iris HQ needs on this computer.','setup.checking':'Checking…','setup.recheck':'Check again',
 'update.current':'Current version {v}','update.ready':'⬆ Update ready — restart {v}','update.available':'⬆ Update {v}',
 'am.title':'Agent models','am.default':'Default (no model line)','am.thinking':'Thinking','am.thinkDefault':'Default','am.save':'Save','am.saved':'Saved — applies from the next spawn','am.noProject':'No active project','am.search':'Search model','am.modelsErr':'Failed to load models',
 'settings.eyebrow':'LOCAL INTEGRATION','settings.title':'Settings','settings.adapter':'Global Pi adapter',
 'settings.adapterDesc':'Project telemetry is already discovered from this repo. Reload or restart Pi after installing or removing the optional global adapter.',
 'settings.preview':'Preview exact extension source','settings.saved':'Saved. Reload Pi to apply.','settings.noChanges':'No changes','settings.remove':'Remove adapter','settings.install':'Install adapter…',
 'about.loading':'Loading…','about.version':'Version:','about.license':'Licence:','about.logs':'Logs folder:','about.openLogs':'Open logs folder','about.backups':'Backups folder:',
 'about.updates':'Updates arrive automatically from GitHub.','about.notices':'Third-party library licences are in {file} inside the install folder.','about.language':'Language','about.close':'Close',
 'err.wrong':'Something went wrong in: {label}','err.retry':'Try again','err.close':'Close',
 'iris.off':'off','iris.speaking':'speaking','iris.listening':'listening','iris.idle':'idle','iris.stop':'Click: stop Iris','iris.name':'Iris','iris.voice':'voice · {state}',
 'timer.hour1':'1 hour','timer.hours':'{n} hours','timer.min1':'1 minute','timer.mins':'{n} minutes','timer.secs':'{n} sec','timer.zero':'0 sec','timer.title':'Timer','timer.titleWith':'Timer {d}','timer.alarm':'Alarm','timer.over':'Time is up','timer.stop':'Stop','timer.cancel':'Cancel','timer.cancelTimer':'Cancel timer',
 'term.width':'Terminal width','term.launch':'Launch pi','term.shell':'Shell {n}','term.newShell':'New shell tab','term.scrollHint':'Shift+PgUp/PgDn · scroll','term.clear':'Clear','term.kill':'Kill',
 'office.kicker':'OPERATIONS FLOOR','office.title':'Office','office.noActivity':'No activity','office.coords':'Coordinates',
 'office.live':'Live session: you see Pi\'s live activity without a project. For a separate board per project, add it in Projects.',
 'office.mapAlt':'Top-down operations floor','office.inspect':'Inspect {name}','office.closeInspector':'Close inspector','office.portrait':'Character portrait','office.noTask':'No active task','office.now':'now','office.unattributed':'Unattributed',
 'b.noProject':'No active project. Load or register a folder in Projects.',
 'proj.eyebrow':'CONTROL / WORKSPACES','proj.title':'Projects','proj.addExisting':'+ Add existing folder','proj.new':'+ New project','proj.launchFirst':'Launch pi in the bottom terminal first','proj.empty':'Register a project inside the workspace to attribute real Pi activity.',
 'proj.noBranch':'No Git branch','proj.unknown':'Unknown','proj.dirty':'Dirty','proj.clean':'Clean','proj.active':'Active','proj.load':'Load','proj.actionFailed':'Action failed',
 'proj.name':'Project name','proj.path':'Folder path','proj.base':'Base directory (optional)','proj.baseHint':'Workspace projects folder','proj.cancel':'Cancel','proj.browse':'Browse…','proj.create':'Create','proj.register':'Register',
 'tasks.eyebrow':'DELIVERY / BOARD','tasks.title':'Tasks','tasks.planned':'planned','tasks.in-progress':'in progress','tasks.review':'review','tasks.blocked':'blocked','tasks.done':'done','tasks.verified':'✓ Verified','tasks.unverified':'⚠ Unverified',
 'brief.eyebrow':'PROJECT / INTENT','brief.title':'Brief','brief.none':'No mission brief has been written.',
  'usage.title':'Cost & tokens','usage.agent':'Member','usage.runs':'Runs','usage.tokens':'Tokens','usage.cost':'Cost','usage.total':'Total','usage.since':'since {date}','usage.empty':'No cost data yet — it appears from the next Pi session.',
 'phase.executing':'executing','phase.ready':'ready','phase.validation':'validation',
 'dec.eyebrow':'OPERATOR / DECISIONS','dec.title':'Decisions','dec.risk':'{r} risk','dec.none':'No decisions for this project.',
 'dec.conflictPaths':'Conflicting paths: {list}','dec.failed':'Decision failed','dec.savedNoLive':'Decision saved. No live terminal — tell {name} yourself.','dec.savedSent':'Decision saved and sent to the live terminal.',
 'dec.inspectPlan':'Inspect plan','dec.inspectApproval':'Inspect approval','dec.close':'Close','dec.opPlan':'OPERATOR / PLAN','dec.opApproval':'OPERATOR / APPROVAL','dec.resolveOverlap':'Resolve overlapping files before approval: {list}',
 'dec.note':'Decision note (optional)','dec.reject':'Reject','dec.changes':'Request changes','dec.discuss':'Discuss','dec.approveStart':'Approve & start','dec.approve':'Approve','dec.approveAll':'Approve all ({n})','dec.approveAllTitle':'Approve all pending approvals?','dec.cancel':'Cancel',
 'tl.eyebrow':'AUDIT / LAST 14 DAYS','tl.title':'Timeline','tl.projectFilter':'Project filter','tl.memberFilter':'Member filter','tl.eventFilter':'Event type filter','tl.allProjects':'All projects','tl.allMembers':'All members','tl.allEvents':'All events','tl.unattributed':'Unattributed','tl.none':'No relevant events yet.','tl.older':'Load older',
 'v.needsMemory':'Waiting for memory…','v.needsMode':'Needs attention','v.loadingModel':'Loading model…','v.listening':'Listening…','v.active':'Active','v.standby':'Standby',
 'v.devicesFail':'Failed to load devices','v.deviceUpdateFail':'Failed to update device','v.notStarted':'Iris Voice did not start.','v.loadingIris':'Loading Iris…','v.title':'Iris Voice',
 'v.shortcut':'Shortcut: {keys} from anywhere','v.decisions':'Voice decisions: "approve", "reject", "request changes" (say them in Greek)','v.announce':'Iris announces what happens in Pi','v.chat':'Chat: sends to Pi and reads the reply aloud',
 'v.chatTitle':'Whatever you say is sent to Pi and Iris reads the reply back. Off: it is only typed into the terminal for review.','v.tabFlow':'Flow','v.tabSettings':'Settings',
 'v.pause':'Pause listening','v.start':'Start listening','v.toggleListening':'LISTENING…','v.toggleActive':'Press to listen','v.toggleWake':'Say "Iris" to wake','v.irisSpeaking':'Iris is speaking: {text}',
 'v.noTranscripts':'No transcripts yet. Start listening.','v.test':'TEST','v.final':'FINAL','v.partial':'PARTIAL','v.raw':'Raw: {raw}','v.intents':'Commands executed',
 'v.draftPh':'Type text to send manually…','v.sendTerminal':'Send to Terminal','v.speakIris':'Speak with Iris','v.metrics':'Performance metrics',
 'v.previewText':'Γεια σου, είμαι η Ίρις. Το terminal είναι έτοιμο και το model φορτώθηκε.',
 'v.ttsEnable':'Enable TTS','v.voice':'Voice','v.previewTitle':'Hear the voice (applied immediately)','v.preview':'▶ Test','v.ttsHint':'Microsoft voices need internet; offline, Iris automatically speaks with Piper. Repeated phrases are cached and play instantly.',
 'v.echo':'Iris repeats what she understood','v.parser':'Command parser (fast path)','v.wakeToggle':'Wake phrase toggle','v.alwaysWake':'Start active with wake word','v.wakeAck':'Wake acknowledgment sound','v.autoStop':'Auto-pause after silence','v.silenceSecs':'Seconds of silence before pausing',
 'v.mic':'Microphone','v.inputDevice':'Input device','v.winDefault':'Windows default','v.notFound':'{id} — not found','v.default':' (default)','v.refresh':'Refresh list','v.refreshDevices':'Refresh device list',
 'v.dictation':'Dictation','v.dictationVal':'Fast · Parakeet Greek (~0.6 s)','v.asrHint':'Greek and English together: terms like terminal, model, commit are written in English. Add your own in iris-voice/english_terms.json.','v.cancel':'Cancel','v.apply':'Apply',
 'pk.seatInRoom':'Place a seat inside a room.','pk.nodeId':'Choose a unique node id (e.g. j_top).',
 'ob.title':'Welcome to Iris HQ','ob.langQ':'Choose your language','ob.langHint':'You can change it later in the app\'s About dialog.','ob.next':'Next','ob.back':'Back',
 'tune.title':'Team tuning','tune.weekly':'Weekly for everyone','tune.onError':'On error','tune.manual':'Only on command','tune.day':'Day','tune.hour':'Hour','tune.help':'Tries instruction variants for each member; changes go through only with your approval (ntfy).','tune.helpErr':'Only for a member that failed, at most once a week.',
 'tune.d1':'Monday','tune.d2':'Tuesday','tune.d3':'Wednesday','tune.d4':'Thursday','tune.d5':'Friday','tune.d6':'Saturday','tune.d0':'Sunday',

 'ob.agentQ':'Which coding agent do you use?','ob.agent.pi':'Pi','ob.agent.claude-code':'Claude Code','ob.agent.hermes':'Hermes','ob.agent.other':'Other',
 'ob.exTitle':'Iris HQ works with Pi','ob.exBody':'Pi is the terminal coding agent. It can run with Claude and other models, so you keep the model you already use.',
 'ob.exLink':'Learn more at pi.dev','ob.exInstall':'Install:','ob.copy':'Copy','ob.copied':'Copied','ob.continue':'Continue','ob.finish':'Finish','ob.stepOf':'Step {n} of {m}','ob.install':'Install in terminal','ob.installPi':'Install Pi in terminal','ob.installOk':'Installing in the terminal','ob.exOther':'Installing {name} does not make the Office track it.','ob.exPiCmd':'For Pi:','agent.title':'Coding agent','agent.none':'Not chosen','agent.current':'Current:','agent.note':'Iris HQ’s Office works with Pi.','ob.langGroup':'Language','ob.agentGroup':'Coding agent',
}
export const dictionaries:{el:Dict;en:Dict}={el,en}

export function t(lang:Lang,key:string,vars?:Record<string,string|number>):string{
 let s=dictionaries[lang]?.[key]??dictionaries.el[key]??key
 if(vars)for(const [k,v] of Object.entries(vars))s=s.replaceAll(`{${k}}`,String(v))
 return s
}

const fallback:Prefs={lang:'el',agent:null,onboarded:true,tune:DEFAULT_TUNE}
// Shared across hook users so a language switch updates every mounted component at once.
let current:Prefs|null=null
const listeners=new Set<(p:Prefs)=>void>()
let subscribed=false
function ensure(){
 const api=(globalThis as {window?:{api?:{prefs?:{get?:()=>Promise<Prefs>;onChange?:(fn:(p:Prefs)=>void)=>()=>void}}}}).window?.api?.prefs
 if(!api||subscribed)return
 subscribed=true
 void api.get?.().then(p=>publish(p)).catch(()=>{subscribed=false})
 api.onChange?.(publish)
}
function publish(p:Prefs){current=p;listeners.forEach(l=>l(p))}

/** `prefs` is null until loaded (or when the preload API is missing); `lang` defaults to 'el'. */
export function useLang(){
 const [prefs,setLocal]=useState<Prefs|null>(current)
 useEffect(()=>{listeners.add(setLocal);ensure();if(current)setLocal(current);return()=>{listeners.delete(setLocal)}},[])
 const lang:Lang=prefs?.lang??fallback.lang
 const tr=useCallback((key:string,vars?:Record<string,string|number>)=>t(lang,key,vars),[lang])
 const setPrefs=useCallback(async(patch:PrefsPatch)=>{
  const api=(globalThis as {window?:{api?:{prefs?:{set?:(p:PrefsPatch)=>Promise<Prefs>}}}}).window?.api?.prefs
  if(!api?.set){{const b=current??fallback;publish({...b,...patch,tune:{...b.tune,...patch.tune}} as Prefs)};return}
  const next=await api.set(patch);publish(next)
 },[])
 return {lang,t:tr,prefs,setPrefs}
}
