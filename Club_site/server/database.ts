/** The part of Cloudflare's D1 that is used here, so that tests can run on Node's own SQLite. */
export interface Statement {
  bind(...values: (string | number | null)[]): Statement;
  all<Row>(): Promise<{ results: Row[] }>;
  first<Row>(): Promise<Row | null>;
  run(): Promise<{ meta: { changes: number; last_row_id: number } }>;
}

export interface Database {
  prepare(sql: string): Statement;
  /** All or nothing. */
  batch(statements: Statement[]): Promise<{ meta: { changes: number; last_row_id: number } }[]>;
}

export interface RateLimit {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  DB: Database;
  /** Attempts to sign in, by address. */
  SIGN_INS: RateLimit;
  /** Votes, by address. */
  VOTES: RateLimit;
  /** The address of the website, such as https://example.com */
  SITE_ORIGIN: string;
}

/** Stops the request with an answer that the website can show. */
export class Refusal extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const notFound = () => new Refusal(404, 'Not found');
