/**
 * Runs the scoresheet pipeline on its own thread. OpenCV (about 13 MB) is imported here
 * and nowhere else, so it is downloaded only when someone opens a photo.
 */
import cvModule from '@techstark/opencv-js';
import { messageOf } from '../core/message-of';
import type { SheetReply, SheetRequest } from '../services/scoresheet/messages';
import { ScoresheetPipeline, type GrayImage, type SheetReading } from '../services/scoresheet/pipeline';

/** Large enough for detail; small enough for the canvas limits of phones. */
const MAX_SIDE = 4096;

// The import is a Promise at run time, although its types say it is ready to use.
const pipeline = Promise.resolve(cvModule).then((cv) => new ScoresheetPipeline(cv));

self.onmessage = async ({ data: request }: MessageEvent<SheetRequest>) => {
  const { id } = request;
  try {
    if (request.type === 'open') {
      const photo = await decode(request.photo);
      const sheet = (await pipeline).open(photo);
      const { evened, ink, lines } = sheet.steps;
      const images = [evened, ink, lines, ...imagesOf(sheet.reading)];
      reply({ id, type: 'opened', sheet }, images);
    } else {
      const sheet = await pipeline;
      const reading =
        request.type === 'useForm'
          ? sheet.useForm(request.form)
          : sheet.adjust(request.form, request.corners);
      reply({ id, type: 'adjusted', reading }, imagesOf(reading));
    }
  } catch (error) {
    console.error('Scoresheet worker error:', error);
    reply({ id, type: 'failed', error: messageOf(error) });
  }
};

function imagesOf({ cells, names }: SheetReading): GrayImage[] {
  return [...cells.map((cell) => cell.image), ...(names ? [names.white, names.black] : [])];
}

/**
 * Listing the pixel buffers in `transfer` hands them over instead of copying them. This
 * thread can no longer use them afterwards, which is fine: they are finished copies.
 */
function reply(message: SheetReply, images: readonly GrayImage[] = []): void {
  self.postMessage(message, { transfer: images.map((image) => image.data.buffer) });
}

async function decode(photo: Blob): Promise<GrayImage> {
  let bitmap: ImageBitmap;
  try {
    // This also applies the rotation that phones record alongside the picture.
    bitmap = await createImageBitmap(photo);
  } catch {
    throw new Error('This file could not be opened as a picture. Try a JPEG or PNG.');
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('This browser could not process the picture.');
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const { data: rgba } = context.getImageData(0, 0, width, height);
  const data = new Uint8Array(width * height);
  for (let i = 0, j = 0; i < data.length; i++, j += 4) {
    // The usual weights for brightness: the eye is most sensitive to green.
    data[i] = 0.299 * (rgba[j] ?? 0) + 0.587 * (rgba[j + 1] ?? 0) + 0.114 * (rgba[j + 2] ?? 0);
  }
  return { width, height, data };
}
