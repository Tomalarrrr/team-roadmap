// The map as a choice of pictures rather than a list of names: every design's
// ground for one seed, in the ground style it would be played in. The setup
// screen gives it the next match's own seed, so the picture picked is the
// ground played on.

import { useEffect, useRef, useState } from 'react';
import { FIELD_W, H } from '../../slugsGameLogic';
import type { FieldSize } from '../../slugsGameLogic';
import { buildMap, MAP_DESIGN_IDS, MAP_DESIGNS } from '../../slugsMaps';
import type { MapDesignId } from '../../slugsMaps';
import { mapCover, paintMapThumb } from './menuArt';
import type { MapCover } from './menuArt';
import type { ThemeId } from './slugThemes';
import styles from './MapPicker.module.css';

function MapPicture({ cover, theme }: { cover: MapCover | undefined; theme: ThemeId }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (cover) paintMapThumb(canvas.current!, cover, theme);
  }, [cover, theme]);
  return <canvas ref={canvas} className={styles.picture} aria-hidden="true" />;
}

export function MapPicker({
  value, seed, field, ground, disabled = false, onPick,
}: {
  value: MapDesignId | 'random';
  seed: number;
  field: FieldSize;
  ground: ThemeId | 'map';
  disabled?: boolean;
  onPick: (map: MapDesignId | 'random') => void;
}) {
  const [built, setBuilt] = useState<{ key: string; covers: Partial<Record<MapDesignId, MapCover>> }>({ key: '', covers: {} });
  const key = `${seed}:${field}`;
  const chosen = useRef(value);
  chosen.current = value;

  useEffect(() => {
    // A design takes 60 to 150 ms to build. One a task, the chosen one first, keeps the menu answering while
    // they come in; all at once it froze for a couple of seconds.
    const order = [...MAP_DESIGN_IDS].sort((a, b) => Number(b === chosen.current) - Number(a === chosen.current));
    let timer = window.setTimeout(function next() {
      const id = order.shift();
      if (!id) return;
      const cover = mapCover(buildMap(id, seed, FIELD_W[field]));
      setBuilt((was) => ({ key, covers: { ...(was.key === key ? was.covers : {}), [id]: cover } }));
      timer = window.setTimeout(next, 0);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [seed, field, key]);

  const covers = built.key === key ? built.covers : {};
  const frame = { aspectRatio: `${FIELD_W[field]} / ${H}` };
  const tile = (id: MapDesignId | 'random', name: string, picture: React.ReactNode) => (
    <button
      key={id}
      type="button"
      role="radio"
      aria-checked={value === id}
      className={`${styles.tile} ${value === id ? styles.tileOn : ''}`}
      disabled={disabled}
      onClick={() => onPick(id)}
    >
      <span className={styles.frame} style={frame}>{picture}</span>
      <span className={styles.name}>{name}</span>
    </button>
  );

  return (
    <div className={styles.grid} role="radiogroup" aria-label="Map">
      {tile('random', 'Random', <span className={styles.unknown} aria-hidden="true">?</span>)}
      {MAP_DESIGN_IDS.map((id) =>
        tile(id, MAP_DESIGNS[id].name, <MapPicture cover={covers[id]} theme={ground === 'map' ? MAP_DESIGNS[id].theme : ground} />)
      )}
    </div>
  );
}
