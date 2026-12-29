import type { MouseEvent, ReactNode } from 'react';
import { openExternalActionUrl } from '../lib/safeExternalActionUrl';
import { isTauri } from '../native/tauriBridge';

export function ExternalLegalLink({ href, className, children, onFailure }: {
  href: string;
  className: string;
  children: ReactNode;
  onFailure?: () => void;
}) {
  async function openInTauri(event: MouseEvent<HTMLAnchorElement>) {
    if (!isTauri()) return;
    event.preventDefault();
    if (!(await openExternalActionUrl(href))) onFailure?.();
  }

  return (
    <a href={href} className={className} target="_blank" rel="noopener noreferrer" onClick={openInTauri}>
      {children}
    </a>
  );
}
