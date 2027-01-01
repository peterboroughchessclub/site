import { USUAL_WEIGHTS, type PairingTemplate, type PairingType, type Weights } from '../src/core/pairing';
import { notFound, Refusal, type Env } from './database';
import { choice, readFields, text, whole } from './fields';
import { readOptions } from './polls';

/** Named settings that people start from: weights for pairing, and answers for polls. */
export type TemplateKind = 'pairingTemplates' | 'pollTemplates';

export async function listTemplates(env: Env) {
  const [pairing, polls] = await Promise.all([
    env.DB.prepare('SELECT * FROM pairingTemplates ORDER BY name').all<Omit<PairingTemplate, 'weights'> & { weights: string }>(),
    env.DB.prepare('SELECT * FROM pollTemplates ORDER BY name').all<{ id: number; name: string; options: string }>(),
  ]);
  return {
    pairing: pairing.results.map((row) => ({ ...row, weights: JSON.parse(row.weights) as Weights })),
    polls: polls.results.map((row) => ({ ...row, options: JSON.parse(row.options) as string[] })),
  };
}

/** Adds one, or replaces the one with this id. */
export async function saveTemplate(env: Env, kind: TemplateKind, row: number | null, body: unknown): Promise<{ id: number }> {
  const { name = '' } = readFields({ name: text(120, { needed: true }) }, body, ['name']);
  const values: Record<string, string | number | null> = { name };
  if (kind === 'pollTemplates') values['options'] = readOptions(body);
  else {
    const { type = '' } = readFields({ type: choice(...Object.keys(USUAL_WEIGHTS)) }, body, ['type']);
    values['type'] = type;
    values['weights'] = readWeights(type as PairingType, (body as { weights?: unknown }).weights);
  }
  const names = Object.keys(values);
  if (row === null) {
    const marks = names.map(() => '?').join();
    const added = await env.DB.prepare(`INSERT INTO ${kind} (${names.join()}) VALUES (${marks})`).bind(...Object.values(values)).run();
    return { id: added.meta.last_row_id };
  }
  const { meta } = await env.DB.prepare(`UPDATE ${kind} SET ${names.map((n) => `${n} = ?`).join()} WHERE id = ?`)
    .bind(...Object.values(values), row)
    .run();
  if (!meta.changes) throw notFound();
  return { id: row };
}

export async function deleteTemplate(env: Env, kind: TemplateKind, row: number): Promise<void> {
  const { meta } = await env.DB.prepare(`DELETE FROM ${kind} WHERE id = ?`).bind(row).run();
  if (!meta.changes) throw notFound();
}

export function readWeights(type: PairingType, given: unknown): string {
  const usual = USUAL_WEIGHTS[type];
  const { never, once, often } = (given ?? usual) as Weights;
  const weight = whole(-1_000_000, 1_000_000);
  const read = (value: unknown) => readFields({ weight }, { weight: value }, ['weight'])['weight'];
  const row = (values: unknown, { length }: number[]) => {
    if (!Array.isArray(values) || values.length !== length) throw new Refusal(400, 'The weights are not complete');
    return values.map(read);
  };
  return JSON.stringify({ never: row(never, usual.never), once: row(once, usual.once), often: read(often) });
}
