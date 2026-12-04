import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ProjectWizard } from '../ProjectWizard';
import { SCORING_CRITERIA } from '../../utils/scoring';
import type { Project, ProjectScoring } from '../../types';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom has no ResizeObserver; the date rail uses one.
if (!('ResizeObserver' in globalThis)) {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

const AREA = 'https://example.sharepoint.com/sites/DigitalPMO/WardHandover';
const REQUEST = 'https://example.sharepoint.com/sites/DigitalPMO/Lists/Requests/DispForm.aspx?ID=214';

const scored: ProjectScoring = {
  scores: Object.fromEntries(SCORING_CRITERIA.map(c => [c.id, 1])),
  total: SCORING_CRITERIA.length,
};

const editing: Project = {
  id: 'p1',
  title: 'Ward handover',
  owner: 'Amy',
  startDate: '2026-01-01',
  endDate: '2026-03-01',
  statusColor: '#457028',
  size: 'medium',
  areaUrl: AREA,
  milestones: [],
};

function type(input: HTMLInputElement, text: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setValue.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('ProjectWizard SharePoint links and size', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  afterEach(() => {
    if (root) act(() => root!.unmount());
    container?.remove();
    root = null;
    container = null;
  });

  function mount(onSubmit: (values: Record<string, unknown>) => void, mode: 'edit' | 'new' = 'edit', lead = 'Amy') {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root!.render(
      mode === 'edit' ? (
        <ProjectWizard
          initialValues={editing}
          initialScoring={scored}
          projects={[editing]}
          editingProjectId={editing.id}
          onSubmit={onSubmit}
          onCancel={() => {}}
          isEditing
        />
      ) : (
        <ProjectWizard
          initialValues={{ owner: lead, startDate: '2026-01-01', endDate: '2026-03-01' }}
          teamMembers={[{ id: 'm1', name: 'Amy', jobTitle: 'PM' }, { id: 'm2', name: 'Ben', jobTitle: 'PM' }]}
          projects={[editing]}
          onSubmit={onSubmit}
          onCancel={() => {}}
        />
      )
    ));
    const el = container;
    return {
      el,
      area: el.querySelector('#pw-area') as HTMLInputElement,
      request: el.querySelector('#pw-request') as HTMLInputElement,
      submit: () => act(async () => { el.querySelector('form')!.requestSubmit(); }),
    };
  }

  it('leaves both links out of a save that did not touch them', async () => {
    const onSubmit = vi.fn();
    const { submit } = mount(onSubmit);
    await submit();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect('areaUrl' in onSubmit.mock.calls[0][0]).toBe(false);
    expect('requestUrl' in onSubmit.mock.calls[0][0]).toBe(false);
  });

  it('saves a pasted link trimmed and encoded', async () => {
    const onSubmit = vi.fn();
    const { request, submit } = mount(onSubmit);
    type(request, '  https://example.sharepoint.com/sites/DigitalPMO/Ward handover  ');
    await submit();
    expect(onSubmit.mock.calls[0][0].requestUrl).toBe('https://example.sharepoint.com/sites/DigitalPMO/Ward%20handover');
  });

  it('saves a cleared link as an explicit undefined so the merge removes it', async () => {
    const onSubmit = vi.fn();
    const { area, submit } = mount(onSubmit);
    type(area, '');
    await submit();
    expect('areaUrl' in onSubmit.mock.calls[0][0]).toBe(true);
    expect(onSubmit.mock.calls[0][0].areaUrl).toBeUndefined();
  });

  it('refuses to save a link that is not https, and says why beside it', async () => {
    const onSubmit = vi.fn();
    const { el, request, submit } = mount(onSubmit);
    type(request, 'javascript:alert(1)');
    await submit();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(request.getAttribute('aria-invalid')).toBe('true');
    expect(el.querySelector('#pw-request-error')?.textContent).toBe('Paste a full link that starts with https://');
    expect(document.activeElement).toBe(request);
  });

  it('offers Open only for a valid link, pointing at it', () => {
    const { el, request } = mount(vi.fn());
    const opens = () => [...el.querySelectorAll<HTMLAnchorElement>('a')].filter(a => a.textContent === 'Open');
    expect(opens().map(a => a.href)).toEqual([AREA]);
    expect(opens()[0].rel).toBe('noopener noreferrer');
    type(request, 'not a link');
    expect(opens()).toHaveLength(1);
    type(request, REQUEST);
    expect(opens().map(a => a.href)).toEqual([AREA, REQUEST]);
  });

  it('folds a scored project to its size when editing, and opens the questions on request', () => {
    const { el } = mount(vi.fn());
    expect(el.querySelectorAll('select[id^="pw-score-"]')).toHaveLength(0);
    expect(el.textContent).toContain('Medium2 of 4 slots');
    const change = [...el.querySelectorAll('button')].find(b => b.textContent === 'Change answers')!;
    act(() => change.click());
    expect(el.querySelectorAll('select[id^="pw-score-"]')).toHaveLength(SCORING_CRITERIA.length);
  });

  it('shows the questions for a new project and says how many are left when saved early', async () => {
    const onSubmit = vi.fn();
    const { el, submit } = mount(onSubmit, 'new');
    type(el.querySelector('#pw-title') as HTMLInputElement, 'New ward app');
    expect(el.querySelectorAll('select[id^="pw-score-"]')).toHaveLength(SCORING_CRITERIA.length);
    const first = el.querySelector<HTMLSelectElement>('select[id^="pw-score-"]')!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
    act(() => {
      setValue.call(first, '2');
      first.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(first.selectedOptions[0].textContent).toBe(SCORING_CRITERIA[0].options[2].label);
    await submit();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(el.textContent).toContain(`Answer the last ${SCORING_CRITERIA.length - 1} to set the size`);
  });

  it('opens a new project with its Lead chosen, and will not save one without a Lead', async () => {
    const onSubmit = vi.fn();
    const { el, submit } = mount(onSubmit, 'new', '');
    const lead = el.querySelector<HTMLSelectElement>('#pw-owner')!;
    expect([...lead.options].map(o => o.textContent)).toEqual(['Choose a person', 'Amy', 'Ben']);
    type(el.querySelector('#pw-title') as HTMLInputElement, 'New ward app');
    await submit();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(el.querySelector('#pw-owner-error')?.textContent).toBe('Choose who leads it');
    expect(document.activeElement).toBe(lead);
  });
});
