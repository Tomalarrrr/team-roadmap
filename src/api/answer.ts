import { Refused } from './lanes';

/** A status, or a page, that did not come from the database doing what was asked. */
export class AnswerError extends Error {}

/**
 * What the database said. A filter or a sign-in page can answer any request
 * with a page of its own and status 200, so only JSON counts as the database's:
 * a write taken as saved on the status alone was never stored. A 401 is the
 * database's rules saying no only when it carries their words; a filter's own
 * is worth trying on another connection.
 */
export async function answerOf<T>(res: Response, what: string): Promise<T | null> {
  const text = await res.text();
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (err) {
    // `cause` for the console: the status is what decides whether to try again.
    throw new AnswerError(`${what} failed: ${res.status}, and the answer was not the database's`, { cause: err });
  }
  if (res.ok) return json as T | null;
  const detail = (json as { error?: unknown } | null)?.error;
  const refused = res.status === 401 && detail === 'Permission denied';
  throw new (refused ? Refused : AnswerError)(`${what} failed: ${res.status}${typeof detail === 'string' ? ` (${detail})` : ''}`);
}
