/** Reading and writing pictures in Node, for tests and measurements. */
import { readFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import type { GrayImage } from '../../src/core/scoresheet/image';

/** PGM is the simplest greyscale format: a short text header, then one byte per pixel. */
export function readPgm(path: string): GrayImage {
  const bytes = readFileSync(path);
  const header = /^P5\s(\d+) (\d+)\s255\s/.exec(bytes.subarray(0, 40).toString('latin1'));
  if (!header) throw new Error(`${path} is not a binary PGM file`);
  return {
    width: Number(header[1]),
    height: Number(header[2]),
    data: new Uint8Array(bytes.subarray(header[0].length)),
  };
}

export function encodePng({ width, height, data }: GrayImage): Buffer {
  // Each row starts with a byte naming its filter; 0 means none.
  const rows = Buffer.alloc(height * (width + 1));
  for (let y = 0; y < height; y++) {
    rows.set(data.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  }
  const size = Buffer.alloc(13);
  size.writeUInt32BE(width, 0);
  size.writeUInt32BE(height, 4);
  size[8] = 8; // bits per pixel; the zeros after it mean greyscale, uninterlaced
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    chunk('IHDR', size),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Every image in one picture, `columns` to a row, for checking by eye. */
export function contactSheet(images: readonly GrayImage[], columns: number): GrayImage {
  const { width: w = 1, height: h = 1 } = images[0] ?? {};
  const width = columns * w;
  const height = Math.ceil(images.length / columns) * h;
  const data = new Uint8Array(width * height);
  images.forEach((image, index) => {
    const left = (index % columns) * w;
    const top = Math.floor(index / columns) * h;
    for (let y = 0; y < h; y++) {
      data.set(image.data.subarray(y * w, (y + 1) * w), (top + y) * width + left);
    }
  });
  return { width, height, data };
}

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, check]);
}
