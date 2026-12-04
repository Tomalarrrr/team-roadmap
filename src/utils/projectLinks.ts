import type { ContextMenuItem, Project } from '../types';

// A project's SharePoint links: the project's area and its request in the log.
// Only https addresses are kept, so a stored value can always go into an href
// without letting a `javascript:` or `data:` address run in the page.

export const LINK_MAX_LENGTH = 2000;

/**
 * What to store for a typed or pasted link: the address as the browser
 * normalises it, '' for an empty box, or null when it is not an https address.
 */
export function cleanLink(raw: string): string | null {
  const text = raw.trim();
  if (!text) return '';
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.href.length > LINK_MAX_LENGTH) return null;
  return url.href;
}

/** A stored link that is safe to open, or undefined. */
export function openableLink(stored: string | undefined): string | undefined {
  if (!stored) return undefined;
  return cleanLink(stored) || undefined;
}

/** Right-click menu entries that open a project's links, for the ones it has. */
export function linkMenuItems(project: Pick<Project, 'areaUrl' | 'requestUrl'>): ContextMenuItem[] {
  const items: ContextMenuItem[] = [
    { id: 'open-area', label: 'Open SharePoint area', href: openableLink(project.areaUrl) },
    { id: 'open-request', label: 'Open request in log', href: openableLink(project.requestUrl) },
  ].flatMap(({ href, ...item }) => href
    ? [{ ...item, onClick: () => { window.open(href, '_blank', 'noopener,noreferrer'); } }]
    : []);
  if (items.length > 0) items[items.length - 1] = { ...items[items.length - 1], divider: true };
  return items;
}
