/**
 * The page's side of the scoresheet worker. Unlike UCI, this protocol is ours, so each
 * message carries an id and every request can simply return a Promise.
 */
import type { FormChoice, Quad } from '../../core/scoresheet/layout';
import type { OpenedSheet, SheetReply, SheetRequest } from './messages';
import type { SheetReading } from './pipeline';

type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;

interface Waiting {
  readonly resolve: (reply: SheetReply) => void;
  readonly reject: (error: Error) => void;
}

export class SheetReader {
  private worker: Worker | null = null;
  private nextId = 0;
  private readonly waiting = new Map<number, Waiting>();

  /** The first call also starts the worker, which loads OpenCV. */
  async open(photo: Blob): Promise<OpenedSheet> {
    const reply = await this.ask({ type: 'open', photo });
    if (reply.type !== 'opened') throw new Error('The worker gave an unexpected reply');
    return reply.sheet;
  }

  /** Looks again for one form only. */
  useForm(form: FormChoice): Promise<SheetReading> {
    return this.askForReading({ type: 'useForm', form });
  }

  adjust(form: FormChoice, corners: readonly Quad[]): Promise<SheetReading> {
    return this.askForReading({ type: 'adjust', form, corners });
  }

  private async askForReading(request: WithoutId<SheetRequest>): Promise<SheetReading> {
    const reply = await this.ask(request);
    if (reply.type !== 'adjusted') throw new Error('The worker gave an unexpected reply');
    return reply.reading;
  }

  /** Ends the worker, which is also what releases OpenCV's memory. */
  close(reason = new Error('The scoresheet reader was closed')): void {
    this.worker?.terminate();
    this.worker = null;
    const waiting = [...this.waiting.values()];
    this.waiting.clear();
    for (const { reject } of waiting) reject(reason);
  }

  private ask(request: WithoutId<SheetRequest>): Promise<SheetReply> {
    const worker = (this.worker ??= this.start());
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      worker.postMessage({ ...request, id });
    });
  }

  private start(): Worker {
    // Vite recognises this exact form, and bundles the worker with everything it imports.
    const worker = new Worker(new URL('../../workers/scoresheet.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = ({ data: reply }: MessageEvent<SheetReply>) => {
      const waiting = this.waiting.get(reply.id);
      this.waiting.delete(reply.id);
      if (reply.type === 'failed') waiting?.reject(new Error(reply.error));
      else waiting?.resolve(reply);
    };
    worker.onerror = (event) => {
      console.error('Scoresheet worker could not run:', event.message);
      this.close(
        new Error('The image tools could not be loaded. Check your connection and try again.'),
      );
    };
    return worker;
  }
}
