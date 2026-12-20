import type { Field } from '@/blocks/collection/model';

/** Wert einer Eigenschaft: wie eine Zelle der Sammlung (Text, Zahl, Ja/Nein, Datum „YYYY-MM-DD“, Options-ID(s) …). */
export type PropValue = string | number | boolean | string[] | null;

/**
 * Definition einer Eigenschaft (Typ, Optionen, Formel …) – gilt für alle Notizen. Dieselbe Form wie ein Feld einer
 * Sammlung, damit Notizen direkt als Zeilen einer Sammlung angezeigt werden können.
 */
export type PropertyDef = Field;

/** Lernstand einer Karteikarte (FSRS). `id` = Notiz-ID + Kartenschlüssel, siehe `learn/cards.ts`. */
export interface CardReview {
  id: string;
  noteId: string;
  /** 0 neu · 1 lernt · 2 wiederholt · 3 wieder lernen */
  state: 0 | 1 | 2 | 3;
  /** Fällig ab (ms). */
  due: number;
  /** Stabilität in Tagen: nach so vielen Tagen sinkt die Abrufwahrscheinlichkeit auf 90 %. */
  stability: number;
  /** Schwierigkeit 1–10. */
  difficulty: number;
  reps: number;
  lapses: number;
  /** Letzte Wiederholung (ms). */
  last: number;
}

/** Eine Mitschrift. `content` ist das Tiptap-JSON als String. */
export interface Note {
  id: string;
  title: string;
  content: string;
  /**
   * Ordner als Pfad („Schule/Mathe“), `null` = kein Ordner. Gilt nur für Notizen der obersten Ebene:
   * Unterseiten liegen dort, wo ihre oberste Notiz liegt (siehe `app/folders.ts`).
   */
  folder: string | null;
  /** Übergeordnete Notiz (Verschachtelung); `null`/fehlend = oberste Ebene. */
  parentId?: string | null;
  tags: string[];
  /** Eigenschaften der Notiz, je Eigenschafts-ID. Eine vorhandene Taste ohne Wert heißt: für diese Notiz eingeblendet. */
  props?: Record<string, PropValue>;
  starred: boolean;
  /** Als Vorlage markiert: erscheint unter „Neue Notiz aus Vorlage“. */
  template?: boolean;
  createdAt: number;
  updatedAt: number;
}

/** Ein Ordner. `path` enthält die Oberordner („Schule/Mathe“); der letzte Teil ist sein Name. */
export interface FolderDef {
  path: string;
  /** Schlüssel aus `app/folderIcons.ts`; fehlt = Ordner-Symbol. */
  icon?: string;
  /** Farbton wie bei Tags oder eine eigene Farbe („#rrggbb“). */
  color?: string;
  description?: string;
}

/** Früherer Stand einer Notiz (Versionsverlauf). `at` ist der Zeitpunkt, zu dem dieser Stand zuletzt bearbeitet wurde. */
export interface NoteVersion {
  id: string;
  noteId: string;
  at: number;
  title: string;
  content: string;
}

/**
 * Zweite, abweichende Fassung einer Notiz, wie sie Sync-Dienste als „Konfliktkopie“ anlegen
 * (gleiche Notiz-ID, andere Datei). Nur der Ordner-Speicher kennt so etwas.
 */
export interface NoteConflict {
  /** Stabiler Schlüssel (Dateiname ohne Endung). */
  key: string;
  noteId: string;
  /** Die abweichende Fassung aus der Konfliktdatei. */
  theirs: Note;
  /** Dateiname, zur Anzeige. */
  file: string;
}

export type ConflictChoice = 'mine' | 'theirs' | 'both';

/** Notiz im Papierkorb – mit Zeitpunkt des Löschens. */
export type TrashedNote = Note & { trashedAt: number };

export type NotePatch = Partial<Pick<Note, 'title' | 'content' | 'folder' | 'parentId' | 'tags' | 'props' | 'starred' | 'template'>>;

/** Farbton eines Tags; die konkreten Werte (hell/dunkel) stehen in tokens.css. */
export type TagColor = 'teal' | 'blue' | 'green' | 'orange' | 'purple' | 'graphite' | 'red' | 'pink' | 'amber';

/** Tag für Notizen, z. B. ein Schulfach. Notizen speichern die Tag-IDs in `tags`. */
export interface Tag {
  id: string;
  name: string;
  color: TagColor;
  createdAt: number;
}

export type TagPatch = Partial<Pick<Tag, 'name' | 'color'>>;

/** Gespeicherter Block-Ausschnitt, einfügbar über das Slash-Menü. */
export interface Snippet {
  id: string;
  name: string;
  content: string;
  createdAt: number;
}

/** Glossar-Eintrag, z. B. eine Abkürzung („DNS“ → „Domain Name System“). Wird in allen Notizen erkannt. */
export interface Term {
  id: string;
  /** Wie er im Text steht: „DNS“, „TCP/IP“, „Firewall“. */
  term: string;
  /** Ausgeschrieben bzw. Kurzbedeutung. */
  expansion: string;
  /** Längere Erklärung (optional). */
  definition: string;
  /** Tags (IDs). */
  tags: string[];
  createdAt: number;
  updatedAt: number;
}

export type TermPatch = Partial<Pick<Term, 'term' | 'expansion' | 'definition' | 'tags'>>;

/** Woher ein Termin stammt. Von Hand angelegte Termine sind `manual`; Integrationen liefern den Rest. */
export type CalendarSource = 'manual' | 'untis' | 'itslearning' | 'ical';

/** Ein Termin im Kalender, optional mit einer Notiz verknüpft. */
export interface CalendarEvent {
  id: string;
  title: string;
  /** Datum als „YYYY-MM-DD“ (lokal, ohne Uhrzeit-Zeitzonen-Ärger). */
  date: string;
  /** „HH:MM“, oder leer für einen ganztägigen Termin. */
  time: string;
  /** „HH:MM“, oder leer ohne bekanntes Ende (z. B. bei manuellen Terminen). */
  endTime: string;
  notes: string;
  noteId: string | null;
  tags: string[];
  /** Herkunft; `manual` ist von Hand angelegt und in der Kalender-UI editierbar. */
  source: CalendarSource;
  /** Erledigt (z. B. abgehakte Aufgabe/Kanban-Karte mit Fälligkeitsdatum). Fehlt bei älteren Terminen = false. */
  completed: boolean;
  /** Klausur/Prüfung: Karten der verknüpften Notiz bzw. Tags werden darauf hin geplant (Lernen). */
  exam?: boolean;
  createdAt: number;
  updatedAt: number;
}

export type CalendarEventPatch = Partial<Pick<CalendarEvent, 'title' | 'date' | 'time' | 'endTime' | 'notes' | 'noteId' | 'tags' | 'completed' | 'exam'>>;

/** Gespeicherte Datei; `name`/`mimeType`/`size` fehlen bei älteren Einträgen (z. B. Bildern vor diesem Feld). */
export interface StoredFile {
  id: string;
  blob: Blob;
  name?: string;
  mimeType?: string;
  size?: number;
}

/**
 * Speicher-Grenze der App: IndexedDB (`idbAdapter`) oder ein vom Nutzer gewählter Ordner
 * (`vault/folderAdapter`, File System Access API) implementieren dieselbe Schnittstelle.
 */
export interface StorageAdapter {
  listNotes(): Promise<Note[]>;
  getNote(id: string): Promise<Note | undefined>;
  /** `createdAt`: nur für Übernahmen (Transfer, Import) – sonst „jetzt“. */
  createNote(init?: NotePatch & { createdAt?: number }): Promise<Note>;
  updateNote(id: string, patch: NotePatch): Promise<Note | undefined>;
  /**
   * Nur für den Sync: Änderungen eines anderen Geräts übernehmen, mit dessen Zeitstempel (`updateNote` setzt immer „jetzt“,
   * dann sähe jede abgeglichene Notiz frisch bearbeitet aus). Ruft keine Sync-Hooks auf, wenn man den Adapter direkt nutzt.
   */
  putSynced?(id: string, patch: Partial<Note>): Promise<Note | undefined>;
  /** Verschiebt die Notiz in den Papierkorb; ihre Unterseiten rücken eine Ebene nach oben. */
  deleteNote(id: string): Promise<void>;
  /** Notizen im Papierkorb, zuletzt gelöschte zuerst. */
  listTrash(): Promise<TrashedNote[]>;
  /** Holt eine Notiz aus dem Papierkorb zurück (ohne Eltern-Notiz, falls diese nicht mehr existiert). */
  restoreNote(id: string): Promise<Note | undefined>;
  /** Löscht eine Notiz aus dem Papierkorb endgültig. */
  purgeNote(id: string): Promise<void>;

  /** Offene Sync-Konflikte (immer leer im Browser-Speicher). */
  listConflicts(): Promise<NoteConflict[]>;
  /** `mine`: Konfliktdatei verwerfen · `theirs`: ihre Fassung übernehmen · `both`: ihre Fassung als eigene Notiz behalten. */
  resolveConflict(key: string, choice: ConflictChoice): Promise<void>;

  /** Frühere Stände einer Notiz, neueste zuerst. */
  listVersions(noteId: string): Promise<NoteVersion[]>;
  /** Legt einen Stand ab; behält pro Notiz nur die `keep` neuesten. */
  addVersion(version: Omit<NoteVersion, 'id'>, keep: number): Promise<void>;
  /** Entfernt alle Stände einer Notiz (z. B. beim endgültigen Löschen). */
  deleteVersions(noteId: string): Promise<void>;

  /** Definitionen aller Eigenschaften, in Anzeigereihenfolge. */
  listProperties(): Promise<PropertyDef[]>;
  /** Ersetzt die Definitionen. Werte in Notizen bleiben (auch von entfernten Eigenschaften) unberührt. */
  saveProperties(list: PropertyDef[]): Promise<void>;

  /** Angelegte Ordner mit Aussehen. Ordner mit Notizen ergeben sich auch aus `Note.folder`, leere nur hieraus. */
  listFolders(): Promise<FolderDef[]>;
  saveFolders(list: FolderDef[]): Promise<void>;

  /** Lernstände aller Karteikarten. */
  listReviews(): Promise<CardReview[]>;
  /** Fügt Stände hinzu bzw. ersetzt sie (nach `id`) und entfernt die unter `removeIds`. */
  saveReviews(upserts: CardReview[], removeIds?: string[]): Promise<void>;

  listTags(): Promise<Tag[]>;
  createTag(name: string, color: TagColor): Promise<Tag>;
  updateTag(id: string, patch: TagPatch): Promise<Tag | undefined>;
  /** Nur für den Sync: legt Tags mit ihrer ID an bzw. ersetzt sie. Verweise bleiben unberührt. */
  putTags(list: Tag[]): Promise<void>;
  /** Löscht das Tag und entfernt es aus allen Notizen. */
  deleteTag(id: string): Promise<void>;
  /** Vereint zwei Tags zu einem: Alle Verweise auf `sourceId` (Notizen, Glossar, Termine) gehen auf `targetId` über, `sourceId` verschwindet. */
  mergeTag(sourceId: string, targetId: string): Promise<void>;

  listSnippets(): Promise<Snippet[]>;
  createSnippet(name: string, content: string): Promise<Snippet>;
  deleteSnippet(id: string): Promise<void>;

  listTerms(): Promise<Term[]>;
  createTerm(init: TermPatch & { term: string }): Promise<Term>;
  updateTerm(id: string, patch: TermPatch): Promise<Term | undefined>;
  deleteTerm(id: string): Promise<void>;

  listEvents(): Promise<CalendarEvent[]>;
  createEvent(init: CalendarEventPatch & { date: string }): Promise<CalendarEvent>;
  updateEvent(id: string, patch: CalendarEventPatch): Promise<CalendarEvent | undefined>;
  deleteEvent(id: string): Promise<void>;
  /**
   * Ersetzt alle Termine einer Integrationsquelle (z. B. `untis`) durch die frisch abgerufenen.
   * Von Hand angelegte Termine (`manual`) bleiben unberührt.
   */
  replaceSyncedEvents(source: Exclude<CalendarSource, 'manual'>, events: CalendarEvent[]): Promise<void>;

  putFile(blob: Blob, meta?: { name?: string; mimeType?: string }): Promise<string>;
  getFile(id: string): Promise<Blob | undefined>;
  /** Nur die Metadaten (ohne den Blob), z. B. für die Anzeige eines Anhangs. */
  getFileMeta(id: string): Promise<Omit<StoredFile, 'blob'> | undefined>;
  /** Alle gespeicherten Dateien (nur Metadaten) – für die Dateiverwaltung. */
  listFiles(): Promise<Omit<StoredFile, 'blob'>[]>;
  /** Löscht eine Datei endgültig. Verweise in Notizen laufen danach ins Leere – das prüft der Aufrufer. */
  deleteFile(id: string): Promise<void>;

  /** Kompletter Inhalt des Speichers, z. B. für ein Backup. */
  dumpAll(): Promise<StorageDump>;
  /**
   * Führt einen Dump mit dem Bestand zusammen: Notizen gewinnen bei gleicher ID die
   * jüngere Fassung, alles andere wird nur ergänzt. Es wird nie etwas gelöscht.
   */
  mergeAll(dump: StorageDump): Promise<MergeResult>;
}

export interface StorageDump {
  notes: Note[];
  tags: Tag[];
  snippets: Snippet[];
  files: StoredFile[];
  /** Fehlen in älteren Backups. */
  terms?: Term[];
  events?: CalendarEvent[];
  properties?: PropertyDef[];
  reviews?: CardReview[];
  folders?: FolderDef[];
}

export interface MergeResult {
  added: number;
  updated: number;
  skipped: number;
}
