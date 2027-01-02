import { notFound, Refusal, type Env, type Statement } from './database';
import { day, flag, id, matching, optional, readFields, text, whole, type Values } from './fields';
import { hash, random } from './sign-in';
import { change } from './tables';

interface Poll {
  id: number;
  title: string;
  token: string;
  options: string;
  isOpen: 0 | 1;
  createdAt: string;
  day: string | null;
  competitions: string;
}

interface Vote {
  id: number;
  name: string;
  choice: number;
  device: string;
}

/**
 * Whoever has the link may see a poll and vote, under any name. A phone owns the votes it sent, so that correcting
 * a name does not add a voter. It may own several: a parent also answers for a child.
 */
export async function showPoll(env: Env, token: string, deviceKey: string | null) {
  const poll = await pollOf(env, token);
  const device = deviceKey ? await hash(deviceKey) : null;
  const votes = await votesOf(env, poll.id);
  return {
    title: poll.title,
    day: poll.day,
    isOpen: poll.isOpen,
    options: JSON.parse(poll.options) as string[],
    votes: votes.map(({ id, name, choice }) => ({ id, name, choice })),
    /** Oldest first: the first is that of the phone's owner. */
    mine: votes.filter((vote) => vote.device === device).map(({ id }) => id).sort((a, b) => a - b),
  };
}

/** `vote` is the vote to change, null for someone new. Left out, it is the first one from this phone. */
export async function castVote(env: Env, token: string, address: string, body: unknown): Promise<void> {
  const { success } = await env.VOTES.limit({ key: address });
  if (!success) throw new Refusal(429, 'Too many votes at once. Wait a minute.');
  const poll = await pollOf(env, token);
  if (!poll.isOpen) throw new Refusal(409, 'This poll is closed');
  const options = JSON.parse(poll.options) as string[];
  const given = readFields(
    {
      name: text(100, { needed: true }),
      choice: whole(0, options.length - 1),
      device: matching(/^[\da-f]{32}$/, 'is not a key'),
      vote: (value) => (value === null ? null : id(value)),
    },
    body,
    ['name', 'choice', 'device'],
  );
  const device = await hash(String(given['device']));
  const name = String(given['name']);
  const votes = await votesOf(env, poll.id);
  const mine = votes.filter((vote) => vote.device === device).sort((a, b) => a.id - b.id);
  const target = given['vote'] === undefined ? mine[0] : mine.find((vote) => vote.id === given['vote']);
  // Saved by name: one name has one vote. If someone else's vote has the name already, this replaces it.
  const save = env.DB.prepare(
    `INSERT INTO votes (poll, name, choice, device) VALUES (?, ?, ?, ?)
     ON CONFLICT (poll, name) DO UPDATE SET name = excluded.name, choice = excluded.choice, device = excluded.device`,
  ).bind(poll.id, name, given['choice'] ?? 0, device);
  if (!target) {
    await change(env, 'league', [save]);
    return;
  }
  const isTaken = votes.some((vote) => vote.id !== target.id && vote.name.toLowerCase() === name.toLowerCase());
  await change(env, 'league', [
    isTaken
      ? env.DB.prepare('DELETE FROM votes WHERE id = ?').bind(target.id)
      : env.DB.prepare('UPDATE votes SET name = ? WHERE id = ?').bind(name, target.id),
    save,
  ]);
}

export async function listPolls(env: Env) {
  const { results } = await env.DB.prepare(
    `SELECT polls.*, count(votes.id) AS votes FROM polls LEFT JOIN votes ON votes.poll = polls.id
     GROUP BY polls.id ORDER BY polls.id DESC`,
  ).all<Poll & { votes: number }>();
  return results.map((poll) => ({ ...poll, options: JSON.parse(poll.options) as string[], competitions: JSON.parse(poll.competitions) as number[] }));
}

export async function addPoll(env: Env, body: unknown, now: Date): Promise<{ id: number; token: string }> {
  const token = random(16);
  const given = { ...readPoll(body, ['title']), token, options: readOptions(body), createdAt: now.toISOString() };
  const [added] = await change(env, 'league', [
    env.DB.prepare(`INSERT INTO polls (${Object.keys(given).join()}) VALUES (${Object.keys(given).map(() => '?').join()})`).bind(...Object.values(given)),
  ]);
  return { id: added?.meta.last_row_id ?? 0, token };
}

/** The answers stay as they were, because people have voted for them. */
export async function changePoll(env: Env, poll: number, body: unknown): Promise<void> {
  const given = readPoll(body);
  const names = Object.keys(given);
  if (names.length === 0) return;
  await changeOne(env, env.DB.prepare(`UPDATE polls SET ${names.map((name) => `${name} = ?`).join()} WHERE id = ?`).bind(...Object.values(given), poll));
}

export async function deletePoll(env: Env, poll: number): Promise<void> {
  await changeOne(env, env.DB.prepare('DELETE FROM polls WHERE id = ?').bind(poll));
}

export async function deleteVote(env: Env, poll: number, vote: number): Promise<void> {
  await changeOne(env, env.DB.prepare('DELETE FROM votes WHERE id = ? AND poll = ?').bind(vote, poll));
}

/** The league shows the games that the answers lead to, so everything here changes the league. */
async function changeOne(env: Env, statement: Statement): Promise<void> {
  const [changed] = await change(env, 'league', [statement]);
  if (!changed?.meta.changes) throw notFound();
}

function readPoll(body: unknown, required: string[] = []): Values {
  const values = readFields({ title: text(200, { needed: true }), isOpen: flag, day: optional(day) }, body, required);
  const { competitions } = body as { competitions?: unknown };
  if (competitions === undefined) return values;
  if (!Array.isArray(competitions) || competitions.length > 20) throw new Refusal(400, 'The competitions are wrong');
  return { ...values, competitions: JSON.stringify(competitions.map((one) => readFields({ id }, { id: one })['id'])) };
}

/** The answers of a poll, or of a template for polls, as stored. */
export function readOptions(body: unknown): string {
  const { options } = body as { options?: unknown };
  if (!Array.isArray(options) || options.length < 2 || options.length > 20) {
    throw new Refusal(400, 'Give two to twenty answers');
  }
  const answer = text(120, { needed: true });
  return JSON.stringify(options.map((option) => readFields({ answer }, { answer: option })['answer']));
}

async function pollOf(env: Env, token: string): Promise<Poll> {
  const poll = await env.DB.prepare('SELECT * FROM polls WHERE token = ?').bind(token).first<Poll>();
  if (!poll) throw notFound();
  return poll;
}

async function votesOf(env: Env, poll: number): Promise<Vote[]> {
  return (await env.DB.prepare('SELECT id, name, choice, device FROM votes WHERE poll = ? ORDER BY name').bind(poll).all<Vote>())
    .results;
}
