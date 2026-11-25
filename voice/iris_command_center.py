"""Native command-center presentation; no audio, shell or network access."""
from datetime import datetime
from tkinter import ttk


class CommandCenterMixin:
    def setup_gui(self):
        tk = self.tk
        self.root = tk.Tk()
        self.root.withdraw()
        self.root.title('IRIS · Command Center')
        self.root.geometry('1280x820')
        self.root.minsize(960, 680)
        self.root.configure(bg=self.bg_color)
        self.root.grid_columnconfigure(0, weight=1)
        self.root.grid_rowconfigure(1, weight=1)
        self.root.attributes('-fullscreen', self.cfg.gui_fullscreen)
        self.root.bind('<Escape>', self.exit_fullscreen)
        self.root.bind('<Control-k>', self._focus_search)
        self.panel = '#1a2125'
        self.border = '#39474d'
        self.muted = '#b0bec3'
        self.dim_color = '#789095'
        style = ttk.Style(self.root)
        style.theme_use('clam')
        style.configure('Iris.Vertical.TScrollbar', background='#34434a', troughcolor=self.panel,
                        bordercolor=self.panel, lightcolor=self.panel, darkcolor=self.panel,
                        arrowcolor=self.muted, arrowsize=9)
        self._last_displayed = None
        self._last_status = None
        self.motion = tk.BooleanVar(value=False)
        self.compact = False

        header = tk.Frame(self.root, bg=self.bg_color)
        header.grid(row=0, column=0, sticky='ew', padx=24, pady=(18, 12))
        self.header_title = self._label(header, 'IRIS', 24, self.text_color)
        self.header_title.configure(font=('Segoe UI Semibold', 24))
        self.header_title.pack(side='left')
        self.header_section = self._label(header, '  /  COMMAND CENTER', 10, self.muted)
        self.header_section.pack(side='left', padx=(4, 0))
        self.compact_button = self._button(header, 'Συμπαγής προβολή', self.toggle_compact)
        self.compact_button.pack(side='right')
        self._label(header, 'EL  /  LOCAL ASR   ', 10, self.secondary_color).pack(side='right')

        self.body = tk.Frame(self.root, bg=self.bg_color)
        self.body.grid(row=1, column=0, sticky='nsew', padx=24)
        self.body.grid_rowconfigure(0, weight=1)
        self.body.grid_columnconfigure(1, weight=1)
        self.sidebar = self._panel(self.body)
        self.sidebar.grid(row=0, column=0, sticky='nsew', padx=(0, 14))
        self.center = self._panel(self.body)
        self.center.grid(row=0, column=1, sticky='nsew')
        self.details = self._panel(self.body)
        self.details.grid(row=0, column=2, sticky='nsew', padx=(14, 0))
        self.sidebar.configure(width=225)
        self.details.configure(width=245)

        self._label(self.sidebar, '01  /  ΕΝΤΟΛΕΣ', 11, self.primary_color).pack(anchor='w', padx=16, pady=16)
        self.query = tk.StringVar()
        self.search = tk.Entry(self.sidebar, textvariable=self.query, bg=self.bg_color, fg=self.text_color,
            insertbackground=self.primary_color, relief='flat', font=('Segoe UI', 11), width=23)
        self.search.pack(fill='x', padx=16, ipady=8)
        self._label(self.sidebar, 'Αναζήτηση · Ctrl+K', 9, self.muted).pack(anchor='w', padx=16, pady=(4, 12))
        self.command_list = tk.Frame(self.sidebar, bg=self.panel)
        self.command_list.pack(fill='x', padx=12)
        self.query.trace_add('write', lambda *_: self.filter_commands())
        self.command_buttons = []

        self.canvas = tk.Canvas(self.center, bg=self.panel, height=205, highlightthickness=0)
        self.canvas.pack(fill='x', padx=12, pady=(8, 0))
        self.cx, self.cy = 250, 75
        self._create_orb()
        self.status_label = self.canvas.create_text(self.cx, 164, text='Σε αναμονή', fill=self.text_color,
            font=('Segoe UI', 12), width=420)
        self.transcript_label = None
        self.canvas.bind('<Configure>', self._resize_orb)
        self._label(self.center, '02  /  ΡΟΗ ΚΕΙΜΕΝΟΥ', 10, self.primary_color).pack(anchor='w', padx=18, pady=(0, 8))
        self.history = self._text_box(self.center, 12)
        self.history.tag_configure('stamp', foreground=self.primary_color, font=('Segoe UI', 9))
        self.history.tag_configure('body', foreground=self.text_color, spacing3=14)
        self.history_note = self._label(self.center, 'Μόνο αυτή η συνεδρία · χωρίς νέα αποθήκευση ιστορικού', 9, self.muted, wraplength=350)
        self.history_note.pack(side='bottom', before=self.history.master, anchor='w', padx=18, pady=8)
        editor = tk.Frame(self.center, bg=self.panel)
        editor.pack(side='bottom', before=self.history_note, fill='x', padx=16, pady=(0, 14))
        self.draft = tk.Entry(editor, bg=self.bg_color, fg=self.text_color, insertbackground=self.primary_color,
            relief='flat', font=('Segoe UI', 11))
        self.draft.pack(fill='x', ipady=9)
        self.draft_button = self._button(editor, 'Χρήση κειμένου για αντιγραφή / Pi')
        self.draft_button.pack(fill='x', pady=(6, 0))
        self.draft.bind('<Return>', lambda event: self.draft_button.invoke())

        self._label(self.details, '03  /  ΣΥΣΤΗΜΑ', 11, self.primary_color).pack(anchor='w', padx=16, pady=16)
        self.mode = tk.StringVar(value='meta')
        self.mode_buttons = []
        self._label(self.details, 'Meta OmniASR · Εντολές και υπαγόρευση', 10, self.primary_color).pack(anchor='w', padx=12)
        self.update_notice = tk.StringVar(value='Έλεγχος ενημερώσεων…')
        tk.Label(self.details, textvariable=self.update_notice, bg=self.panel, fg=self.muted,
            wraplength=250, justify='left', font=('Segoe UI', 9)).pack(anchor='w', padx=12)
        self.voice_test_button = self._button(self.details, 'Δοκιμή φωνής: OFF')
        self.voice_test_button.pack(anchor='w', padx=12, pady=(6, 0))
        self.auto_paste = tk.BooleanVar(value=self.cfg.auto_paste)
        tk.Checkbutton(self.details, text='Αυτόματη επικόλληση', variable=self.auto_paste,
            command=lambda: setattr(self.cfg, 'auto_paste', self.auto_paste.get()), bg=self.panel,
            fg=self.text_color, selectcolor=self.bg_color, activebackground=self.panel,
            activeforeground=self.text_color).pack(anchor='w', padx=12, pady=10)
        tk.Checkbutton(self.details, text='Ήπια κίνηση orb', variable=self.motion, bg=self.panel,
            fg=self.text_color, selectcolor=self.bg_color, activebackground=self.panel,
            activeforeground=self.text_color).pack(anchor='w', padx=12)
        info = f'ΜΙΚΡΟΦΩΝΟ\n{self.cfg.input_device or "Προεπιλογή Windows"}\n\nΦωνή: {self.cfg.tts_provider}\nAI: {"ενεργό" if self.cfg.ai_enabled else "ανενεργό · υπαγόρευση στο Pi"}'
        self._label(self.details, info, 10, self.muted, wraplength=210, justify='left').pack(anchor='w', padx=16, pady=14)
        self._label(self.details, 'ΔΡΑΣΤΗΡΙΟΤΗΤΑ', 10, self.primary_color).pack(anchor='w', padx=16, pady=8)
        self.activity = self._text_box(self.details, 8)
        self.activity.tag_configure('body', foreground=self.muted, spacing3=8)

        footer = tk.Frame(self.root, bg=self.bg_color)
        footer.grid(row=2, column=0, sticky='ew', padx=24, pady=12)
        self.toggle_button = self._button(footer, 'Ακρόαση · Ctrl+Alt+Space')
        self.copy_button = self._button(footer, 'Αντιγραφή')
        self.paste_button = self._button(footer, 'Επικόλληση στο Pi')
        self.cancel_button = self._button(footer, 'Ακύρωση φράσεων')
        for b in [self.toggle_button, self.copy_button, self.paste_button, self.cancel_button]:
            b.pack(side='left', padx=(0, 8))
        self.clear_button = self._button(footer, 'Καθαρισμός προβολής', self.clear_history)
        self.clear_button.pack(side='right')
        self.correct_button = self._button(self.command_list, 'Διόρθωση τελευταίου')
        self.corpus_button = self._button(self.command_list, 'Δείγματα φωνής')
        self.corpus_button.configure(state='disabled')
        for b in [self.correct_button, self.corpus_button]:
            b.pack(fill='x', pady=4)
            self.command_buttons.append(b)
        self.empty_commands = self._label(self.command_list, 'Δεν βρέθηκε εντολή.', 10, self.muted,
                                          wraplength=175, justify='left')
        self.voice_help_button = self._button(self.sidebar, 'Φωνητικές εντολές ↗', self.show_voice_help)
        self.voice_help_button.pack(fill='x', padx=12, pady=12)
        self.metrics = tk.StringVar(value='Χρόνοι: αναμονή για την πρώτη φράση')
        self.telemetry_label = tk.Label(self.root, textvariable=self.metrics, bg=self.bg_color, fg=self.muted,
            wraplength=900, font=('Segoe UI', 9))
        self.telemetry_label.grid(row=3, column=0, sticky='ew', padx=24, pady=(0, 12))
        self._animation_loop()
        self._drain_ui()

    def _label(self, parent, text, size, color, **kwargs):
        return self.tk.Label(parent, text=text, bg=parent.cget('bg'), fg=color,
            font=('Segoe UI', size), **kwargs)

    def _panel(self, parent):
        return self.tk.Frame(parent, bg=self.panel, highlightbackground=self.border, highlightthickness=1)

    def _button(self, parent, text, command=None):
        return self.tk.Button(parent, text=text, command=command, bg='#222a2e', fg=self.text_color,
            activebackground='#3c494b', activeforeground='#ffffff', disabledforeground='#819095',
            relief='flat', bd=0, padx=12, pady=7, font=('Segoe UI Semibold', 10), cursor='hand2',
            highlightthickness=1, highlightbackground=self.border, highlightcolor=self.primary_color)

    def _text_box(self, parent, height):
        frame = self.tk.Frame(parent, bg=self.panel)
        frame.pack(fill='both', expand=True, padx=16)
        box = self.tk.Text(frame, height=height, width=1, wrap='word', bg=self.panel,
            fg=self.text_color, relief='flat', state='disabled', font=('Segoe UI', 11),
            selectbackground='#344743', padx=2)
        box.pack(fill='both', expand=True, side='left')
        self._attach_scrollbar(box)
        return box

    def _attach_scrollbar(self, widget):
        scroll = ttk.Scrollbar(widget.master, style='Iris.Vertical.TScrollbar', command=widget.yview)

        def sync_scroll(first, last):
            scroll.set(first, last)
            if float(first) == 0 and float(last) == 1:
                if scroll.winfo_manager():
                    scroll.pack_forget()
            elif not scroll.winfo_manager():
                scroll.pack(side='right', fill='y', before=widget)

        widget.configure(yscrollcommand=sync_scroll)

    def _focus_search(self, event=None):
        if self.compact:
            self.toggle_compact()
        self.search.focus_set()
        return 'break'

    def filter_commands(self):
        import unicodedata
        def normalize(text):
            return ''.join(c for c in unicodedata.normalize('NFD', text.casefold()) if not unicodedata.combining(c))
        query = normalize(self.query.get().strip())
        self.empty_commands.pack_forget()
        found = 0
        for button in self.command_buttons:
            button.pack_forget()
            if query in normalize(button.cget('text')):
                button.pack(fill='x', pady=4)
                found += 1
        if not found:
            footer = (self.toggle_button, self.copy_button, self.paste_button, self.cancel_button, self.clear_button)
            match = next((b.cget('text') for b in footer if query in normalize(b.cget('text'))), None)
            self.empty_commands.configure(text=f'Στην κάτω μπάρα: {match}' if match else 'Δεν βρέθηκε εντολή.')
            self.empty_commands.pack(anchor='w', pady=10)

    def show_voice_help(self):
        from tkinter import messagebox
        messagebox.showinfo('Ίριδα · Φωνητικές εντολές',
            'Πες τη λέξη αφύπνισης σύμφωνα με τις ρυθμίσεις σου και μετά:\n\n'
            '• Με ακούς;\n• Τι ώρα είναι;\n• Τι μέρα είναι;\n• Τι μπορείς να κάνεις;\n'
            '• Άνοιξε το σημειωματάριο.\n• Άνοιξε την αριθμομηχανή.\n'
            '• Δείξε μου τα αρχεία.\n• Πήγαινε στο YouTube.\n'
            '• Άνοιξε Google, Gmail ή GitHub (μία σελίδα κάθε φορά).\n'
            '• Βάλε χρονόμετρο πέντε λεπτά (όσο η Ίριδα είναι ανοιχτή).\n'
            '• Πόσο μένει στο χρονόμετρο; / Ακύρωσε τα χρονόμετρα.\n'
            '• Θύμισέ μου αύριο στις δέκα να πάρω τηλέφωνο.\n'
            '• Κράτα σημείωση [κείμενο]. / Δείξε την τελευταία σημείωση.\n'
            '• Υπολόγισε δύο συν δύο. / Μετέτρεψε δύο κιλά σε γραμμάρια.\n'
            '• Δυνάμωσε / χαμήλωσε την ένταση.\n'
            '• Πληκτρολόγησε [το κείμενό σου].\n\n'
            'Οι παραπάνω εφαρμογές/σελίδες ανοίγουν χωρίς επιβεβαίωση μετά από σαφή εντολή.\n'
            'Υποστηρίζονται επίσης «βάλε μου», «φέρε», «ξεκίνα».\n'
            'Η υπαγόρευση/επικόλληση δεν εκτελεί εντολές και δεν πατά Enter.\n'
            'Αυτός ο οδηγός δεν εκτελεί τίποτα.', parent=self.root)

    def toggle_compact(self):
        self.compact = not self.compact
        if self.compact:
            self.sidebar.grid_remove()
            self.details.grid_remove()
        else:
            self.sidebar.grid()
            self.details.grid()
        self.compact_button.configure(text='Πλήρης προβολή' if self.compact else 'Συμπαγής προβολή')

    def _resize_orb(self, event):
        self.cx = event.width // 2
        self.canvas.coords(self.status_label, self.cx, 164)
        self.canvas.itemconfigure(self.status_label, width=max(180, event.width - 30))
        self._animate()

    def _animation_loop(self):
        if not self._closed:
            if self.root.winfo_viewable():
                self._animate()
            self.root.after(100, self._animation_loop)

    def _animate(self):
        color = self.accent_color if self.speaking else self.primary_color if self.listening else self.dim_color
        pulse = 3 * self._math.sin(self._time.monotonic() * 2) if self.motion.get() else 0
        for item, radius in [(self.orb_glow, 58 + pulse), (self.orb_main, 43), (self.orb_core, 8)]:
            self.canvas.coords(item, self.cx-radius, self.cy-radius, self.cx+radius, self.cy+radius)
            self.canvas.itemconfigure(item, **({'fill': color} if item == self.orb_core else {'outline': color}))

    def _append(self, box, text, tag='body'):
        box.configure(state='normal')
        box.insert('end', text, tag)
        # Bound session-only widgets; no persistent transcript store is added.
        lines = int(box.index('end-1c').split('.')[0])
        if lines > 500:
            box.delete('1.0', f'{lines - 499}.0')
        box.configure(state='disabled')
        box.see('end')

    def update_text(self, text):
        if not text or text == self._last_displayed:
            return
        self._last_displayed = text
        self._append(self.history, datetime.now().strftime('%H:%M:%S') + '  /  Κείμενο\n', 'stamp')
        self._append(self.history, text[:12000] + '\n\n')

    def set_status(self, status):
        self.canvas.itemconfigure(self.status_label, text=status if len(status) <= 140 else status[:137] + '…')
        if status != self._last_status:
            self._last_status = status
            self._append(self.activity, datetime.now().strftime('%H:%M:%S') + '  ' + status[:2000] + '\n\n')

    def clear_history(self):
        for box in (self.history, self.activity):
            box.configure(state='normal')
            box.delete('1.0', 'end')
            box.configure(state='disabled')
        self._last_displayed = self._last_status = None
        self.draft.delete(0, 'end')
        self.canvas.itemconfigure(self.status_label, text='Η προβολή καθάρισε · το τελευταίο κείμενο παραμένει διαθέσιμο για αντιγραφή.')
