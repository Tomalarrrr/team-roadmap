import type { RoadmapData } from '../types';

interface Item {
  id: string;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const isItems = (value: unknown): value is Item[] =>
  Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === 'object' && v !== null && 'id' in v);

function undoItems(current: Item[], before: Item[], after: Item[]): Item[] {
  const was = new Map(before.map((item) => [item.id, item]));
  const became = new Map(after.map((item) => [item.id, item]));
  const undone = current
    .filter((item) => was.has(item.id) || !became.has(item.id))
    .map((item) => {
      const b = was.get(item.id);
      const a = became.get(item.id);
      return b && a ? undoFields(item, b, a) : item;
    });
  const present = new Set(undone.map((item) => item.id));
  before.forEach((item, i) => {
    if (became.has(item.id) || present.has(item.id)) return;
    // Back behind the nearest item that stood before it and is still there.
    const left = before.slice(0, i).reverse().find((b) => present.has(b.id));
    const at = left ? undone.findIndex((u) => u.id === left.id) + 1 : 0;
    undone.splice(at, 0, item);
    present.add(item.id);
  });

  const order = (items: Item[]) => items.filter((item) => was.has(item.id) && became.has(item.id)).map((item) => item.id);
  if (same(order(before), order(after))) return undone;
  // Reordered: what the change moved goes back, and anything else stays put.
  const place = new Map(before.map((item, i) => [item.id, i]));
  const sorted = undone.filter((item) => place.has(item.id)).sort((x, y) => place.get(x.id)! - place.get(y.id)!);
  return undone.map((item) => (place.has(item.id) ? sorted.shift()! : item));
}

function undoFields<T extends object>(current: T, before: T, after: T): T {
  const result = { ...current };
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)]) as Set<keyof T>) {
    if (same(before[key], after[key])) continue;
    if (isItems(before[key]) || isItems(after[key])) {
      result[key] = undoItems(
        (current[key] ?? []) as Item[], (before[key] ?? []) as Item[], (after[key] ?? []) as Item[]
      ) as T[keyof T];
    } else if (same(current[key], after[key])) {
      // A field changed again since belongs to that later change.
      if (key in before) result[key] = before[key];
      else delete result[key];
    }
  }
  return result;
}

/**
 * `current` without the change that took `before` to `after`. Only what that
 * change did is undone, so other saves made meanwhile keep what they wrote.
 */
export const undoChange = (current: RoadmapData, before: RoadmapData, after: RoadmapData): RoadmapData =>
  undoFields(current, before, after);
