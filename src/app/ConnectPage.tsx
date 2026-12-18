import { lazy, Suspense } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Icon } from '@/ui/Icon';
import { isTauri } from '@/platform';
import { SkyBackground, useSky } from './SkyBackground';
import type { LayoutContext } from './AppLayout';

const ConnectSections = lazy(() => import('@/connectors/ConnectSections'));

/** Seite „Verbinden“: KI-Agenten und andere Programme an die Notizen anschließen – vor einem bewegten Himmel. */
export default function ConnectPage() {
  const { toggleSidebar } = useOutletContext<LayoutContext>();
  const sky = useSky();
  // Im Browser gibt es die Konnektoren nicht (Schlüsselbund, lokaler Server); in der Entwicklung trotzdem zeigen.
  const available = isTauri || import.meta.env.DEV;
  return (
    <div className="cx-page" data-sky={sky}>
      <SkyBackground sky={sky} />
      <div className="cx-scroll">
      <div className="cx-inner">
        <header className="cx-head">
          <button type="button" className="icon-btn mobile-only" onClick={toggleSidebar} aria-label="Seitenleiste einblenden">
            <Icon name="menu" />
          </button>
          <h1>Verbinden</h1>
          <p>Gib KI-Agenten und anderen Programmen Zugang zu deinen Notizen – so viel oder so wenig, wie du willst.</p>
        </header>
        {available ? (
          <Suspense fallback={null}>
            <ConnectSections />
          </Suspense>
        ) : (
          <div className="cx-card cx-empty is-static">
            <span className="cx-empty-title">Nur in der Desktop-App</span>
            <span className="cx-empty-text">Verbindungen zu KI-Agenten, Kalendern, Anki und GitHub laufen über die installierte App.</span>
          </div>
        )}
      </div>
      </div>
    </div>
  );
}
