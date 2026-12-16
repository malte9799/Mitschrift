import { useEffect, useState } from 'react';
import type { GithubItem } from '@/connectors/github';

/** Titel und Stand eines verlinkten GitHub-Issues oder Pull Requests (nur in der App). */
export function GithubStatus({ href }: { href: string }) {
  const [item, setItem] = useState<GithubItem | null>(null);
  useEffect(() => {
    let live = true;
    setItem(null);
    void import('@/connectors/github')
      .then((gh) => (gh.isGithubItem(href) ? gh.githubItem(href) : null))
      .then((found) => live && setItem(found))
      // Ohne Netz oder Zugriff bleibt es bei der schlichten Vorschau.
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [href]);
  return item ? (
    <div className="sl-hover-gh">
      <b>{item.state}</b>
      <span>{item.title}</span>
    </div>
  ) : null;
}
