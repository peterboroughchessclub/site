/**
 * `npm run measure -- names`: how well are the players' names found and read? The right names
 * come from `scoresheets/names.json`, as `{ "1": ["White's name", "Black's name"] }`.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import * as ort from 'onnxruntime-web/wasm';
import { it } from 'vitest';
import { chooseName, cleanName, type Vocabulary } from '../src/core/recognition/name-reading';
import { NameModel } from '../src/services/names/name-model';
import { ScoresheetPipeline } from '../src/services/scoresheet/pipeline';
import { loadOpenCv } from '../tests/services/load-opencv';
import { contactSheet, encodePng, readPgm } from '../tests/support/images';

const NAMES = 'scoresheets/names.json';

it.skipIf(!existsSync(NAMES))('reads the names', async () => {
  ort.env.wasm.numThreads = 1;
  const names = JSON.parse(readFileSync(NAMES, 'utf8')) as Record<string, [string, string]>;
  const file = (name: string) => readFileSync(`public/names/${name}`);
  const model = await NameModel.load({
    encoder: new Uint8Array(file('encoder.onnx')),
    decoder: new Uint8Array(file('decoder.onnx')),
    vocabulary: JSON.parse(file('vocabulary.json').toString('utf8')) as Vocabulary,
  });
  const everyone = [...new Set(Object.values(names).flat())].filter((name) => name !== '');
  const pipeline = new ScoresheetPipeline(await loadOpenCv());
  const table: Record<string, Record<string, string>> = {};
  const pictures = [];
  for (const [sheet, [white, black]] of Object.entries(names)) {
    const { names: images } = pipeline.open(readPgm(`scoresheets/sheet-${sheet}.pgm`)).reading;
    if (!images) {
      table[sheet] = { 'really is': 'NOT FOUND' };
      continue;
    }
    for (const [image, name] of [[images.white, white], [images.black, black]] as const) {
      pictures.push(cleanName(image) ?? { width: 1, height: 1, data: new Uint8Array(1) });
      const started = performance.now();
      const reading = await model.read(image, everyone);
      const others = reading && { ...reading, known: reading.known.filter((own) => own.name !== name) };
      table[`${sheet} ${name}`] = {
        'first time': (reading && chooseName({ ...reading, known: [] })) ?? '-',
        'if known': (reading && chooseName(reading)) ?? '-',
        'only others known': (others && chooseName(others)) ?? '-',
        scores: reading ? [...reading.known].sort((a, b) => b.score - a.score).slice(0, 2).map((own) => `${own.name} ${own.score.toFixed(1)}`).join(', ') : '',
        free: reading?.free.map(({ text, score }) => `${text} ${Math.exp(score).toFixed(2)}`).join(' / ') ?? '',
        seconds: ((performance.now() - started) / 1000).toFixed(1),
      };
    }
  }
  pipeline.close();
  console.table(table);
  const folder = process.env['OUT'];
  if (!folder) return;
  // The cuts differ in size from form to form, so each goes on a page of its own size.
  const [width, height] = [560, 160];
  const pages = pictures.map((own) => {
    const data = new Uint8Array(width * height).fill(230);
    for (let y = 0; y < Math.min(height, own.height); y++) {
      data.set(own.data.subarray(y * own.width, y * own.width + Math.min(width, own.width)), y * width);
    }
    return { width, height, data };
  });
  writeFileSync(`${folder}/names.png`, encodePng(contactSheet(pages, 3)));
}, 180_000);
