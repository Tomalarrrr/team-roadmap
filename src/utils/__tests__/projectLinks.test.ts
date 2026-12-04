import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanLink, openableLink, linkMenuItems } from '../projectLinks';
import { safeValidateRoadmapData } from '../../schemas/roadmap';

const AREA = 'https://example.sharepoint.com/sites/DigitalPMO/MobileAppMVP';
const REQUEST = 'https://example.sharepoint.com/sites/DigitalPMO/Lists/Requests/DispForm.aspx?ID=214';

describe('cleanLink', () => {
  it('keeps an https address, trimmed and with spaces encoded', () => {
    expect(cleanLink(`  ${AREA}  `)).toBe(AREA);
    expect(cleanLink('https://example.sharepoint.com/sites/Mobile App')).toBe('https://example.sharepoint.com/sites/Mobile%20App');
  });

  it('reads an empty or blank box as no link', () => {
    expect(cleanLink('')).toBe('');
    expect(cleanLink('   ')).toBe('');
  });

  it.each([
    ['javascript:alert(1)'],
    ['data:text/html,<script>alert(1)</script>'],
    ['http://example.sharepoint.com/sites/x'],
    ['example.sharepoint.com/sites/x'],
    ['not a link'],
    [`https://example.sharepoint.com/${'a'.repeat(2000)}`],
  ])('refuses %s', (raw) => {
    expect(cleanLink(raw)).toBeNull();
  });
});

describe('openableLink', () => {
  it('opens only a stored https link', () => {
    expect(openableLink(AREA)).toBe(AREA);
    expect(openableLink(undefined)).toBeUndefined();
    expect(openableLink('')).toBeUndefined();
    expect(openableLink('javascript:alert(1)')).toBeUndefined();
  });
});

describe('linkMenuItems', () => {
  afterEach(() => vi.restoreAllMocks());

  it('offers one entry per link the project has, the last closing the group', () => {
    const items = linkMenuItems({ areaUrl: AREA, requestUrl: REQUEST });
    expect(items.map(i => [i.label, i.divider ?? false])).toEqual([
      ['Open SharePoint area', false],
      ['Open request in log', true],
    ]);
    expect(linkMenuItems({ requestUrl: REQUEST }).map(i => i.label)).toEqual(['Open request in log']);
    expect(linkMenuItems({})).toEqual([]);
  });

  it('opens the link in a new tab without handing it this page', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    linkMenuItems({ requestUrl: REQUEST })[0].onClick();
    expect(open).toHaveBeenCalledWith(REQUEST, '_blank', 'noopener,noreferrer');
  });

  it('leaves out a stored link that is not https', () => {
    expect(linkMenuItems({ areaUrl: 'javascript:alert(1)', requestUrl: REQUEST }).map(i => i.id)).toEqual(['open-request']);
  });
});

describe('loading a board with links', () => {
  const project = {
    id: 'p1', title: 'Ward handover', owner: 'Amy', startDate: '2026-01-01', endDate: '2026-03-01',
    statusColor: '#457028', size: 'small', milestones: [],
  };

  it('keeps both links on the project (the schema would strip an undeclared field)', () => {
    const result = safeValidateRoadmapData({ projects: [{ ...project, areaUrl: AREA, requestUrl: REQUEST }] });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.projects[0].areaUrl).toBe(AREA);
    expect(result.data.projects[0].requestUrl).toBe(REQUEST);
  });

  it('still loads a board whose stored link is not https', () => {
    const result = safeValidateRoadmapData({ projects: [{ ...project, areaUrl: 'javascript:alert(1)' }] });
    expect(result.success).toBe(true);
  });
});
