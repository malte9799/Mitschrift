/** Vorführen einer Präsentation im Vollbild: Übergänge, Aufbauten, Magisch bewegen, Übersicht, Referentenansicht. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Icon } from '@/ui/Icon';
import { isTauri } from '@/platform';
import { SLIDE_H, slideWidth, themeOf, type Deck, type SlideData } from '../model';
import { FitSlide } from './FitSlide';
import { PresenterView, type TimerApi } from './PresenterView';
import { SlideLayer, TransitionContext } from './SlideLayer';
import { planMorph } from './morph';
import { effectiveTransition, layerVariants, type TransitionCtx } from './transitions';
import { autoSteps, enter, firstState, jumpTo, lastState, nextState, opposite, playable, prevState, stepCount, type PlayState } from './playback';

export interface DeckPresentationProps {
  deck: Deck;
  /** Startfolie (Index in `deck.slides`, übersprungene Folien eingeschlossen). */
  startAt: number;
  onClose: () => void;
  /** Mit Referentenansicht starten. */
  presenter?: boolean;
  /** Meldet die aktuelle Folie (Index), z. B. damit der Editor danach dort steht. */
  onSlideChange?: (index: number) => void;
}

interface Nav extends PlayState {
  serial: number;
  ctx: TransitionCtx;
  /** Ausgangsfolie für „Magisch bewegen“. */
  magicFrom: SlideData | null;
  /** Auto-Schritt wartet noch auf das Ende des Übergangs. */
  hold: boolean;
  /** Eigener Hintergrund noch durchsichtig (Magisch bewegen). */
  clearBg: boolean;
}

type PMode = 'off' | 'inline' | 'popup';
type Cover = null | 'black' | 'white';

const fullscreenToggle = () => {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  else void document.documentElement.requestFullscreen().catch(() => undefined);
};

function useTimer(): TimerApi {
  const [acc, setAcc] = useState(0);
  const [since, setSince] = useState<number | null>(() => Date.now());
  const [, tick] = useState(0);
  useEffect(() => {
    if (since === null) return;
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [since]);
  return {
    ms: acc + (since === null ? 0 : Date.now() - since),
    running: since !== null,
    toggle: () => {
      if (since === null) setSince(Date.now());
      else {
        setAcc((a) => a + Date.now() - since);
        setSince(null);
      }
    },
    reset: () => {
      setAcc(0);
      setSince((s) => (s === null ? null : Date.now()));
    },
  };
}

/** Stylesheets und Wurzel-Attribute ins Referentenfenster übernehmen. */
function prepareWindow(win: Window): HTMLElement {
  const doc = win.document;
  doc.title = 'Referentenansicht';
  doc.head.querySelectorAll('link[rel=stylesheet], style').forEach((n) => n.remove());
  document.head.querySelectorAll('link[rel=stylesheet], style').forEach((n) => {
    const c = n.cloneNode(true) as HTMLElement;
    if (c instanceof HTMLLinkElement && n instanceof HTMLLinkElement) c.href = n.href;
    doc.head.appendChild(c);
  });
  for (const a of Array.from(document.documentElement.attributes)) doc.documentElement.setAttribute(a.name, a.value);
  doc.body.className = document.body.className;
  doc.body.style.margin = '0';
  let host = doc.getElementById('pp-popup-root');
  if (!host) {
    host = doc.createElement('div');
    host.id = 'pp-popup-root';
    doc.body.appendChild(host);
  }
  return host;
}

export function DeckPresentation({ deck: live, startAt, onClose, presenter, onSlideChange }: DeckPresentationProps) {
  // Stand beim Start: Werden währenddessen Folien gelöscht (Sync, geteilte Ansicht), liefe die Vorführung sonst ins Leere.
  const [deck] = useState(live);
  const slides = deck.slides;
  const theme = useMemo(() => themeOf(deck.theme), [deck.theme]);
  const W = slideWidth(deck.aspect);
  const reduced = !!useReducedMotion();

  const makeNav = useCallback(
    (to: PlayState, prev: Nav | null, from: PlayState | null): Nav => {
      const back = !!from && to.index < from.index;
      const sameSlide = !!from && to.index === from.index;
      const outgoing = from ? slides[from.index].data : null;
      const incoming = slides[to.index].data;
      const t = sameSlide || !from ? incoming.transition : effectiveTransition(outgoing, incoming, back, reduced, opposite);
      const magic = !sameSlide && !!from && t.type === 'magic';
      const plan = magic ? planMorph(outgoing!.elements, incoming.elements, { aspect: deck.aspect, morph: t.morph }) : undefined;
      const ctx: TransitionCtx = { t, plan, fromIds: plan ? new Set(plan.pairs.map((p) => p.from.id)) : undefined };
      const auto = autoSteps(incoming);
      return {
        ...to,
        serial: (prev?.serial ?? 0) + 1,
        ctx,
        magicFrom: magic ? outgoing : null,
        hold: !back && !sameSlide && auto > 0 && to.step <= auto && !!from,
        clearBg: magic,
      };
    },
    [slides, reduced, deck.aspect],
  );

  const [nav, setNavState] = useState<Nav>(() => {
    const i = Math.max(0, Math.min(slides.length - 1, startAt));
    // „Ab Anfang“ beginnt mit der ersten Folie, die nicht übersprungen wird.
    const n = makeNav(i === 0 && slides[0].data.skip ? firstState(slides) : enter(slides, i, false), null, null);
    return { ...n, hold: false };
  });
  const navRef = useRef(nav);
  const setNav = (n: Nav) => {
    navRef.current = n;
    setNavState(n);
  };

  const apply = useCallback(
    (to: PlayState | null) => {
      const cur = navRef.current;
      if (!to || (to.index === cur.index && to.step === cur.step)) return;
      setNav({ ...makeNav(to, cur, cur), ...(to.index === cur.index ? { hold: false, serial: cur.serial, ctx: cur.ctx, magicFrom: cur.magicFrom, clearBg: cur.clearBg } : null) });
    },
    [makeNav],
  );
  const next = useCallback(() => apply(nextState(slides, navRef.current)), [apply, slides]);
  const prev = useCallback(() => apply(prevState(slides, navRef.current)), [apply, slides]);

  // Auto-Schritt nach dem Übergang auslösen; Hintergrund der Magisch-Ebene wieder deckend machen.
  useEffect(() => {
    if (!nav.hold && !nav.clearBg) return;
    const dur = nav.ctx.t.type === 'none' ? 0 : nav.ctx.t.duration;
    const id = setTimeout(() => {
      const cur = navRef.current;
      if (cur.serial === nav.serial) setNav({ ...cur, hold: false, clearBg: false });
    }, dur + 40);
    return () => clearTimeout(id);
  }, [nav.serial, nav.hold, nav.clearBg]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    onSlideChange?.(nav.index);
  }, [nav.index]); // eslint-disable-line react-hooks/exhaustive-deps

  const [overview, setOverview] = useState(false);
  const [ovSel, setOvSel] = useState(0);
  const [laser, setLaser] = useState(false);
  const [cover, setCover] = useState<Cover>(null);
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const [idle, setIdle] = useState(false);
  const [digits, setDigits] = useState('');
  const [pmode, setPmode] = useState<PMode>('off');
  const [popup, setPopup] = useState<Window | null>(null);
  const [popupHost, setPopupHost] = useState<HTMLElement | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const timer = useTimer();
  const idleTimer = useRef<ReturnType<typeof setTimeout>>();
  const digitTimer = useRef<ReturnType<typeof setTimeout>>();
  const [announce, setAnnounce] = useState('');

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    setAnnounce(`Folie ${nav.index + 1} von ${slides.length}`);
  }, [nav.index, slides.length]);

  useEffect(() => {
    const a = document.activeElement as HTMLElement | null;
    if (a && !a.closest('.pp-root')) a.blur();
  }, []);

  // Vollbild und gesperrtes Scrollen, solange die Präsentation läuft.
  useEffect(() => {
    if (document.fullscreenEnabled && !document.fullscreenElement) void document.documentElement.requestFullscreen().catch(() => undefined);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
  }, []);

  /* ------------------------------------------------------ Referentenansicht */
  const popupRef = useRef<Window | null>(null);
  const closePopup = useCallback(() => {
    if (popupRef.current && !popupRef.current.closed) popupRef.current.close();
    popupRef.current = null;
    setPopup(null);
    setPopupHost(null);
  }, []);

  const openPresenter = useCallback(() => {
    if (isTauri) return setPmode('inline');
    const win = window.open('', 'mitschrift-presenter', 'popup,width=1100,height=700');
    if (!win) return setPmode('inline');
    setPopupHost(prepareWindow(win));
    popupRef.current = win;
    setPopup(win);
    setPmode('popup');
    win.focus();
  }, []);

  const togglePresenter = useCallback(() => {
    if (pmode === 'popup') {
      closePopup();
      setPmode('off');
    } else if (pmode === 'inline') setPmode('off');
    else openPresenter();
  }, [pmode, closePopup, openPresenter]);

  useEffect(() => {
    if (presenter) openPresenter();
    // Direkt über die Ref schließen: Zustands-Updater laufen nach dem Aushängen nicht mehr.
    const close = () => void (popupRef.current && !popupRef.current.closed && popupRef.current.close());
    window.addEventListener('pagehide', close);
    return () => {
      window.removeEventListener('pagehide', close);
      close();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Fenster wurde vom Nutzer geschlossen → zurück zur Zuschaueransicht.
  useEffect(() => {
    if (!popup) return;
    const id = setInterval(() => {
      if (popup.closed) {
        setPopup(null);
        setPopupHost(null);
        setPmode((m) => (m === 'popup' ? 'off' : m));
      }
    }, 600);
    return () => clearInterval(id);
  }, [popup]);

  /* -------------------------------------------------------------- Tasten */
  const keyHandler = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    // Nur Felder in der Vorführung selbst (Referentenansicht) – ein Titel- oder Textfeld dahinter darf die Tasten nicht schlucken.
    if (t?.closest?.('.pp-root, .pp-popup') && t.closest('input, textarea, select, [contenteditable="true"]') && e.key !== 'Escape') return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const cur = navRef.current;
    if (/^[0-9]$/.test(e.key)) {
      setDigits((d) => (d + e.key).slice(0, 4));
      clearTimeout(digitTimer.current);
      digitTimer.current = setTimeout(() => setDigits(''), 2500);
      e.preventDefault();
      return;
    }
    if (digits && e.key === 'Enter') {
      apply(jumpTo(slides, Number(digits)));
      setDigits('');
      setOverview(false);
      e.preventDefault();
      return;
    }
    if (digits && e.key === 'Escape') {
      setDigits('');
      e.preventDefault();
      return;
    }
    if (overview) {
      const cols = 4;
      const move = (d: number) => setOvSel((s) => Math.max(0, Math.min(slides.length - 1, s + d)));
      switch (e.key) {
        case 'ArrowRight': move(1); break;
        case 'ArrowLeft': move(-1); break;
        case 'ArrowDown': move(cols); break;
        case 'ArrowUp': move(-cols); break;
        case 'Enter':
        case ' ':
          apply(jumpTo(slides, ovSel + 1));
          setOverview(false);
          break;
        case 'Escape':
        case 'g': case 'G': case 'o': case 'O':
          setOverview(false);
          break;
        default:
          return;
      }
      e.preventDefault();
      return;
    }
    switch (e.key) {
      case 'ArrowRight': case 'ArrowDown': case 'PageDown': case ' ': case 'Enter':
        if (cover) setCover(null);
        else next();
        break;
      case 'ArrowLeft': case 'ArrowUp': case 'PageUp': case 'Backspace':
        if (cover) setCover(null);
        else prev();
        break;
      case 'Home': apply(firstState(slides)); break;
      case 'End': apply(lastState(slides)); break;
      case 'Escape':
        if (cover) setCover(null);
        else if (pmode === 'inline') setPmode('off');
        else onClose();
        break;
      case 'g': case 'G': case 'o': case 'O':
        setOvSel(cur.index);
        setOverview(true);
        break;
      case 'b': case 'B': case '.':
        setCover((c) => (c === 'black' ? null : 'black'));
        break;
      case 'w': case 'W':
        setCover((c) => (c === 'white' ? null : 'white'));
        break;
      case 'l': case 'L': setLaser((l) => !l); break;
      case 'f': case 'F': fullscreenToggle(); break;
      case 'p': case 'P': togglePresenter(); break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  };
  const keyRef = useRef(keyHandler);
  keyRef.current = keyHandler;
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener('keydown', h, true);
    popup?.addEventListener('keydown', h, true);
    return () => {
      window.removeEventListener('keydown', h, true);
      popup?.removeEventListener('keydown', h, true);
    };
  }, [popup]);

  /* ---------------------------------------------------------- Bühne/Maus */
  const viewRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = viewRef.current;
    if (!el) return;
    const m = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    m();
    const ro = new ResizeObserver(m);
    ro.observe(el);
    return () => ro.disconnect();
  }, [pmode]);
  const stageW = Math.floor(Math.min(box.w, (box.h * W) / SLIDE_H));
  const stageH = Math.floor((stageW * SLIDE_H) / W);

  const touch = useRef<{ x: number; y: number; t: number; type: string } | null>(null);
  const swiped = useRef(false);
  const onMove = (e: React.MouseEvent) => {
    if (laser) setPointer({ x: e.clientX, y: e.clientY });
    setIdle(false);
    clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => setIdle(true), 2500);
  };
  useEffect(() => () => {
    clearTimeout(idleTimer.current);
    clearTimeout(digitTimer.current);
  }, []);
  const onPointerDown = (e: React.PointerEvent) => {
    touch.current = { x: e.clientX, y: e.clientY, t: Date.now(), type: e.pointerType };
    swiped.current = false;
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const s = touch.current;
    if (!s || s.type === 'mouse') return;
    const dx = e.clientX - s.x;
    if (Math.abs(dx) > 50 && Math.abs(e.clientY - s.y) < 90) {
      swiped.current = true;
      if (dx < 0) next();
      else prev();
    }
  };
  const onStageClick = (e: React.MouseEvent) => {
    if (swiped.current) return (swiped.current = false);
    if (cover) return setCover(null);
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    if (touch.current?.type !== 'mouse' && touch.current && e.clientX - rect.left < rect.width / 2) prev();
    else next();
  };

  /* -------------------------------------------------------------- Render */
  const cur = slides[nav.index];
  const shownStep = nav.hold && nav.step <= autoSteps(cur.data) ? 0 : nav.step;
  const inlinePresenter = pmode === 'inline';
  const total = slides.length;
  const playableIdx = useMemo(() => new Set(playable(slides)), [slides]);
  const atEnd = nextState(slides, nav) === null;
  const atStart = prevState(slides, nav) === null;
  const steps = stepCount(cur.data);

  const root = (
    <div
      className={`pp-root${idle && !overview ? ' is-idle' : ''}${laser ? ' has-laser' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label="Präsentation"
      onMouseMove={onMove}
    >
      <div className="pp-sr" aria-live="polite" role="status">
        {announce}
      </div>

      {inlinePresenter ? (
        <PresenterView
          deck={deck}
          theme={theme}
          aspect={deck.aspect}
          state={{ index: nav.index, step: shownStep }}
          timer={timer}
          now={now}
          onNext={next}
          onPrev={prev}
          onClose={onClose}
          onLeave={() => setPmode('off')}
        />
      ) : (
        <div ref={viewRef} className="pp-view" onClick={onStageClick} onPointerDown={onPointerDown} onPointerUp={onPointerUp}>
          {stageW > 0 && (
            <div className="pp-stage" style={{ width: stageW, height: stageH }}>
              <TransitionContext.Provider value={nav.ctx}>
              <AnimatePresence initial={false} custom={nav.ctx}>
                <motion.div key={nav.index} className="pp-layer" style={{ zIndex: nav.serial }} custom={nav.ctx} variants={layerVariants} initial="enter" animate="center" exit="exit">
                  <SlideLayer
                    data={cur.data}
                    theme={theme}
                    aspect={deck.aspect}
                    width={stageW}
                    step={shownStep}
                    magicFrom={nav.magicFrom}
                    magicMs={nav.ctx.t.duration}
                    plan={nav.ctx.plan}
                    textMode={nav.ctx.t.morph?.text ?? 'object'}
                    clearBg={nav.clearBg}
                  />
                </motion.div>
              </AnimatePresence>
              </TransitionContext.Provider>
            </div>
          )}
        </div>
      )}

      <AnimatePresence>
        {cover && <motion.div key={cover} className={`pp-cover is-${cover}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setCover(null)} />}
      </AnimatePresence>

      {digits && <div className="pp-digits" aria-live="polite">Gehe zu Folie {digits}<small>Enter</small></div>}

      <AnimatePresence>
        {overview && (
          <motion.div className="pp-overview" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setOverview(false)}>
            <div className="pp-grid" role="listbox" aria-label="Folienübersicht" onClick={(e) => e.stopPropagation()}>
              {slides.map((s, i) => (
                <button
                  key={s.id}
                  type="button"
                  role="option"
                  aria-selected={i === ovSel}
                  className={`pp-thumb${i === nav.index ? ' is-current' : ''}${i === ovSel ? ' is-sel' : ''}${playableIdx.has(i) ? '' : ' is-skipped'}`}
                  onClick={() => {
                    apply(jumpTo(slides, i + 1));
                    setOverview(false);
                  }}
                  onMouseEnter={() => setOvSel(i)}
                >
                  <FitSlide data={s.data} theme={theme} aspect={deck.aspect} step={stepCount(s.data)} mode="thumb" />
                  <span className="pp-thumb-n">{i + 1}</span>
                  {!playableIdx.has(i) && <span className="pp-thumb-skip">übersprungen</span>}
                </button>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {!inlinePresenter && (
        <div className="pp-bar" onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.preventDefault()}>
          <button type="button" aria-label="Zurück" title="Zurück (←)" onClick={prev} disabled={atStart}>
            <Icon name="arrowLeft" />
          </button>
          <span className="pp-count">
            {nav.index + 1} / {total}
            {steps > 0 && <em> · {shownStep}/{steps}</em>}
          </span>
          <button type="button" aria-label="Weiter" title="Weiter (→, Leertaste)" onClick={next} disabled={atEnd}>
            <Icon name="arrowRight" />
          </button>
          <span className="pp-sep" />
          <button type="button" title="Übersicht (G)" aria-pressed={overview} className={overview ? 'is-on' : ''} onClick={() => { setOvSel(nav.index); setOverview((o) => !o); }}>
            <Icon name="grid" />
          </button>
          <button type="button" title="Referentenansicht (P)" aria-pressed={pmode !== 'off'} className={pmode !== 'off' ? 'is-on' : ''} onClick={togglePresenter}>
            <Icon name="clock" />
          </button>
          <button type="button" title="Laserpointer (L)" aria-pressed={laser} className={laser ? 'is-on' : ''} onClick={() => setLaser((l) => !l)}>
            <Icon name="laser" />
          </button>
          <button type="button" title="Vollbild (F)" onClick={fullscreenToggle}>
            <Icon name="expand" />
          </button>
          <span className="pp-sep" />
          <button type="button" title="Beenden (Esc)" aria-label="Präsentation beenden" onClick={onClose}>
            <Icon name="x" />
          </button>
        </div>
      )}

      {laser && pointer && <span className="pp-laser" style={{ left: pointer.x, top: pointer.y }} />}

      {popup && popupHost &&
        createPortal(
          <div className="pp-popup">
            <PresenterView
              deck={deck}
              theme={theme}
              aspect={deck.aspect}
              state={{ index: nav.index, step: shownStep }}
              timer={timer}
              now={now}
              onNext={next}
              onPrev={prev}
              onClose={onClose}
            />
          </div>,
          popupHost,
        )}
    </div>
  );
  return createPortal(root, document.body);
}
