import { isDay } from '../src/core/days';
import { Refusal } from './database';

/** Checks what a form sent, one field at a time. A field that is missing keeps its value, or its default. */
export type Field = (value: unknown) => string | number | null;
export type Fields = Record<string, Field>;
export type Values = Record<string, string | number | null>;

export function readFields(fields: Fields, body: unknown, required: string[] = []): Values {
  if (typeof body !== 'object' || body === null) throw new Refusal(400, 'Nothing to save');
  const given = body as Record<string, unknown>;
  const values: Values = {};
  for (const [name, read] of Object.entries(fields)) {
    if (given[name] === undefined) {
      if (required.includes(name)) throw new Refusal(400, `${name} is missing`);
      continue;
    }
    try {
      values[name] = read(given[name]);
    } catch (error) {
      throw new Refusal(400, `${name}: ${error instanceof Error ? error.message : 'wrong'}`);
    }
  }
  return values;
}

export const text =
  (most: number, { needed = false } = {}): Field =>
  (value) => {
    if (typeof value !== 'string') throw new Error('must be text');
    const trimmed = value.trim();
    if (needed && !trimmed) throw new Error('must not be empty');
    if (trimmed.length > most) throw new Error(`at most ${String(most)} characters`);
    return trimmed;
  };

export const flag: Field = (value) => {
  if (value !== true && value !== false && value !== 0 && value !== 1) throw new Error('must be yes or no');
  return Number(value);
};

export const day: Field = (value) => {
  if (!isDay(value)) throw new Error('must be a date');
  return value;
};

export const whole =
  (least: number, most: number): Field =>
  (value) => {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < least || value > most) {
      throw new Error(`must be a whole number from ${String(least)} to ${String(most)}`);
    }
    return value;
  };

export const id = whole(1, Number.MAX_SAFE_INTEGER);

export const optional =
  (field: Field): Field =>
  (value) =>
    value === null || value === '' ? null : field(value);

export const choice =
  (...options: string[]): Field =>
  (value) => {
    if (typeof value !== 'string' || !options.includes(value)) throw new Error(`must be one of ${options.join(', ')}`);
    return value;
  };

export const matching =
  (pattern: RegExp, hint: string, change = (value: string) => value): Field =>
  (value) => {
    const changed = typeof value === 'string' ? change(value.trim()) : '';
    if (!pattern.test(changed)) throw new Error(hint);
    return changed;
  };

/** Empty, or an address on the web. Anything else, such as `javascript:`, could run on the page that shows it. */
export const link: Field = (value) => {
  const address = text(500)(value);
  if (address !== '' && !/^https?:\/\/[^\s"<>]+$/.test(String(address))) throw new Error('must start with https://');
  return address;
};
