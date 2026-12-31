import { describe, expect, it } from 'vitest';
import type { GameDetails } from '../../src/core/chess/game-details';
import { FORMS, movesOnly, UNIT_SQUARE, type Quad } from '../../src/core/scoresheet/layout';
import { describeSheet, packSheet, sharedArea, unpackSheet } from '../../src/core/scoresheet/shared-sheet';

const [form] = FORMS;
const UNKNOWN: GameDetails = { date: '', event: '', result: '*' };
const id = '0123456789abcdef0123456789abcdef';

function description(writer: string | null = id, names: { white: string; black: string } | null = null, game = UNKNOWN, feedback = '') {
  const move = (san: string, cell: number | null, matchesInk = true) => ({
    san,
    cells: [cell],
    probability: 1,
    alternatives: [],
    matchesInk,
  });
  return describeSheet({
    result: 'right',
    id,
    savedOn: '2026-12-29',
    form: form.id,
    box: { x: 0, y: 0.2, width: 1, height: 0.7 },
    corners: [UNIT_SQUARE, UNIT_SQUARE, UNIT_SQUARE],
    notation: 'algebraic',
    moves: [move('e4', 0), move('e5', null), move('Nf3', 1, false)],
    sheet: 0,
    cells: [
      { number: 1, side: 'white' },
      { number: 1, side: 'black' },
    ],
    writer,
    names,
    game,
    feedback,
    history: null,
  });
}

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 10, 1, 2]);
const pack = async (sheet: object) =>
  new Uint8Array(await packSheet(sheet as ReturnType<typeof description>, jpeg).arrayBuffer());

describe('a verified sheet', () => {
  it('says which move is in which cell', () => {
    expect(description()).toMatchObject({ cells: { '1w': 0, '1b': 2 }, unlike: ['1b'], permission: 'own' });
    expect(description(null)).toMatchObject({ writer: null, permission: 'given' });
  });

  it('comes out of the file as it went in', async () => {
    expect(unpackSheet(await pack(description()))).toEqual({ sheet: description(), photo: jpeg });
  });

  it('has names only if they were allowed', async () => {
    expect(description()).not.toHaveProperty('names');
    const named = description(id, { white: 'Zoë "Z" O’Neil', black: '' });
    expect(unpackSheet(await pack(named))?.sheet.names).toEqual({ white: 'Zoë "Z" O’Neil', black: '' });
    const wrong = ['Anna', { white: 'Anna' }, { white: '', black: '' }, { white: 'a\nb', black: '' }, { white: '<b>', black: '' }];
    for (const names of wrong) expect(unpackSheet(await pack({ ...named, names }))).toBeNull();
  });

  it('has what is known of the game', async () => {
    expect(description()).not.toHaveProperty('game');
    const game: GameDetails = { date: '2026-12-05', event: 'Club cup', result: '1/2-1/2' };
    const known = description(id, null, game);
    expect(unpackSheet(await pack(known))?.sheet.game).toEqual(game);
    const wrong = ['draw', UNKNOWN, { ...game, date: '5 December' }, { ...game, date: '2026-13-01' }, { ...game, event: 'a\nb' }, { ...game, result: 'toString' }];
    for (const change of wrong) expect(unpackSheet(await pack({ ...known, game: change }))).toBeNull();
  });

  it('has what the sender says about it, without anything invisible', async () => {
    expect(description(id, null, UNKNOWN, ' \n ')).not.toHaveProperty('feedback');
    const said = description(id, null, UNKNOWN, 'Row 3 → missed 🙂\u202e\nMove 14 is <Nf3>\u001b');
    expect(said.feedback).toBe('Row 3 → missed 🙂 \nMove 14 is <Nf3>');
    expect(unpackSheet(await pack(said))?.sheet).toEqual(said);
    for (const feedback of ['', 7, 'x'.repeat(1001), 'a\u001b[2J']) {
      expect(unpackSheet(await pack({ ...said, feedback }))).toBeNull();
    }
  });

  it('has what the app first read, and what was corrected', async () => {
    expect(description()).not.toHaveProperty('history');
    const history = { first: ['e4', 'c5'], corrected: [1], checked: 2 };
    const known = { ...description(), history };
    expect(unpackSheet(await pack({ ...known, history: { ...history, note: 'Anna' } }))?.sheet).toEqual(known);
    const wrong = [null, 'e4', { ...history, first: ['<b>'] }, { ...history, corrected: [-1] }, { ...history, checked: 'all' }];
    for (const change of wrong) expect(unpackSheet(await pack({ ...known, history: change }))).toBeNull();
  });

  it('keeps nothing that does not belong, and refuses what does not fit', async () => {
    const unpacked = unpackSheet(await pack({ ...description(), name: 'Anna' }));
    expect(unpacked?.sheet).toEqual(description());
    const wrong = [{ id: '../x' }, { moves: ['<script>'] }, { cells: { '1w': 9 } }, { corners: [] }, { box: { x: 0, y: 0, width: 0.001, height: 1 } }, { writer: 'Anna' }];
    for (const change of wrong) expect(unpackSheet(await pack({ ...description(), ...change }))).toBeNull();
    expect(unpackSheet(new Uint8Array(jpeg))).toBeNull();
  });

  it('may have any form, but only one that makes sense', async () => {
    const [block] = form.blocks.map(movesOnly);
    if (!block) throw new Error('no block');
    const own = { ...description(), form: [block, { ...block, rows: 22 }], corners: [UNIT_SQUARE, UNIT_SQUARE] };
    expect(unpackSheet(await pack(own))?.sheet).toEqual(own);
    const wrong = [
      { form: 'four-by-9' },
      { form: [] },
      { form: [block] },
      { form: [block, { ...block, rows: 1e6 }] },
      { form: [block, { ...block, black: 9 }] },
      { form: [block, { ...block, columns: [{ at: 1, ruled: true }, { at: 0, ruled: true }, { at: 0.5, ruled: true }] }] },
      { form: null },
    ];
    for (const change of wrong) expect(unpackSheet(await pack({ ...own, ...change }))).toBeNull();
  });

  it('may be without moves or form only if it went wrong', async () => {
    const empty = { ...description(), result: 'wrong', form: null, corners: [], moves: [], cells: {}, unlike: [] };
    expect(unpackSheet(await pack(empty))?.sheet).toEqual(empty);
    expect(unpackSheet(await pack({ ...empty, result: 'right' }))).toBeNull();
    // From an app that was opened before there was a choice.
    expect(unpackSheet(await pack({ ...description(), result: undefined }))?.sheet.result).toBe('right');
  });

  it('shows the grid, and little above it, where the names are', () => {
    const block = (left: number) => {
      const corners: Quad = [
        { x: left, y: 0.3 },
        { x: left + 0.2, y: 0.3 },
        { x: left + 0.2, y: 0.9 },
        { x: left, y: 0.9 },
      ];
      const nodes = Array.from({ length: 21 }, (_, row) => [
        { x: left, y: 0.3 + row * 0.03 },
        { x: left + 0.2, y: 0.3 + row * 0.03 },
      ]);
      return { corners, nodes };
    };
    const { box } = sharedArea(form, [block(0.1), block(0.35), block(0.6)]);
    expect(box.y).toBeCloseTo(0.294);
    expect(box.x).toBeCloseTo(0.08);
    expect(box.width).toBeCloseTo(0.74);
    expect(box.y + box.height).toBeCloseTo(0.909);
  });
});
