/** Runs the search for the most likely game, which takes seconds, on its own thread. */
import { inkReading } from '../core/recognition/ink-reading';
import { castlingReading, UNREAD } from '../core/recognition/reading';
import { parseFen } from '../core/chess/position';
import { chooseNotation, reconstruct } from '../core/reconstruction/reconstruct';
import { createGame } from '../core/chess/game';
import type { SearchReply, SearchRequest } from '../services/reconstruction/messages';

const reply = (message: SearchReply) => self.postMessage(message);

self.onmessage = ({ data }: MessageEvent<SearchRequest>) => {
  try {
    const start = parseFen(createGame().startFen);
    const sheets = data.sheets.map(({ cells, notation }) => {
      const entries = cells.map(({ scores, written, castles }) => ({
        reading: castles ? castlingReading(castles) : scores ? inkReading(scores) : UNREAD,
        written,
      }));
      return { entries, notation: notation ?? chooseNotation(start, entries) };
    });
    const found = reconstruct(start, sheets, {
      known: data.known,
      onProgress: (done, total) => reply({ type: 'progress', done, total }),
    });
    reply({ type: 'found', game: { ...found, notations: sheets.map(({ notation }) => notation) } });
  } catch (error) {
    console.error('Reconstruction worker error:', error);
    reply({ type: 'failed', error: error instanceof Error ? error.message : String(error) });
  }
};
