/** Referentenansicht: aktuelle und nächste Folie, Notizen, Laufzeit und Uhr. */
import { useState } from 'react';
import { Icon } from '@/ui/Icon';
import type { Aspect, Deck, Theme } from '../model';
import { FitSlide } from './FitSlide';
import { stepCount, nextState, type PlayState } from './playback';

export interface TimerApi {
  ms: number;
  running: boolean;
  toggle: () => void;
  reset: () => void;
}

export const fmtDuration = (ms: number) => {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:` : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`;
};

interface Props {
  deck: Deck;
  theme: Theme;
  aspect: Aspect;
  state: PlayState;
  timer: TimerApi;
  now: number;
  onNext: () => void;
  onPrev: () => void;
  onClose: () => void;
  /** Im selben Fenster: Zurück zur Zuschaueransicht. */
  onLeave?: () => void;
}

export function PresenterView({ deck, theme, aspect, state, timer, now, onNext, onPrev, onClose, onLeave }: Props) {
  const [fontSize, setFontSize] = useState(() => {
    try {
      return Number(localStorage.getItem('mitschrift-presenter-font')) || 22;
    } catch {
      return 22;
    }
  });
  const slide = deck.slides[state.index];
  const nxt = nextState(deck.slides, state);
  const nextSlide = nxt ? deck.slides[nxt.index] : null;
  const setSize = (n: number) => {
    const v = Math.max(14, Math.min(56, n));
    setFontSize(v);
    try {
      localStorage.setItem('mitschrift-presenter-font', String(v));
    } catch {
      /* ignorieren */
    }
  };
  const total = stepCount(slide.data);
  const clock = new Date(now).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  return (
    <div className="pp-presenter" role="region" aria-label="Referentenansicht">
      <div className="pp-pv-main">
        <div className="pp-pv-label">
          Aktuell · Folie {state.index + 1} von {deck.slides.length}
          {total > 0 && <em> · Schritt {state.step}/{total}</em>}
        </div>
        <div className="pp-pv-current">
          <FitSlide data={slide.data} theme={theme} aspect={aspect} step={state.step} />
        </div>
        <div className="pp-pv-nav">
          <button type="button" onClick={onPrev} aria-label="Zurück" title="Zurück (←)">
            <Icon name="arrowLeft" />
          </button>
          <button type="button" onClick={onNext} aria-label="Weiter" title="Weiter (→)">
            <Icon name="arrowRight" />
          </button>
        </div>
      </div>
      <aside className="pp-pv-side">
        <div className="pp-pv-timer">
          <div>
            <div className="pp-pv-time" aria-label="Laufzeit">{fmtDuration(timer.ms)}</div>
            <div className="pp-pv-sub">Laufzeit · Uhr {clock}</div>
          </div>
          <div className="pp-pv-timer-btns">
            <button type="button" onClick={timer.toggle} title={timer.running ? 'Pausieren' : 'Starten'} aria-label={timer.running ? 'Pausieren' : 'Starten'}>
              <Icon name={timer.running ? 'pause' : 'play'} />
            </button>
            <button type="button" onClick={timer.reset} title="Zurücksetzen" aria-label="Zeit zurücksetzen">
              <Icon name="rotateLeft" />
            </button>
          </div>
        </div>
        <div className="pp-pv-label">{nxt ? (nxt.index === state.index ? 'Als Nächstes · Aufbau' : `Als Nächstes · Folie ${nxt.index + 1}`) : 'Ende der Präsentation'}</div>
        <div className="pp-pv-next">
          {nxt && nextSlide ? <FitSlide data={nextSlide.data} theme={theme} aspect={aspect} step={nxt.step} /> : <div className="pp-pv-end">Ende</div>}
        </div>
        <div className="pp-pv-notes-head">
          <span className="pp-pv-label">Notizen</span>
          <span className="pp-pv-size">
            <button type="button" onClick={() => setSize(fontSize - 2)} aria-label="Schrift kleiner" title="Schrift kleiner">
              <Icon name="minus" />
            </button>
            <button type="button" onClick={() => setSize(fontSize + 2)} aria-label="Schrift größer" title="Schrift größer">
              <Icon name="plus" />
            </button>
          </span>
        </div>
        <div className="pp-pv-notes" style={{ fontSize }} tabIndex={0}>
          {slide.data.notes.trim() ? slide.data.notes : <span className="pp-pv-none">Keine Notizen für diese Folie.</span>}
        </div>
        <div className="pp-pv-foot">
          {onLeave && (
            <button type="button" className="pp-pv-text" onClick={onLeave}>
              Zuschaueransicht (P)
            </button>
          )}
          <button type="button" className="pp-pv-text" onClick={onClose}>
            Beenden (Esc)
          </button>
        </div>
      </aside>
    </div>
  );
}
