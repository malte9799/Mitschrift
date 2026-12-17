import type { HandbuchPage } from '@/app/handbuch/registry';
import { b, cloze, figure, h2, h3, kbd, note, noteLink, ol, p, table, tip, toggle, ul } from '@/app/handbuch/blocks';

const page: HandbuchPage = {
  key: 'lernmodus',
  title: 'Lernmodus',
  parent: 'main',
  order: 40,
  section: 'learn',
  art: 'learn',
  demo: 'learn',
  blurb: 'Aus Notizen wird Übung – mit Wiederholungsplan.',
  doc: () => ({
    type: 'doc',
    content: [
      p('Notizen schreibt man meistens, um sich später an etwas zu erinnern. Der Lernmodus hilft genau dabei: Er macht aus einer fertigen Notiz eine Übung, mit der du dich selbst abfragst – statt den Text nur noch einmal durchzulesen.'),

      h2('Umschalten'),
      p('Oben in der Mitte jeder Notiz sitzt der Schalter ', b('Bearbeiten | Lernen'), '. Alternativ:'),
      ul(
        [kbd('⌃⌘L'), ' – in den Lernmodus wechseln.'],
        [kbd('⌃⌘E'), ' – zurück zum Bearbeiten.'],
        [b('Darstellung → Lernmodus'), ' bzw. ', b('Bearbeitungsmodus'), ' in der Menüleiste.'],
      ),
      p('Jede Notiz öffnet sich zunächst im Bearbeiten-Modus. Im Lernmodus erinnert dich ein schmaler Hinweis unter dem Titel daran, wo du bist.'),

      h2('Was sich im Lernmodus ändert'),
      p('Die Notiz ist jetzt schreibgeschützt – du kannst also nichts versehentlich verändern. Titel, Tags und die Block-Leiste sind gesperrt bzw. ausgeblendet. Dafür werden diese Blöcke lebendig:'),
      table(
        ['Block', 'Im Bearbeiten-Modus', 'Im Lernmodus'],
        [b('Lücke'), 'Hervorgehobenes Wort', 'Eingabefeld mit Prüfung und „Lösung zeigen“'],
        [b('Karteikarten'), 'Liste von Vorder- und Rückseiten', 'Gemischter Stapel zum Umdrehen, mit „Gewusst“ und „Nochmal“'],
        [b('Quiz'), 'Fragen und Antworten zum Bearbeiten', 'Fragen nacheinander, mit Rückmeldung, Erklärung und Auswertung'],
        [b('Toggle-Liste'), 'Aufgeklappt, wie du sie verlassen hast', 'Startet immer zugeklappt'],
        [b('Zeitstrahl'), 'Daten bearbeiten', 'Mit „Daten verdecken“ Jahreszahlen selbst abfragen'],
      ),
      p('Alle anderen Blöcke – Diagramme, Plotter, Tabellen, Bilder – bleiben bedienbar: Du kannst im Plotter weiter an Reglern ziehen, Galerien durchblättern und Bilder in der Großansicht öffnen.'),

      h2('Probier es hier aus'),
      p('Tippe oben auf ', b('Lernmodus ausprobieren'), ' – dann werden die Blöcke hier zu Übungen. Fang mit den Lücken an und drück ', kbd('↵'), ':'),
      p('Am 9. November 1989 fiel die ', cloze('Berliner Mauer'), '. Knapp ein Jahr später, am ', cloze('3. Oktober'), ' 1990, trat die DDR der ', cloze('Bundesrepublik'), ' bei.'),
      toggle('Warum fiel die Mauer ausgerechnet am 9. November 1989?', p('Durch ein Missverständnis: Günter Schabowski verkündete auf einer Pressekonferenz eine neue Reiseregelung und sagte auf Nachfrage, sie gelte „sofort, unverzüglich“. Noch am Abend drängten Tausende an die Grenzübergänge, bis die Wachen öffneten.')),

      p('Karteikarten: umdrehen, dann „Gewusst“ oder „Nochmal“.'),
      {
        type: 'flashcards',
        attrs: {
          cards: [
            { front: 'Montagsdemonstrationen', back: 'Friedliche Proteste in Leipzig ab September 1989 – „Wir sind das Volk!“' },
            { front: 'Schabowski', back: 'SED-Politiker, der am 9. November 1989 versehentlich die sofortige Grenzöffnung verkündete.' },
            { front: 'Zwei-plus-Vier-Vertrag', back: 'Vertrag von 1990 zwischen beiden deutschen Staaten und den vier Siegermächten – der Weg zur Einheit.' },
            { front: 'Tag der Deutschen Einheit', back: '3. Oktober 1990: Die DDR tritt der Bundesrepublik bei.' },
          ],
        },
      },
      p('Quiz: eine Antwort wählen, die Erklärung lesen, weiter.'),
      {
        type: 'quiz',
        attrs: {
          questions: [
            {
              question: 'In welcher Stadt begannen 1989 die Montagsdemonstrationen?',
              options: ['Berlin', 'Leipzig', 'Dresden'],
              correct: 1,
              why: 'In Leipzig, nach den Friedensgebeten in der Nikolaikirche. Am 9. Oktober 1989 zogen dort rund 70 000 Menschen friedlich durch die Stadt.',
            },
            {
              question: 'Wer war Bundeskanzler, als Deutschland 1990 wiedervereinigt wurde?',
              options: ['Willy Brandt', 'Helmut Schmidt', 'Helmut Kohl', 'Gerhard Schröder'],
              correct: 2,
              why: 'Helmut Kohl (CDU) – er legte im November 1989 einen Zehn-Punkte-Plan zur Einheit vor.',
            },
          ],
        },
      },
      p('Zuordnen: Antwort anklicken, dann die passende Zeile.'),
      {
        type: 'matching',
        attrs: {
          pairs: [
            { left: '1949', right: 'Gründung von BRD und DDR' },
            { left: '1961', right: 'Bau der Berliner Mauer' },
            { left: '1989', right: 'Fall der Mauer' },
            { left: '1990', right: 'Deutsche Einheit' },
          ],
        },
      },
      p('Reihenfolge: mit den Pfeilen sortieren, dann prüfen.'),
      {
        type: 'ordering',
        attrs: {
          question: 'Bring die Ereignisse des Herbstes 1989 in die richtige Reihenfolge.',
          items: ['Massenflucht über Ungarn', 'Große Montagsdemonstration in Leipzig', 'Rücktritt Erich Honeckers', 'Öffnung der Grenzübergänge in Berlin'],
        },
      },

      h2('So lernst du mit Mitschrift'),
      p('Ein Vorschlag, wie du aus einer Mitschrift eine Lernnotiz machst:'),
      figure('cycle'),
      ol(
        [b('Mitschreiben'), ' – im Unterricht einfach tippen, ohne an das Lernen zu denken.'],
        [b('Aufbereiten'), ' – zu Hause die wichtigsten Begriffe als Lücken markieren (', kbd('⇧⌘L'), '), Fragen in Toggle-Listen packen und Fachbegriffe als Karteikarten sammeln.'],
        [b('Abfragen'), ' – in den Lernmodus wechseln und versuchen, alles aus dem Kopf zu beantworten, bevor du nachschaust.'],
        [b('Wiederholen'), ' – nach ein paar Tagen erneut abfragen. Was sitzt, kannst du seltener wiederholen; was nicht sitzt, öfter.'],
      ),
      tip('Die Vorlage ', b('Klausur-Vorbereitung'), ' bringt eine Sammlung mit, in der du für jedes Thema den Status („Offen“, „Lerne ich gerade“, „Sitzt“) und ein Datum „Wiederholen am“ festhältst – samt Board- und Kalender-Ansicht. Du findest sie über den Pfeil neben ', b('Neues Dokument'), ' (', noteLink('vorlagen', 'Vorlagen & Schnellerfassung'), ').'),

      h3('Lernen mit dem Glossar'),
      p('Auch dein ', noteLink('glossar', 'Glossar'), ' hat eine Abfrage: Mitschrift zeigt dir eine Abkürzung, und du überlegst, wofür sie steht – oder umgekehrt.'),
      h3('Lernen vor Publikum'),
      p('Im ', noteLink('praesentieren', 'Präsentationsmodus'), ' funktionieren Karteikarten, Quiz und Plotter ebenfalls. So kannst du eine Notiz als Referat oder als Quiz für die Lerngruppe zeigen.'),
      note('Der Lernmodus in der Notiz speichert keinen Lernstand: Wenn du die Notiz neu öffnest, beginnen Lücken, Karten und Quiz wieder von vorn. Für Karteikarten gibt es dafür die Wiederholung unten.'),

      h2('Karten wiederholen'),
      figure('curve', 'Jede Wiederholung zur rechten Zeit flacht das Vergessen ab (schematisch).'),
      p('Unter ', b('Lernen'), ' in der Seitenleiste (', kbd('⌃⌘R'), ') sammelt Mitschrift die Karteikarten ', b('aller'), ' Notizen und sagt dir, welche heute dran sind. Das Verfahren heißt ', b('Spaced Repetition'), ': Eine Karte, die sitzt, kommt erst nach Tagen oder Wochen wieder; eine, die du vergisst, früher. So lernst du mit wenig Zeit am meisten.'),
      ol(
        ['Öffne ', b('Lernen'), '. Oben stehen die fälligen und neuen Karten, deine Serie (Tage in Folge) und eine Vorschau auf die nächsten sieben Tage.'],
        ['Klicke auf ', b('Karten lernen'), ' – oder bei einem einzelnen Stapel auf ', b('Lernen'), '.'],
        ['Lies die Frage, überlege, dreh die Karte um (', kbd('Leertaste'), ') und bewerte ehrlich: ', b('Nochmal'), ' (1), ', b('Schwer'), ' (2), ', b('Gut'), ' (3) oder ', b('Leicht'), ' (4). Auf den Knöpfen steht, wann die Karte wiederkommt.'],
      ),
      p('Hinter den Kulissen arbeitet ', b('FSRS'), ', ein modernes Verfahren, das für jede Karte schätzt, wie stabil sie im Gedächtnis sitzt, und die nächste Wiederholung auf den Zeitpunkt legt, an dem du sie noch mit etwa 90 % Wahrscheinlichkeit weißt. „Nochmal“ bringt die Karte noch in derselben Sitzung wieder.'),
      ul(
        [b('Neue Karten pro Tag:'), ' begrenzt, wie viele unbekannte Karten täglich dazukommen (Standard 20), damit der Stapel nicht überläuft.'],
        [b('Behaltensquote:'), ' höher heißt häufiger wiederholen und weniger vergessen.'],
        [b('Eine Karte behält ihren Lernstand, solange ihre Vorderseite gleich bleibt.'), ' Änderst du die Frage, zählt sie als neue Karte.'],
      ),
      h3('Lernplan zur Klausur'),
      p('Legst du im ', noteLink('kalender', 'Kalender'), ' einen Termin an und setzt das Häkchen ', b('Klausur / Prüfung'), ', plant Mitschrift auf den Tag hin. Wähle beim Termin die Notiz mit den Karten oder passende Tags – ohne Auswahl gelten alle Karten.'),
      ul(
        ['Auf der Lernen-Seite steht unter ', b('Klausuren'), ', wie viele Karten schon sitzen und wie viele neue du pro Tag brauchst, um rechtzeitig fertig zu werden.'],
        ['Reicht dein Tageslimit dafür nicht, hebt Mitschrift es an.'],
        ['Jede Wiederholung liegt höchstens halb so weit weg wie die Klausur, die letzte spätestens am Vortag – so kommt jede Karte vor dem Termin noch mehrmals dran.'],
      ),
      tip('Der Lernstand liegt wie deine Notizen im Speicher (auch im Ordner unter ', b('.mitschrift/lernstand.json'), ') und steckt im Backup. Einstellungen und Serie gelten nur für dieses Gerät.'),
    ],
  }),
};

export default page;
