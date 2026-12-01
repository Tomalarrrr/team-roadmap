import { describe, expect, it } from 'vitest';
import { AnswerError, answerOf } from '../answer';
import { Refused } from '../lanes';

const page = '<html><h1>Blocked</h1></html>';
const failure = (status: number, body: string) =>
  answerOf(new Response(body, { status }), 'PUT x').then(
    () => { throw new Error('counted as an answer'); },
    (err: Error) => err
  );

describe('answerOf', () => {
  it('gives what the database sent, null included', async () => {
    expect(await answerOf(new Response('{"a":1}'), 'GET x')).toEqual({ a: 1 });
    expect(await answerOf(new Response('null'), 'GET x')).toBeNull();
  });

  it.each([page, ''])('does not count a 200 carrying %j as an answer', async (body) => {
    const err = await failure(200, body);
    expect(err).toBeInstanceOf(AnswerError);
    expect(err.message).toBe('PUT x failed: 200, and the answer was not the database\'s');
  });

  it('takes a 401 as the rules refusing only in the rules\' own words', async () => {
    expect(await failure(401, '{"error":"Permission denied"}')).toBeInstanceOf(Refused);
    for (const [status, body] of [[401, page], [401, '{"error":"Sign in"}'], [401, 'null'], [403, '{"error":"Permission denied"}']] as const) {
      expect(await failure(status, body)).not.toBeInstanceOf(Refused);
    }
  });

  it('names the status, and the reason when there is one', async () => {
    expect((await failure(502, '{"error":"Upstream"}')).message).toBe('PUT x failed: 502 (Upstream)');
    expect((await failure(502, 'null')).message).toBe('PUT x failed: 502');
  });
});
