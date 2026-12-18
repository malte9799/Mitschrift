import { useEffect, useMemo, useState } from 'react';
import { Link, useOutletContext, useSearchParams } from 'react-router-dom';
import { Icon } from '@/ui/Icon';
import { useNotes } from '@/hooks/useNotes';
import { useTags } from '@/hooks/useTags';
import type { CardReview } from '@/storage';
import { allCards, type LearnCard } from '@/learn/cards';
import { planFor } from '@/learn/plan';
import { examCap, type Exam } from '@/learn/exams';
import { openEventDialog, useEvents } from './eventStore';
import { GRADES, emptyReview, previewSpans, schedule, type Grade } from '@/learn/fsrs';
import { summarize } from '@/learn/queue';
import { loadLearnPrefs, resetReviews, saveLearnPrefs, saveReview, studyStats, useReviews, type LearnPrefs } from '@/learn/store';
import type { LayoutContext } from './AppLayout';
import { noteHref } from './noteLinks';
import { plural } from '@/ui/plural';
import { confirmDialog } from '@/ui/Dialog';

/** Lernen: fällige und neue Karteikarten aus allen Notizen, mit FSRS-Planer, Tagesstapel und Statistik. */
export function LearnPage() {
  const notes = useNotes();
  const tags = useTags();
  const reviews = useReviews();
  const events = useEvents();
  const [params, setParams] = useSearchParams();
  const { sidebarOpen, toggleSidebar } = useOutletContext<LayoutContext>();
  const [prefs, setPrefs] = useState<LearnPrefs>(loadLearnPrefs);
  const [session, setSession] = useState<LearnCard[] | null>(null);
  // Zähler, damit die Statistik nach einer Sitzung neu gelesen wird.
  const [tick, setTick] = useState(0);
  const noteFilter = params.get('note');
  const tagFilter = params.get('tag');

  useEffect(() => {
    document.title = 'Lernen – Mitschrift';
  }, []);

  const scoped = useMemo(() => {
    let list = notes ?? [];
    if (noteFilter) list = list.filter((n) => n.id === noteFilter);
    if (tagFilter) list = list.filter((n) => n.tags.includes(tagFilter));
    return list;
  }, [notes, noteFilter, tagFilter]);

  const now = Date.now();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- tick: nach einer Sitzung neu lesen
  const stats = useMemo(() => studyStats(), [tick, reviews]);
  const everything = useMemo(() => allCards(notes ?? []), [notes]);
  const plan = useMemo(() => (notes && reviews ? planFor(notes, scoped, reviews, events ?? [], prefs, stats, now) : null), [notes, scoped, reviews, events, prefs, stats, now]);
  const sum = plan?.summary ?? null;
  const cards = plan?.cards ?? [];
  const exams = plan?.exams ?? [];
  const freshLeft = plan?.freshLeft ?? 0;
  const total = useMemo(() => (reviews && plan ? summarize(everything, reviews, now, freshLeft) : null), [everything, reviews, plan, freshLeft, now]);

  /** Karten je Notiz: fällig / neu. */
  const decks = useMemo(() => {
    if (!reviews) return [];
    const byNote = new Map<string, LearnCard[]>();
    for (const c of everything) byNote.set(c.noteId, [...(byNote.get(c.noteId) ?? []), c]);
    return [...byNote.entries()]
      .map(([noteId, list]) => ({ noteId, title: list[0].noteTitle, count: list.length, ...summarize(list, reviews, now, Infinity) }))
      .sort((a, b) => b.due.length - a.due.length || b.fresh.length - a.fresh.length || a.title.localeCompare(b.title, 'de'));
  }, [everything, reviews, now]);

  const tagById = new Map((tags ?? []).map((t) => [t.id, t]));
  const todo = sum ? [...sum.due, ...sum.fresh] : [];
  const maxForecast = Math.max(1, ...(sum?.forecast ?? [0]));

  function setScope(next: { note?: string | null; tag?: string | null }) {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) (v ? p.set(k, v) : p.delete(k));
    setParams(p, { replace: true });
  }

  function changePrefs(patch: Partial<LearnPrefs>) {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    saveLearnPrefs(next);
  }

  return (
    <div className="gl-screen">
      <header className="note-bar graph-bar">
        <div className="note-bar-left">
          <button type="button" className="icon-btn" onClick={toggleSidebar} aria-label={sidebarOpen ? 'Seitenleiste ausblenden' : 'Seitenleiste einblenden'}>
            <Icon name="menu" />
          </button>
          <h1 className="graph-title">Lernen</h1>
          {total && <span className="graph-stats">{plural(everything.length, 'Karte', 'Karten')}</span>}
        </div>
      </header>

      <main className="gl-page learn-page">
        {session ? (
          <Session
            cards={session}
            reviews={reviews!}
            retention={prefs.retention}
            exams={exams}
            onClose={() => {
              setSession(null);
              setTick((t) => t + 1);
            }}
          />
        ) : !notes || !reviews || !sum ? null : everything.length === 0 ? (
          <div className="learn-empty">
            <Icon name="cards" />
            <h2>Noch keine Karteikarten</h2>
            <p>Lege in einer Notiz mit <strong>/karteikarten</strong> einen Stapel an. Hier erscheinen dann alle Karten – und Mitschrift sagt dir, wann du sie wiederholen solltest.</p>
          </div>
        ) : (
          <>
            <section className="learn-hero">
              <div className="learn-tiles">
                <Tile value={sum.due.length} label="Fällig" accent />
                <Tile value={sum.fresh.length} label={sum.freshTotal > sum.fresh.length ? `Neu (von ${sum.freshTotal})` : 'Neu'} />
                <Tile value={stats.today} label="Heute gelernt" />
                <Tile value={stats.streak} label={stats.streak === 1 ? 'Tag in Folge' : 'Tage in Folge'} />
              </div>
              <div className="learn-go">
                <button type="button" className="b-btn b-btn-primary learn-start" disabled={todo.length === 0} onClick={() => setSession(todo)}>
                  <Icon name="cards" /> {todo.length ? `${plural(todo.length, 'Karte', 'Karten')} lernen` : 'Heute ist nichts fällig'}
                </button>
                <div className="learn-scope">
                  <select value={tagFilter ?? ''} aria-label="Nach Tag filtern" onChange={(e) => setScope({ tag: e.target.value || null, note: null })}>
                    <option value="">Alle Tags</option>
                    {(tags ?? []).map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                  {noteFilter && (
                    <button type="button" className="b-btn" onClick={() => setScope({ note: null })}>
                      Nur „{notes.find((n) => n.id === noteFilter)?.title || 'Ohne Titel'}“ <Icon name="x" />
                    </button>
                  )}
                </div>
              </div>
            </section>

            <section className="learn-block">
              <h3>Nächste 7 Tage</h3>
              <div className="learn-forecast" role="img" aria-label={`Fällig: ${sum.forecast.join(', ')}`}>
                {sum.forecast.map((n, i) => (
                  <div key={i} className="learn-bar">
                    <span className="learn-bar-n">{n || ''}</span>
                    <span className="learn-bar-fill" style={{ height: `${(n / maxForecast) * 100}%` }} />
                    <span className="learn-bar-l">{i === 0 ? 'Heute' : new Date(now + i * 86_400_000).toLocaleDateString('de-DE', { weekday: 'short' })}</span>
                  </div>
                ))}
              </div>
              <p className="learn-note">
                {sum.learned} von {cards.length} Karten angelernt, {sum.mature} davon sicher (Abstand ab 3 Wochen).
              </p>
            </section>

            <section className="learn-block">
              <h3>Klausuren</h3>
              {exams.length === 0 ? (
                <p className="learn-note">Lege im Kalender eine Klausur an (Notiz oder Tags dazu wählen): Mitschrift verteilt dann neue Karten über die Tage und achtet darauf, dass jede Karte vor dem Termin noch ein paar Mal drankommt.</p>
              ) : (
                <ul className="learn-exams">
                  {exams.map((x) => {
                    const fresh = x.cards.filter((c) => (reviews.get(c.key)?.state ?? 0) === 0).length;
                    const learned = x.cards.length - fresh;
                    const perDay = fresh ? Math.ceil(fresh / Math.max(1, x.daysLeft - 3)) : 0;
                    return (
                      <li key={x.event.id}>
                        <button type="button" className="learn-exam-title" onClick={() => openEventDialog({ id: x.event.id })}>
                          {x.event.title}
                        </button>
                        <span className="learn-exam-days">{x.daysLeft === 0 ? 'heute' : x.daysLeft === 1 ? 'morgen' : `in ${x.daysLeft} Tagen`}</span>
                        <span className="learn-exam-info">
                          {x.cards.length === 0
                            ? 'Keine Karteikarten zugeordnet'
                            : `${learned} von ${x.cards.length} Karten angelernt${fresh ? ` · ca. ${perDay} neue pro Tag nötig` : ' · alles angelernt'}`}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
              <button type="button" className="b-btn" onClick={() => openEventDialog({ date: new Date().toLocaleDateString('sv-SE'), exam: true })}>
                <Icon name="plus" /> Klausur anlegen
              </button>
            </section>

            <section className="learn-block">
              <h3>Stapel</h3>
              <ul className="learn-decks">
                {decks.map((d) => {
                  const n = notes.find((x) => x.id === d.noteId);
                  return (
                    <li key={d.noteId}>
                      <Link to={noteHref(d.noteId)} className="learn-deck-title">
                        {d.title}
                      </Link>
                      <span className="learn-deck-tags">
                        {n?.tags.map((id) => tagById.get(id)).filter(Boolean).slice(0, 3).map((t) => (
                          <span key={t!.id} className="tag-dot" data-color={t!.color} title={t!.name} />
                        ))}
                      </span>
                      <span className="learn-deck-count" title={`${d.count} Karten`}>
                        <b className={d.due.length ? 'is-due' : undefined}>{d.due.length}</b> fällig · <b>{d.freshTotal}</b> neu · {d.count} gesamt
                      </span>
                      <button
                        type="button"
                        className="b-btn"
                        disabled={d.due.length + Math.min(d.freshTotal, freshLeft) === 0}
                        onClick={() => setSession([...d.due, ...d.fresh.slice(0, freshLeft)])}
                      >
                        Lernen
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>

            <section className="learn-block learn-prefs">
              <h3>Einstellungen</h3>
              <label>
                Neue Karten pro Tag
                <input type="number" min={0} max={500} value={prefs.newPerDay} onChange={(e) => changePrefs({ newPerDay: Math.max(0, Number(e.target.value) || 0) })} />
              </label>
              <label>
                Gewünschte Behaltensquote
                <select value={prefs.retention} onChange={(e) => changePrefs({ retention: Number(e.target.value) })}>
                  {[0.8, 0.85, 0.9, 0.95].map((r) => (
                    <option key={r} value={r}>
                      {Math.round(r * 100)} % {r === 0.9 ? '(Standard)' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <p className="learn-note">Höher heißt: häufiger wiederholen, weniger vergessen. Die Werte gelten nur auf diesem Gerät.</p>
              <button
                type="button"
                className="b-btn"
                onClick={() =>
                  void confirmDialog('Lernstand aller Karten zurücksetzen? Die Karten selbst bleiben erhalten.', { confirmLabel: 'Zurücksetzen', danger: true }).then(
                    (ok) => (ok ? resetReviews([...reviews.keys()]) : undefined),
                  )
                }
              >
                Lernstand zurücksetzen
              </button>
            </section>
          </>
        )}
      </main>
    </div>
  );
}

function Tile({ value, label, accent }: { value: number; label: string; accent?: boolean }) {
  return (
    <div className={`learn-tile${accent && value > 0 ? ' is-accent' : ''}`}>
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  );
}

/** Eine Lernsitzung: Karte zeigen, umdrehen, bewerten – „Nochmal“ kommt nach ein paar Karten wieder. */
function Session({ cards, reviews, retention, exams, onClose }: { cards: LearnCard[]; reviews: Map<string, CardReview>; retention: number; exams: Exam[]; onClose: () => void }) {
  const [queue, setQueue] = useState(cards);
  const [flipped, setFlipped] = useState(false);
  const [done, setDone] = useState(0);
  const [local] = useState(() => new Map(reviews));
  const total = cards.length;
  const card = queue[0];
  const review = card ? local.get(card.key) ?? emptyReview(card.key, card.noteId) : null;
  const spans = useMemo(() => (review ? previewSpans(review, Date.now(), retention, examCap(card, exams)) : null), [review, retention, card, exams]);

  async function answer(grade: Grade) {
    if (!card || !review) return;
    const next = schedule(review, grade, Date.now(), retention, examCap(card, exams));
    local.set(card.key, next);
    await saveReview(next);
    setFlipped(false);
    setQueue(([head, ...rest]) => {
      if (grade !== 1) return rest;
      // „Nochmal“: nach ein paar anderen Karten noch einmal zeigen.
      const at = Math.min(3, rest.length);
      return [...rest.slice(0, at), head, ...rest.slice(at)];
    });
    if (grade !== 1) setDone((d) => d + 1);
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement)?.closest('input,select,textarea')) return;
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (flipped && /^[1-4]$/.test(e.key)) void answer(Number(e.key) as Grade);
      else if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!card) {
    const stats = studyStats();
    return (
      <div className="learn-empty">
        <span className="b-deck-done-emoji">🎉</span>
        <h2>Geschafft!</h2>
        <p>
          {plural(done, 'Karte', 'Karten')} gelernt{stats.streak > 1 ? ` – ${stats.streak} Tage in Folge` : ''}.
        </p>
        <button type="button" className="b-btn b-btn-primary" onClick={onClose}>
          Fertig
        </button>
      </div>
    );
  }

  return (
    <div className="learn-session">
      <div className="learn-session-top">
        <button type="button" className="b-btn" onClick={onClose}>
          <Icon name="x" /> Beenden
        </button>
        <div className="b-progress" aria-label={`${done} von ${total}`}>
          <div className="b-progress-bar" style={{ width: `${(done / total) * 100}%` }} />
        </div>
        <span className="b-deck-count">
          {done} / {total}
        </span>
      </div>
      <div className="b-deck">
        <div className="b-deck-stage">
          <button type="button" className={`b-card${flipped ? ' is-flipped' : ''}`} onClick={() => setFlipped((f) => !f)} aria-label="Karte umdrehen">
            <span className="b-card-inner">
              <span className="b-card-face b-card-front">
                <span className="b-card-label">Frage</span>
                {card.front}
                <span className="b-card-tap">Leertaste zum Umdrehen</span>
              </span>
              <span className="b-card-face b-card-back">
                <span className="b-card-label">Antwort</span>
                {card.back}
              </span>
            </span>
          </button>
        </div>
        <p className="learn-source">
          aus <Link to={noteHref(card.noteId)}>{card.noteTitle}</Link>
        </p>
        {flipped && spans ? (
          <div className="learn-grades">
            {GRADES.map(({ grade, label }) => (
              <button key={grade} type="button" className={`learn-grade g${grade}`} onClick={() => void answer(grade)}>
                <span>{label}</span>
                <small>{spans[grade]}</small>
                <kbd>{grade}</kbd>
              </button>
            ))}
          </div>
        ) : (
          <div className="learn-grades">
            <button type="button" className="b-btn b-btn-primary" onClick={() => setFlipped(true)}>
              Antwort zeigen
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
