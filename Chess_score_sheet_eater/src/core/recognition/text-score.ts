/**
 * Lets text from an OCR engine score any spelling of a move.
 *
 * The question is "if this had been written, how likely is it that the engine would have
 * read that?" Each kind of mistake has a cost, and the cheapest set of mistakes that
 * turns the spelling into the text decides. Costs are negative log-probabilities, so
 * adding them multiplies the chances. The values are estimates, not yet learned from data.
 */
import { UNREAD, type CellReading } from './reading';

const COST = {
  same: 0.05,
  /** Right letter in the wrong size, such as `k` for `K`. */
  letterCase: 0.3,
  lookalike: 2.5,
  /** One in ten misread, and then any of a few dozen characters. */
  different: 5,
  missed: 3,
  /** A character where there was none. Dearer than a missed one: it could be any. */
  added: 6,
  /** Small marks are easily lost, or seen in a speck. */
  smallMissed: 1,
  smallAdded: 2,
};
/** A character that has nothing to do with the move: any of about twenty common ones. */
const UNRELATED = 3;
const SMALL_MARKS = '-.:+=()\' ,"';

/** Characters that look alike in handwriting. O and 0 differ in name only. */
const LOOKALIKES = ['O0QDCaGo', '1lI|/7Tt', '5Ss', '8B&3', '6Gb', '9gqa', '4Aqu', '2Zz', 'ceo', 'f+t', 'xX*%K', 'NMHWn', 'hbkn', 'RKPA', 'db', '-~_=', '#H'];

/**
 * `garbled` is how often this reader returns nonsense, from 0 to 1. It limits how much one
 * cell can say against a move: with a poor reader, a complete mismatch means very little.
 */
export function textReading(read: string, garbled = 0.02): CellReading {
  const text = read.replace(/\s+/g, '');
  // Reading nothing says little about which move it was. Without this, short moves would win.
  if (text === '') return UNREAD;

  const unrelated = -UNRELATED * text.length;
  // A search asks about the same spellings again and again.
  const known = new Map<string, number>();
  return {
    unrelated,
    logLikelihood(spelling) {
      let score = known.get(spelling);
      if (score === undefined) {
        score = Math.log(
          (1 - garbled) * Math.exp(-editCost(spelling, text)) + garbled * Math.exp(unrelated),
        );
        known.set(spelling, score);
      }
      return score;
    },
  };
}

/** Weighted edit distance: the cheapest way to turn what was written into what was read. */
export function editCost(written: string, read: string): number {
  let previous = [0];
  for (const char of read) previous.push((previous.at(-1) ?? 0) + addedCost(char));

  for (const from of written) {
    const current = [(previous[0] ?? 0) + missedCost(from)];
    [...read].forEach((to, index) => {
      current.push(
        Math.min(
          (previous[index] ?? 0) + replaceCost(from, to),
          (previous[index + 1] ?? 0) + missedCost(from),
          (current[index] ?? 0) + addedCost(to),
        ),
      );
    });
    previous = current;
  }
  return previous.at(-1) ?? 0;
}

function missedCost(char: string): number {
  return SMALL_MARKS.includes(char) ? COST.smallMissed : COST.missed;
}

function addedCost(char: string): number {
  return SMALL_MARKS.includes(char) ? COST.smallAdded : COST.added;
}

function replaceCost(from: string, to: string): number {
  if (from === to || (isRound(from) && isRound(to))) return COST.same;
  if (from.toLowerCase() === to.toLowerCase()) return COST.letterCase;
  const alike = LOOKALIKES.some((group) => group.includes(from) && group.includes(to));
  return alike ? COST.lookalike : COST.different;
}

const isRound = (char: string) => 'O0o'.includes(char);
