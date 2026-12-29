/** Reads the players' names above the moves. Nothing leaves the device. */
import type { NameReply, NameRequest } from './messages';

/** Whether the model is there, see vite.config.ts. If not, names are typed. */
export const canReadNames = import.meta.env.VITE_NAME_READER as unknown as boolean;

export type FoundNames = Extract<NameReply, { type: 'read' }>['names'];

/** The files are large (about 64 MB), so they are fetched when a name is first read. */
export function readNames(request: Pick<NameRequest, 'images' | 'known'>): Promise<FoundNames> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../../workers/names.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data: reply }: MessageEvent<NameReply>) => {
      // This also releases the memory of the model.
      worker.terminate();
      if (reply.type === 'read') resolve(reply.names);
      else reject(new Error(reply.error));
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(`Names worker could not run: ${event.message}`));
    };
    const folder = new URL(`${import.meta.env.BASE_URL}names/`, location.href).href;
    worker.postMessage({ ...request, folder } satisfies NameRequest);
  });
}
