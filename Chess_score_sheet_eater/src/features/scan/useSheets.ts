import { useEffect, useRef, useState } from 'react';
import { messageOf } from '../../core/message-of';
import { choiceOf, type FormChoice, type Quad } from '../../core/scoresheet/layout';
import type { SheetReading } from '../../services/scoresheet/pipeline';
import { SheetReader } from '../../services/scoresheet/sheet-reader';
import type { SavedSheet } from '../../services/storage';
import { openBefore, openSheet, rememberSheet, type OpenedSheet } from './open-sheet';

export interface Sheet extends OpenedSheet {
  /** Changes whenever the cells do. */
  readonly id: number;
}

/** The photos being worked on, starting with those of a saved scan. */
export function useSheets(saved: readonly SavedSheet[]) {
  const [reader] = useState(() => new SheetReader());
  const [sheets, setSheets] = useState<readonly Sheet[]>([]);
  const [busy, setBusy] = useState(saved.length > 0);
  const [error, setError] = useState<string | null>(null);
  /** Only the newest request may update the screen; slower, older ones are dropped. */
  const newest = useRef(0);
  /** The worker remembers one photo at a time, which saves a phone a lot of memory. */
  const inWorker = useRef<Blob | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    if (saved.length > 0) {
      void run(async () => {
        const opened: OpenedSheet[] = [];
        for (const sheet of saved) opened.push(await read(sheet));
        return opened;
      });
    }
    return () => {
      newest.current += 1;
      inWorker.current = null;
      reader.close();
    };
    // Only for the first render: afterwards this hook's own state is the truth.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function run(work: () => Promise<readonly (OpenedSheet & { id?: number })[]>) {
    const request = ++newest.current;
    // One at a time, or a second photo could slip in between two steps for the first.
    const previous = queue.current;
    const result = previous.then(work);
    queue.current = result.catch(() => undefined);
    try {
      const next = await result;
      if (request !== newest.current) return;
      setSheets(next.map((sheet, index) => ({ ...sheet, id: sheet.id ?? request * 2 + index })));
      setError(null);
    } catch (failure) {
      if (request !== newest.current) return;
      setError(messageOf(failure));
    }
    setBusy(false);
  }

  function start(work: Parameters<typeof run>[0]) {
    setBusy(true);
    setError(null);
    void run(work);
  }

  function read(sheet: SavedSheet): OpenedSheet | Promise<OpenedSheet> {
    const before = openBefore(sheet);
    if (before) return before;
    inWorker.current = sheet.photo;
    return openSheet(reader, sheet);
  }

  /** Reads one of the sheets again, with another form or another grid. */
  function change(sheet: Sheet, work: () => Promise<SheetReading>) {
    start(async () => {
      if (inWorker.current !== sheet.photo) {
        inWorker.current = sheet.photo;
        await reader.open(sheet.photo);
      }
      const reading = await work();
      const grid = { form: choiceOf(reading.form), corners: reading.blocks.map(({ corners }) => corners) };
      const { photo, steps } = sheet;
      const changed = rememberSheet({ photo, steps, reading, grid });
      return sheets.map((other) => (other.photo === photo ? changed : other));
    });
  }

  return {
    sheets,
    busy,
    error,
    add: (photo: Blob) => start(async () => [...sheets, await read({ photo, grid: null })]),
    remove: (sheet: Sheet) => setSheets(sheets.filter((other) => other !== sheet)),
    adjust: (sheet: Sheet, form: FormChoice, corners: readonly Quad[]) =>
      change(sheet, () => reader.adjust(form, corners)),
    chooseForm: (sheet: Sheet, form: FormChoice) => change(sheet, () => reader.useForm(form)),
  };
}
