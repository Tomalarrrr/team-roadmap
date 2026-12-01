import { describe, expect, it } from 'vitest';
import type { Project, RoadmapData, TeamMember } from '../../types';
import { undoChange } from '../undoChange';

const project = (id: string, more: Partial<Project> = {}) =>
  ({ id, title: id, owner: 'Ann', startDate: '2026-11-20', endDate: '2026-12-20', statusColor: '#888', milestones: [], ...more }) as Project;
const member = (id: string) => ({ id, name: id, jobTitle: 'x' }) as TeamMember;
const data = (projects: Project[], teamMembers: TeamMember[] = []): RoadmapData =>
  ({ projects, teamMembers, dependencies: [], leaveBlocks: [], periodMarkers: [] });
const ids = (d: RoadmapData) => d.projects.map((p) => p.id).join('');
const a = project('a'), b = project('b'), c = project('c');

describe('undoChange', () => {
  it('undoes a field and leaves a later change to another project', () => {
    const before = data([a, b]);
    const after = data([project('a', { title: 'mine' }), b]);
    const now = data([project('a', { title: 'mine' }), project('b', { title: 'later' })]);
    expect(undoChange(now, before, after)).toEqual(data([a, project('b', { title: 'later' })]));
  });

  it('leaves a later change to another field of the same project, and to the same field', () => {
    const before = data([a]);
    const after = data([project('a', { title: 'mine' })]);
    expect(undoChange(data([project('a', { title: 'mine', owner: 'Bob' })]), before, after).projects[0]).toEqual(project('a', { owner: 'Bob' }));
    expect(undoChange(data([project('a', { title: 'later' })]), before, after).projects[0].title).toBe('later');
  });

  it('takes out an item it added and keeps one added since', () => {
    expect(ids(undoChange(data([a, b, c]), data([a]), data([a, b])))).toBe('ac');
  });

  it('puts back an item it deleted, where it was, without one deleted since', () => {
    expect(ids(undoChange(data([a, c]), data([a, b, c]), data([a, c])))).toBe('abc');
    expect(ids(undoChange(data([c]), data([a, b, c]), data([b, c])))).toBe('ac');
    expect(ids(undoChange(data([]), data([a]), data([])))).toBe('a');
  });

  it('puts back two neighbours in their order, and the last behind all that stood before it', () => {
    const d = project('d');
    expect(ids(undoChange(data([a]), data([a, b, c]), data([a])))).toBe('abc');
    expect(ids(undoChange(data([a, b, c]), data([a, b, c, d]), data([a, b, c])))).toBe('abcd');
  });

  it('takes the first item back out of a list that was empty, keeping one added since', () => {
    expect(ids(undoChange(data([a, b]), data([]), data([a])))).toBe('b');
  });

  it('does not put back a list it left alone and a later save took off', () => {
    const before = data([project('a', { milestones: [{ id: '1', title: '1' } as Project['milestones'][number]] })]);
    const after = data([{ ...before.projects[0], title: 'mine' }]);
    const bare: Partial<Project> = { ...after.projects[0] };
    delete bare.milestones;
    expect(undoChange(data([bare as Project]), before, after).projects[0]).toEqual({ ...bare, title: 'a' });
  });

  it('does not bring back an item that a later save deleted', () => {
    expect(ids(undoChange(data([b]), data([a, b]), data([project('a', { title: 'mine' }), b])))).toBe('b');
  });

  it('puts a reorder back and keeps an item added since', () => {
    expect(ids(undoChange(data([b, a, c]), data([a, b]), data([b, a])))).toBe('abc');
  });

  it('undoes a milestone inside a project and keeps the others', () => {
    const m = (id: string, title = id) => ({ id, title }) as Project['milestones'][number];
    const before = data([project('a', { milestones: [m('1'), m('2')] })]);
    const after = data([project('a', { milestones: [m('1', 'mine'), m('2')] })]);
    const now = data([project('a', { milestones: [m('1', 'mine'), m('2', 'later'), m('3')] })]);
    expect(undoChange(now, before, after).projects[0].milestones).toEqual([m('1'), m('2', 'later'), m('3')]);
  });

  it('takes out a field that was not there before', () => {
    expect('programme' in undoChange(data([project('a', { programme: 'X' })]), data([a]), data([project('a', { programme: 'X' })])).projects[0]).toBe(false);
  });

  it('touches two lists when the change did, and changes none of its inputs', () => {
    const before = data([a], [member('m')]);
    const after = data([project('a', { owner: 'M2' })], [{ ...member('m'), name: 'M2' }]);
    const kept = JSON.stringify([before, after]);
    expect(undoChange(after, before, after)).toEqual(before);
    expect(JSON.stringify([before, after])).toBe(kept);
  });
});
