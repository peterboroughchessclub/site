// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FORMS, UNIT_SQUARE } from '../../src/core/scoresheet/layout';
import { unpackSheet } from '../../src/core/scoresheet/shared-sheet';
import { GameReview } from '../../src/features/scan/GameReview';
import type { Sheet } from '../../src/features/scan/useSheets';
import { VerifiedSheet } from '../../src/features/verified/VerifiedSheet';
import { pictureOfMoves, picturesOfCells } from '../../src/services/pictures';
import type { FoundGame } from '../../src/services/reconstruction/messages';
import type { MoveCell } from '../../src/services/scoresheet/pipeline';
import { deleteSheet, sendSheet } from '../../src/services/shared-sheets';

vi.mock('../../src/services/pictures');
vi.mock('../../src/services/shared-sheets', async (original) => ({
  ...(await original()),
  canSend: true,
  sendSheet: vi.fn(),
  deleteSheet: vi.fn(),
}));

const image = { width: 1, height: 1, data: new Uint8Array(1) };
const cells: MoveCell[] = [1, 2].flatMap((number) =>
  (['white', 'black'] as const).map((side) => ({ number, side, image, written: true })),
);

/** The last move is uncertain. */
const FOUND: FoundGame = {
  moves: ['e4', 'e5', 'Nf3'].map((san, index) => ({
    san,
    cells: [index],
    probability: index < 2 ? 0.99 : 0.6,
    alternatives: [],
    matchesInk: true,
  })),
  unused: [],
  score: 0,
  conflict: 0,
  notations: ['algebraic'],
};

const nodes = [UNIT_SQUARE.slice(0, 2), [UNIT_SQUARE[3], UNIT_SQUARE[2]]];
const block = { corners: UNIT_SQUARE, nodes, found: 1 };
const sheet: Sheet = {
  id: 1,
  photo: new Blob(['photo']),
  grid: null,
  steps: { evened: image, ink: image, lines: image },
  reading: { form: FORMS[0], detected: true, blocks: [block, block, block], cells, names: null },
};

const files: Blob[] = [];

beforeEach(() => {
  localStorage.clear();
  files.length = 0;
  vi.mocked(sendSheet).mockReset().mockResolvedValue(undefined);
  vi.mocked(deleteSheet).mockReset().mockResolvedValue(undefined);
  vi.mocked(picturesOfCells).mockReset().mockResolvedValue([new Blob(['picture'])]);
  vi.mocked(pictureOfMoves).mockResolvedValue(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0])]));
  // jsdom has none of these, and cannot follow the link of a download.
  URL.createObjectURL = (file) => {
    files.push(file as Blob);
    return 'blob:file';
  };
  URL.revokeObjectURL = () => undefined;
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockReturnValue(undefined);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

/** jsdom's Blob cannot do this by itself. */
const bytesOf = (blob = new Blob()) =>
  new Promise<ArrayBuffer>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.readAsArrayBuffer(blob);
  });

describe('asking another AI', () => {
  function show() {
    const onCorrect = vi.fn();
    const onConfirm = vi.fn();
    const nothing = () => undefined;
    function Review() {
      const [known, setKnown] = useState(0);
      return (
        <GameReview
          sheets={[cells]}
          found={FOUND}
          known={known}
          ended={false}
          busy={false}
          ignored={[]}
          mismatch={false}
          startChecking={false}
          onConfirm={(ply) => {
            onConfirm(ply);
            setKnown(ply + 1);
          }}
          onCorrect={onCorrect}
          onCastle={nothing}
          onEnd={nothing}
          onRestoreEnd={nothing}
          onNotation={nothing}
        />
      );
    }
    render(
      <MemoryRouter>
        <Review />
      </MemoryRouter>,
    );
    return { user: userEvent.setup(), onCorrect, onConfirm };
  }

  it('hands over only the moves in doubt', async () => {
    const { user } = show();
    await user.click(screen.getByRole('button', { name: 'Check with my AI' }));
    expect(screen.getByText(/1\. e4 e5 2\. Nf3\?/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save the picture' }));
    expect(await screen.findByText('Picture saved.')).toBeInTheDocument();
    expect(vi.mocked(picturesOfCells).mock.lastCall?.[0].map(({ label }) => label)).toEqual(['2w']);
  });

  it('takes the answer as a suggestion, and only if the move is possible', async () => {
    const { user, onCorrect, onConfirm } = show();
    await user.click(screen.getByRole('button', { name: 'Check with my AI' }));
    const answer = screen.getByLabelText('Paste the answer here');
    await user.type(answer, '2w: Ke3');
    expect(screen.getByText(/Reads Ke3, which is not possible/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Use/ })).not.toBeInTheDocument();

    await user.clear(answer);
    await user.type(answer, '2w: Nh3');
    await user.click(screen.getByRole('button', { name: 'Use Nh3' }));
    expect(onCorrect).toHaveBeenCalledWith(2, 'Nh3');

    await user.clear(answer);
    await user.type(answer, '2w: Nf3');
    expect(screen.queryByText('Every move looks right.')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Nf3 is right' }));
    expect(onConfirm).toHaveBeenCalledWith(2);
    expect(screen.getByText('Every move looks right.')).toBeInTheDocument();
  });
});

describe('a verified sheet', () => {
  function show() {
    function Section() {
      const [open, setOpen] = useState(false);
      return (
        <VerifiedSheet
          gameId="one"
          index={0}
          several={false}
          sheet={sheet}
          found={FOUND}
          doubts={1}
          open={open}
          onOpen={setOpen}
          arrivingRef={{ current: false }}
        />
      );
    }
    render(<Section />);
    return userEvent.setup();
  }

  async function fill(user: ReturnType<typeof userEvent.setup>, result = /I compared every move/) {
    await user.click(screen.getByRole('button', { name: 'Send this sheet' }));
    await user.click(screen.getByRole('radio', { name: result }));
    expect(await screen.findByAltText(/part of your sheet|part that will be sent/)).toBeInTheDocument();
    await user.click(screen.getByLabelText(/shows no names/));
    expect(screen.getByRole('button', { name: 'Save the file' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send it' })).toBeDisabled();
    // This page belongs to the website, not to the app: docs/score-sheet-privacy.md.
    expect(screen.getByRole('link', { name: 'What happens to your sheet' })).toHaveAttribute('href', '/score-sheet-privacy/');
    expect(screen.getByRole('checkbox', { name: /permission/ })).toBeDisabled();
    await user.click(screen.getByRole('radio', { name: 'I did' }));
    await user.click(screen.getByRole('checkbox', { name: /^I give permission .* publish them for anyone to see. I am 18 or older/ }));
    expect(screen.getByRole('button', { name: 'Send it' })).toBeEnabled();
    // For someone else's handwriting it has to be asked again.
    await user.click(screen.getByRole('radio', { name: 'Someone else' }));
    expect(screen.getByRole('button', { name: 'Send it' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save the file' })).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /^The person who wrote this sheet gives permission/ }));
  }

  it('becomes a file, once everything is confirmed', async () => {
    const user = show();
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Save the file' }));
    expect(await screen.findByText(/Nothing was sent/)).toBeInTheDocument();
    expect(sendSheet).not.toHaveBeenCalled();

    const bytes = await bytesOf(files.at(-1));
    const text = new TextDecoder().decode(new Uint8Array(bytes).subarray(0, new Uint8Array(bytes).indexOf(10)));
    expect(JSON.parse(text)).toMatchObject({
      result: 'right',
      moves: ['e4', 'e5', 'Nf3'],
      cells: { '1w': 0, '1b': 1, '2w': 2 },
      writer: null,
    });
    expect(unpackSheet(new Uint8Array(bytes))).not.toBeNull();
  });

  it('can also be one that went wrong, with only the part that was chosen', async () => {
    const user = show();
    await fill(user, /I gave up/);
    // The names are asked about again, because this is another picture.
    await user.click(screen.getByRole('radio', { name: /I compared every move/ }));
    expect(screen.getByLabelText(/shows no names/)).not.toBeChecked();
    await user.click(screen.getByRole('radio', { name: /I gave up/ }));
    await user.click(screen.getByLabelText(/shows no names/));

    screen.getByRole('button', { name: /^Top left corner/ }).focus();
    await user.keyboard('{Shift>}{ArrowDown}{/Shift}');
    await user.click(screen.getByRole('button', { name: 'Send it' }));
    expect(await screen.findByText(/You shared this sheet/)).toBeInTheDocument();
    const unpacked = unpackSheet(new Uint8Array(await bytesOf(vi.mocked(sendSheet).mock.lastCall?.[1])));
    expect(unpacked?.sheet).toMatchObject({ result: 'wrong', form: 'three-by-20', moves: ['e4', 'e5', 'Nf3'] });
    expect(vi.mocked(pictureOfMoves).mock.lastCall?.[1].outline[0]?.y).toBeCloseTo(0.01);
  });

  it('can be sent, and deleted again', async () => {
    const user = show();
    await fill(user);
    vi.mocked(sendSheet).mockRejectedValueOnce(new Error('No answer.'));
    await user.click(screen.getByRole('button', { name: 'Send it' }));
    expect(await screen.findByText('No answer.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Send it' }));
    expect(await screen.findByText(/You shared this sheet/)).toBeInTheDocument();
    // The second try is for the same sheet, not another one.
    const ids = vi.mocked(sendSheet).mock.calls.map(([{ id }]) => id);
    expect(new Set(ids).size).toBe(1);

    await user.click(screen.getByRole('button', { name: 'Delete the shared copy' }));
    expect(await screen.findByRole('button', { name: 'Send this sheet' })).toBeInTheDocument();
    expect(vi.mocked(deleteSheet).mock.lastCall?.[0].id).toBe(ids[0]);
  });
});
