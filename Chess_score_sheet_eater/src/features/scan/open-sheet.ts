import type { SheetReading, SheetSteps } from '../../services/scoresheet/pipeline';
import type { SheetReader } from '../../services/scoresheet/sheet-reader';
import type { SavedSheet } from '../../services/storage';

export interface OpenedSheet extends SavedSheet {
  readonly steps: SheetSteps;
  readonly reading: SheetReading;
}

/** Photos that were read before, so that going between photo and board is immediate. */
const readBefore = new WeakMap<Blob, OpenedSheet>();

export function rememberSheet(sheet: OpenedSheet): OpenedSheet {
  readBefore.set(sheet.photo, sheet);
  return sheet;
}

export function openBefore({ photo, grid }: SavedSheet): OpenedSheet | null {
  const before = readBefore.get(photo);
  return before && before.grid === grid ? before : null;
}

export async function openSheet(reader: SheetReader, { photo, grid }: SavedSheet): Promise<OpenedSheet> {
  const { steps, reading } = await reader.open(photo);
  return rememberSheet({
    photo,
    grid,
    steps,
    reading: grid ? await reader.adjust(grid.form, grid.corners) : reading,
  });
}
