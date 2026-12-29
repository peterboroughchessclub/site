/**
 * Sends verified sheets to the upload service in `server`, and remembers them so that they
 * can be deleted there. Without VITE_SHEETS_URL there is no service, and nothing is sent.
 */
const SERVICE = import.meta.env.VITE_SHEETS_URL as string | undefined;
const SENT = 'shared-sheets';
const WRITER = 'writer';
const PATIENCE = 60_000;

export const canSend = Boolean(SERVICE);

export interface SentSheet {
  readonly id: string;
  /** Proves that it was sent from here. */
  readonly key: string;
  readonly gameId: string;
  /** Which of the two players' sheets. */
  readonly sheet: number;
}

/** 32 random hexadecimal digits. Unlike `crypto.randomUUID`, it also works without https. */
export function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Stands for whoever uses this device, so that one person's sheets can be kept together. */
export function ownWriterId(): string {
  const known = localStorage.getItem(WRITER);
  if (known) return known;
  const id = randomId();
  localStorage.setItem(WRITER, id);
  return id;
}

export function sentSheets(): SentSheet[] {
  try {
    return JSON.parse(localStorage.getItem(SENT) ?? '[]') as SentSheet[];
  } catch {
    return [];
  }
}

const keep = (sheets: readonly SentSheet[]) => localStorage.setItem(SENT, JSON.stringify(sheets));

export async function sendSheet(sent: SentSheet, file: Blob): Promise<void> {
  // Remembered first: if the answer gets lost, the sheet may be there all the same.
  keep([...sentSheets().filter(({ id }) => id !== sent.id), sent]);
  const status = await call('PUT', sent, file);
  // Refused, so there is nothing to delete.
  if (status >= 400) {
    if (status < 500) forget(sent);
    throw new Error(messageFor(status));
  }
}

export async function deleteSheet(sent: SentSheet): Promise<void> {
  const status = await call('DELETE', sent);
  if (status >= 400 && status !== 404) throw new Error(messageFor(status));
  forget(sent);
}

const forget = (sent: SentSheet) => keep(sentSheets().filter(({ id }) => id !== sent.id));

async function call(method: string, { id, key }: SentSheet, body?: Blob): Promise<number> {
  if (!SERVICE) throw new Error('This app has no place to send sheets to.');
  try {
    const response = await fetch(`${SERVICE}/sheets/${id}`, {
      method,
      headers: { 'Delete-Key': key },
      signal: AbortSignal.timeout(PATIENCE),
      ...(body ? { body } : {}),
    });
    return response.status;
  } catch (error) {
    console.error('The upload service did not answer:', error);
    throw new Error('No answer. Check the connection and try again.', { cause: error });
  }
}

function messageFor(status: number): string {
  if (status === 429) return 'Too many at once. Try again in a minute.';
  if (status === 503) return 'There are enough sheets for now. Thank you!';
  return 'The sheet was not accepted. You can still save it as a file.';
}
