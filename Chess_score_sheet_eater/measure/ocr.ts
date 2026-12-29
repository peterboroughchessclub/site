/** What general OCR needs to know about chess. The app used it before it had its own model. */
import type { GrayImage } from '../src/core/scoresheet/image';

/** Everything that appears in either notation. */
export const CHESS_CHARACTERS = "abcdefghABCDEFGHKNOPQRSTtkx12345678=+#-0()'.:";

/** How often OCR returns nonsense for a handwritten cell. Estimated on four real sheets. */
export const OCR_GARBLED = 0.2;

/** Cuts off the ruled lines, then adds the white border that OCR engines expect. */
export function trimForOcr(cell: GrayImage): GrayImage {
  const cutX = Math.round(cell.width * 0.065);
  const cutY = Math.round(cell.height * 0.17);
  const border = 20;
  const inner = { width: cell.width - 2 * cutX, height: cell.height - 2 * cutY };
  const width = inner.width + 2 * border;
  const height = inner.height + 2 * border;
  const data = new Uint8Array(width * height).fill(255);
  for (let y = 0; y < inner.height; y++) {
    const from = (y + cutY) * cell.width + cutX;
    data.set(cell.data.subarray(from, from + inner.width), (y + border) * width + border);
  }
  return { width, height, data };
}
