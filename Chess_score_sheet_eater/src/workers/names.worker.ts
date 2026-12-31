/** Reads the players' names on its own thread. */
import * as ort from 'onnxruntime-web/wasm';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { messageOf } from '../core/message-of';
import { chooseName, type Vocabulary } from '../core/recognition/name-reading';
import type { GrayImage } from '../core/scoresheet/image';
import type { NameReply, NameRequest } from '../services/names/messages';
import { NameModel } from '../services/names/name-model';

const reply = (message: NameReply) => self.postMessage(message);

// As in read.worker.ts.
ort.env.wasm.wasmPaths = { wasm: wasmUrl };
ort.env.wasm.numThreads = 1;

self.onmessage = async ({ data: { folder, images, known } }: MessageEvent<NameRequest>) => {
  try {
    const [encoder, decoder, vocabulary] = await Promise.all([
      fetchFile(`${folder}encoder.onnx`).then(bytes),
      fetchFile(`${folder}decoder.onnx`).then(bytes),
      fetchFile(`${folder}vocabulary.json`).then((file) => file.json() as Promise<Vocabulary>),
    ]);
    const model = await NameModel.load({ encoder, decoder, vocabulary });
    const read = async (image: GrayImage) => {
      const reading = await model.read(image, known);
      return reading && chooseName(reading);
    };
    reply({ type: 'read', names: { white: await read(images.white), black: await read(images.black) } });
  } catch (error) {
    reply({ type: 'failed', error: messageOf(error) });
  }
};

async function fetchFile(url: string): Promise<Response> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response;
}

const bytes = async (file: Response) => new Uint8Array(await file.arrayBuffer());
