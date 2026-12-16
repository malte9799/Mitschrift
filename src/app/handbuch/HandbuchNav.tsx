import { NavLink } from 'react-router-dom';
import { handbuchPages } from './registry';
import { handbuchHref } from './blocks';
import { SECTIONS, type SectionId } from './sections';
import { Icon } from '@/ui/Icon';

/** Eigene, feste Navigation für Handbuch-Seiten – nach Abschnitten gegliedert. */
export function HandbuchNav() {
  const main = handbuchPages.find((p) => p.parent === null);
  return (
    <nav className="handbuch-nav" aria-label="Handbuch">
      <NavLink to="/handbuch" end className={({ isActive }) => `handbuch-nav-home${isActive ? ' active' : ''}`}>
        {main?.title ?? 'Handbuch'}
      </NavLink>
      {(Object.keys(SECTIONS) as SectionId[]).map((id) => (
        <div key={id} className="handbuch-nav-group" data-tone={SECTIONS[id].tone}>
          <h2 className="handbuch-nav-section">
            <Icon name={SECTIONS[id].icon} />
            {SECTIONS[id].title}
          </h2>
          <ul>
            {handbuchPages
              .filter((p) => p.section === id)
              .map((p) => (
                <li key={p.key}>
                  <NavLink to={handbuchHref(p.key)} end className={({ isActive }) => (isActive ? 'active' : '')}>
                    {p.title}
                  </NavLink>
                </li>
              ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}
