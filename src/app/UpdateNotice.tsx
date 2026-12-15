import { AnimatePresence, motion } from 'motion/react';
import { Icon } from '@/ui/Icon';
import { openExternal } from '@/platform/openExternal';
import { dismissUpdate, installUpdate, isDismissed, releaseNotesUrl, restartApp, useUpdateState } from './appUpdate';
import '@/styles/update.css';

/** Kleine Karte unten rechts, sobald eine neue Version der App bereitsteht. */
export function UpdateNotice() {
  const s = useUpdateState();
  const visible = s.kind !== 'idle' && !isDismissed(s);

  return (
    <AnimatePresence>
      {visible && (
        <motion.aside
          className="upd"
          role="status"
          aria-live="polite"
          initial={{ opacity: 0, y: 12, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 12, scale: 0.98 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="upd-head">
            <span className="upd-icon" aria-hidden="true">
              <Icon name="download" />
            </span>
            <div className="upd-text">
              <strong>
                {s.kind === 'ready' ? `Version ${s.version} ist installiert` : s.kind === 'error' ? 'Update fehlgeschlagen' : `Version ${s.version} ist da`}
              </strong>
              <span>
                {s.kind === 'available' && (
                  <>
                    Eine neue Version von Mitschrift.{' '}
                    <a
                      href={releaseNotesUrl(s.version)}
                      onClick={(e) => {
                        e.preventDefault();
                        void openExternal(releaseNotesUrl(s.version));
                      }}
                    >
                      Was ist neu?
                    </a>
                  </>
                )}
                {s.kind === 'downloading' && (s.progress === null ? 'Wird geladen …' : `Wird geladen … ${Math.round(s.progress * 100)} %`)}
                {s.kind === 'ready' && 'Wird beim nächsten Start aktiv – oder gleich jetzt neu starten.'}
                {s.kind === 'error' && 'Bitte später nochmal versuchen.'}
              </span>
            </div>
          </div>

          {s.kind === 'downloading' && (
            <div className="upd-bar" aria-hidden="true">
              <div className={s.progress === null ? 'is-indeterminate' : undefined} style={s.progress === null ? undefined : { width: `${s.progress * 100}%` }} />
            </div>
          )}

          {s.kind !== 'downloading' && (
            <div className="upd-actions">
              <button type="button" className="b-btn" onClick={dismissUpdate}>
                Später
              </button>
              {s.kind === 'available' && (
                <button type="button" className="b-btn b-btn-primary" onClick={() => void installUpdate()}>
                  Jetzt aktualisieren
                </button>
              )}
              {s.kind === 'error' && (
                <button type="button" className="b-btn b-btn-primary" onClick={() => void installUpdate()}>
                  Nochmal versuchen
                </button>
              )}
              {s.kind === 'ready' && (
                <button type="button" className="b-btn b-btn-primary" onClick={() => void restartApp()}>
                  Neu starten
                </button>
              )}
            </div>
          )}
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
