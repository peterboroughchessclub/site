/** Pictures that are meant to leave the device, drawn with the browser's own canvas. */
import type { GrayImage } from '../core/scoresheet/image';
import type { SharedArea } from '../core/scoresheet/shared-sheet';

/** Pixels on the longer side. Enough for the reader, which shrinks each cell further. */
const LONGEST = 3000;

/**
 * Only the moves on a sheet. Drawing it anew also leaves out what a phone hides in a photo,
 * such as the place where it was taken.
 */
export async function pictureOfMoves(photo: Blob, { outline, box }: SharedArea): Promise<Blob> {
  const bitmap = await createImageBitmap(photo);
  try {
    const source = { width: box.width * bitmap.width, height: box.height * bitmap.height };
    const scale = Math.min(1, LONGEST / Math.max(source.width, source.height));
    const [canvas, context] = newCanvas(source.width * scale, source.height * scale);
    const draw = () =>
      context.drawImage(
        bitmap,
        box.x * bitmap.width,
        box.y * bitmap.height,
        source.width,
        source.height,
        0,
        0,
        canvas.width,
        canvas.height,
      );
    const points = outline.map(({ x, y }) => ({
      x: ((x - box.x) / box.width) * canvas.width,
      y: ((y - box.y) / box.height) * canvas.height,
    }));
    draw();
    // About the colour of the paper: a hard edge would look like a printed line.
    context.fillStyle = paperColour(context, points);
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.beginPath();
    points.forEach(({ x, y }) => context.lineTo(x, y));
    context.closePath();
    context.clip();
    draw();
    return await toBlob(canvas, 'image/jpeg');
  } finally {
    bitmap.close();
  }
}

/** The middle value of each colour, along the edge of what will be shown. */
function paperColour(context: CanvasRenderingContext2D, points: readonly { x: number; y: number }[]): string {
  const { width, height } = context.canvas;
  const seen: Uint8ClampedArray[] = [];
  points.forEach((from, index) => {
    const to = points[(index + 1) % points.length] ?? from;
    for (let step = 0; step < 20; step++) {
      const at = (a: number, b: number, size: number) =>
        Math.min(size - 1, Math.max(0, Math.round(a + ((b - a) * step) / 20)));
      seen.push(context.getImageData(at(from.x, to.x, width), at(from.y, to.y, height), 1, 1).data);
    }
  });
  const middle = (channel: number) =>
    seen.map((pixel) => pixel[channel] ?? 255).sort((a, b) => a - b)[seen.length >> 1] ?? 255;
  return `rgb(${middle(0)} ${middle(1)} ${middle(2)})`;
}

export interface LabelledCell {
  readonly label: string;
  /** The same move on each sheet that has it. */
  readonly images: readonly GrayImage[];
}

/** More on one picture would be too small to read, since AI services shrink large pictures. */
const PER_PICTURE = 40;
const COLUMNS = 4;
const MARGIN = 12;
const LABEL_HEIGHT = 34;

/** The handwriting of some moves, each under its number. */
export async function picturesOfCells(cells: readonly LabelledCell[]): Promise<Blob[]> {
  const pictures: Blob[] = [];
  for (let start = 0; start < cells.length; start += PER_PICTURE) {
    pictures.push(await pictureOf(cells.slice(start, start + PER_PICTURE)));
  }
  return pictures;
}

async function pictureOf(cells: readonly LabelledCell[]): Promise<Blob> {
  const images = cells.flatMap((cell) => cell.images);
  const across = Math.max(...images.map(({ width }) => width)) + MARGIN;
  const down = Math.max(...images.map(({ height }) => height));
  const most = Math.max(...cells.map((cell) => cell.images.length));
  const rowHeight = LABEL_HEIGHT + most * down + MARGIN;
  const columns = Math.min(COLUMNS, cells.length);
  const [canvas, context] = newCanvas(columns * across + MARGIN, Math.ceil(cells.length / columns) * rowHeight);
  context.fillStyle = 'white';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = 'black';
  context.font = 'bold 24px sans-serif';
  cells.forEach(({ label, images: own }, index) => {
    const left = MARGIN + (index % columns) * across;
    const top = Math.floor(index / columns) * rowHeight;
    context.fillText(label, left, top + LABEL_HEIGHT - 8);
    own.forEach((image, sheet) => {
      const pixels = context.createImageData(image.width, image.height);
      image.data.forEach((level, pixel) => pixels.data.set([level, level, level, 255], pixel * 4));
      context.putImageData(pixels, left, top + LABEL_HEIGHT + sheet * down);
    });
  });
  return toBlob(canvas, 'image/png');
}

function newCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot draw pictures');
  return [canvas, context];
}

function toBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be made'))), type, 0.9);
  });
}
