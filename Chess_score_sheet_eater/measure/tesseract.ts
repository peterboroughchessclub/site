/** Tesseract, a general OCR engine for printed text, as the number to beat. */
import { createRequire } from 'node:module';
import { createScheduler, createWorker, OEM, PSM } from 'tesseract.js';
import { CHESS_CHARACTERS, trimForOcr } from './ocr';
import type { GrayImage } from '../src/core/scoresheet/image';
import { encodePng } from '../tests/support/images';

/** English data from an npm package, so that nothing is downloaded while measuring. */
const english = createRequire(import.meta.url)('@tesseract.js-data/eng') as { langPath: string };

const WORKERS = 4;

export interface TesseractOptions {
  /** Leave out the ruled lines round the cell, and whatever crosses them. */
  readonly insideOnly: boolean;
  readonly chessCharactersOnly: boolean;
  readonly workers?: number;
}

export async function startTesseract(options: TesseractOptions) {
  const scheduler = createScheduler();
  await Promise.all(
    Array.from({ length: options.workers ?? WORKERS }, async () => {
      const worker = await createWorker('eng', OEM.LSTM_ONLY, {
        langPath: english.langPath,
        cacheMethod: 'none',
      });
      await worker.setParameters({
        tessedit_pageseg_mode: PSM.SINGLE_LINE,
        ...(options.chessCharactersOnly && { tessedit_char_whitelist: CHESS_CHARACTERS }),
      });
      scheduler.addWorker(worker);
    }),
  );
  return {
    async read(cell: GrayImage): Promise<string> {
      const image = encodePng(options.insideOnly ? trimForOcr(cell) : cell);
      const { data } = await scheduler.addJob('recognize', image);
      return data.text.trim();
    },
    stop: () => scheduler.terminate(),
  };
}
