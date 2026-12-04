import type { OnlineStatus } from './onlineDriver';

/** What an online match says about its connection. `teams`: a match of two cannot go on without one of them. */
export function netNote(net: OnlineStatus, teams: number): string | null {
  if (net.result) return null;
  if (net.closed) return 'The room has closed: this match cannot go on';
  if (net.paused?.state === 'resuming') return `Reconnected. Your turn resumes in ${net.paused.seconds}`;
  if (net.paused) return 'Your connection has stalled. Your turn is paused and nothing is lost';
  if (net.link === 'lost') return 'Your connection has stalled. Trying again';
  const gone = net.others.find((o) => o.state === 'stalled' && o.waited) ?? net.others.find((o) => o.state === 'stalled');
  if (gone?.waited) return `${gone.name}'s connection has stalled. The turn clock is paused`;
  if (gone) return `${gone.name}'s connection has stalled. ${teams > 2 ? 'The match goes on until their turn' : 'The match waits for their turn'}`;
  if (net.away) return 'You were away: the computer plays your team';
  const left = net.others.find((o) => o.state === 'left');
  return left ? `${left.name} left: the computer plays their team` : null;
}

/** The note as a screen reader is told it: without the countdown, which would be read out again every second. */
export function spokenNote(note: string | null): string {
  if (!note) return '';
  return note.startsWith('Reconnected.') ? 'Reconnected. Your turn resumes in a moment.' : `${note}.`;
}
