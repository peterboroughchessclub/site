/** The messages between the page and the scoresheet worker. Both sides import these types. */
import type { FormChoice, Quad } from '../../core/scoresheet/layout';
import type { SheetReading, SheetSteps } from './pipeline';

export interface OpenedSheet {
  readonly steps: SheetSteps;
  readonly reading: SheetReading;
}

export type SheetRequest =
  | { readonly id: number; readonly type: 'open'; readonly photo: Blob }
  | { readonly id: number; readonly type: 'useForm'; readonly form: FormChoice }
  | {
      readonly id: number;
      readonly type: 'adjust';
      readonly form: FormChoice;
      readonly corners: readonly Quad[];
    };

export type SheetReply =
  | { readonly id: number; readonly type: 'opened'; readonly sheet: OpenedSheet }
  | { readonly id: number; readonly type: 'adjusted'; readonly reading: SheetReading }
  | { readonly id: number; readonly type: 'failed'; readonly error: string };
