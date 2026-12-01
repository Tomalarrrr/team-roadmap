import { lazy, Suspense, useState } from 'react';
import type { ComponentType, CSSProperties } from 'react';
import { GameErrorBoundary, LoadError } from './GameErrorBoundary';

interface GameProps {
  onClose: () => void;
  isSearchOpen: boolean;
  inviteCode?: string | null;
}

interface Props extends GameProps {
  name: string;
  load: () => Promise<ComponentType<GameProps>>;
}

const notice: CSSProperties = {
  position: 'fixed',
  inset: 0,
  zIndex: 11000,
  background: 'var(--bg-primary)',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '1rem',
};

/**
 * Asks again for any of our stylesheets that did not arrive. Its link stays in the
 * page, so the import takes it as loaded and the game would open without it.
 */
function reloadMissingStyles(): Promise<void[]> {
  const missing = [...document.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]')].filter(
    (link) => link.href.startsWith(`${location.origin}/`) && !link.sheet?.cssRules.length
  );
  return Promise.all(
    missing.map(
      (link) =>
        new Promise<void>((resolve, reject) => {
          const again = link.cloneNode() as HTMLLinkElement;
          again.onload = () => resolve();
          again.onerror = () => reject(new Error(`${link.href} did not load`));
          link.replaceWith(again);
        })
    )
  );
}

/** A game over the board, downloaded when it is opened. */
export function GameOverlay({ name, load, ...game }: Props) {
  // Made on each opening, as React keeps a failed one and would never ask again.
  const [Game] = useState(() =>
    lazy(() =>
      reloadMissingStyles().then(load).then(
        (component) => ({ default: component }),
        (err: unknown) => {
          throw new LoadError(`Could not load ${name}`, { cause: err });
        }
      )
    )
  );
  return (
    <GameErrorBoundary gameName={name} onClose={game.onClose}>
      <Suspense
        fallback={
          <div style={notice} role="status">
            <span>Loading {name}</span>
            <button onClick={game.onClose}>Close</button>
          </div>
        }
      >
        <Game {...game} />
      </Suspense>
    </GameErrorBoundary>
  );
}
