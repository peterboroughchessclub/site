import { choiceOf, type FormChoice, type Quad } from '../src/core/scoresheet/layout';
import type { ScoresheetPipeline, SheetReading } from '../src/services/scoresheet/pipeline';
import { readPgm } from '../tests/support/images';

/** Where the blocks were when someone saved the sheet in the app. */
export interface Grid {
  readonly form: FormChoice;
  readonly corners: readonly Quad[];
}

/** As fractions of the photo: a fifth of a row. */
const SAME = 0.006;

/**
 * Reads a photo as the app did. The saved grid is used only if another one is found now, as
 * after someone moved its corners: fitting it a second time moves the cells a little.
 */
export function openPhoto(pipeline: ScoresheetPipeline, path: string, grid?: Grid): SheetReading {
  const { reading } = pipeline.open(readPgm(path));
  if (!grid) return reading;
  const isSame =
    reading.detected &&
    JSON.stringify(choiceOf(reading.form)) === JSON.stringify(grid.form) &&
    reading.blocks.every(({ corners }, block) =>
      corners.every(({ x, y }, index) => {
        const saved = grid.corners[block]?.[index];
        return saved && Math.abs(saved.x - x) < SAME && Math.abs(saved.y - y) < SAME;
      }),
    );
  return isSame ? reading : pipeline.adjust(grid.form, grid.corners);
}
