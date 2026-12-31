/** Runs the search for the most likely game, which takes seconds, on its own thread. */
import { messageOf } from '../core/message-of';
import { createGame } from '../core/chess/game';
import { parseFen } from '../core/chess/position';
import { inkReading } from '../core/recognition/ink-reading';
import type { Notation } from '../core/recognition/notation';
import { castlingReading, UNREAD } from '../core/recognition/reading';
import { chooseNotation, GameSearch } from '../core/reconstruction/reconstruct';
import type { ReadSheet, SearchReply, SearchRequest } from '../services/reconstruction/messages';

const reply = (message: SearchReply) => self.postMessage(message);

let search: GameSearch | null = null;
let notations: Notation[] = [];

function open(read: readonly ReadSheet[]): GameSearch {
  const start = parseFen(createGame().startFen);
  const sheets = read.map(({ cells, notation }) => {
    const entries = cells.map(({ scores, written, castles }) => ({
      reading: castles ? castlingReading(castles) : scores ? inkReading(scores) : UNREAD,
      written,
    }));
    return { entries, notation: notation ?? chooseNotation(start, entries) };
  });
  notations = sheets.map(({ notation }) => notation);
  return new GameSearch(start, sheets);
}

let sheets: readonly ReadSheet[] = [];

self.onmessage = ({ data }: MessageEvent<SearchRequest>) => {
  if (data.type === 'open') {
    // Opened with the first question, which can then report what goes wrong.
    sheets = data.sheets;
    search = null;
    return;
  }
  try {
    search ??= open(sheets);
    if (data.type === 'score') {
      reply({ type: 'scored', tried: search.scoreBeginnings(data.beginnings) });
      return;
    }
    if (data.type === 'clashes') {
      reply({ type: 'clashed', clashes: search.clashes(data.game) });
      return;
    }
    if (data.type === 'rows') {
      reply({ type: 'rowsTried', rows: search.forgottenRows(data.game, data.ply, data.trouble) });
      return;
    }
    const found = search.reconstruct({
      known: data.known,
      onProgress: (done, total) => reply({ type: 'progress', done, total }),
    });
    reply({ type: 'found', game: { ...found, notations } });
  } catch (error) {
    console.error('Reconstruction worker error:', error);
    reply({ type: 'failed', error: messageOf(error) });
  }
};
