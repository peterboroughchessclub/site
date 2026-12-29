/** Two ways to run the same Stockfish files: in a Web Worker, or on the page's own thread. */
import type { ConnectEngine } from './engine-client';

const ENGINE_URL = `${import.meta.env.BASE_URL}engines/stockfish-19-lite-single`;
const LOAD_ERROR = 'The chess engine could not be loaded. Check your connection and try again.';

/**
 * The normal way. The engine's own .js file is the worker script: it fetches the
 * .wasm beside it, then treats each posted string as a UCI command.
 */
export const connectWorker: ConnectEngine = ({ onLine, onError }) => {
  const worker = new Worker(`${ENGINE_URL}.js`);
  worker.onmessage = (event: MessageEvent<unknown>) => {
    if (typeof event.data === 'string') onLine(event.data);
  };
  // Fires if the script or the .wasm cannot be fetched, and if the engine crashes later.
  worker.onerror = (event) => {
    console.error('Stockfish worker error:', event.message);
    onError(LOAD_ERROR);
  };
  return {
    send: (command) => worker.postMessage(command),
    close: () => worker.terminate(),
  };
};

interface EngineModule {
  locateFile: (file: string) => string;
  listener: (line: string) => void;
  /** Added by the engine script: calls an exported C++ function. */
  ccall?: (name: string, returns: null, types: string[], args: string[], options: object) => unknown;
}

type EngineScript = HTMLScriptElement & {
  _exports?: (module: EngineModule) => Promise<unknown>;
};

/**
 * The wrong way, for the Lab page only. The same WebAssembly, called directly from the
 * page, so it competes with rendering and input for one thread.
 */
export const connectMainThread: ConnectEngine = ({ onLine, onError }) => {
  let closed = false;
  const queue: string[] = [];
  const module: EngineModule = {
    locateFile: () => `${ENGINE_URL}.wasm`,
    // Deferred, because the engine is still inside a call when it prints.
    listener: (line) => setTimeout(() => !closed && onLine(line), 0),
  };

  const run = (command: string) => {
    module.ccall?.('command', null, ['string'], [command], { async: command.startsWith('go') });
  };

  const script: EngineScript = document.createElement('script');
  script.src = `${ENGINE_URL}.js`;
  script.onerror = () => onError(LOAD_ERROR);
  script.onload = async () => {
    try {
      if (!script._exports) throw new Error('The engine script has no _exports function');
      await script._exports(module);
      for (const command of queue.splice(0)) run(command);
    } catch (error) {
      console.error('Stockfish main-thread error:', error);
      onError(LOAD_ERROR);
    }
  };
  document.head.append(script);

  return {
    send: (command) => (module.ccall ? run(command) : queue.push(command)),
    // There is no terminate() here: a page cannot stop its own thread. Another point for workers.
    close: () => {
      closed = true;
      if (module.ccall) run('stop');
      script.remove();
    },
  };
};
