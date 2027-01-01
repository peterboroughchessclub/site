import { showDay } from '../core/days';
import type { ratingChanges } from '../core/ratings';
import type { Cell, CrossTable } from '../core/standings';
import type { Competition } from '../core/types';
import { fullName } from './names';

/** The club's own spreadsheet has these colours, and members read them at a glance. */
const INK = '#171516';
const PAPER = '#ffffff';
const MUTED = '#6e6e6e';
const LINES = '#969696';
const HEADER = '#f2f2f2';
const [GREEN, GREY, PINK, AMBER, TURQUOISE, BLUE, RED] = ['#00b050', '#bfbfbf', '#ff2d78', '#ffc000', '#40d6c8', '#00b0f0', '#dc2626'];
const CODES: Record<string, [fill: string, ink: string]> = {
  W: [GREEN, PAPER], D: [GREY, INK], L: [PINK, PAPER], CW: [AMBER, INK], C: [AMBER, INK], R: [TURQUOISE, INK], B: [BLUE, PAPER],
};
const LEGEND: [code: string, meaning: string][][] = [
  [['W', 'win (1)'], ['D', 'draw (½)'], ['L', 'loss (0)']],
  [['CW', 'club win (1)'], ['C', 'club match (½)'], ['R', 'requested bye (½)'], ['B', 'bye (½)']],
];

/** Twice the size, so that it is sharp on a phone. */
const SCALE = 2;
const EDGE = 14;
const ROW = 30;
const FONT = '"Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const TITLE = `bold 22px ${FONT}`;
const BOLD = `bold 13px ${FONT}`;
const PLAIN = `12px ${FONT}`;
const SMALL = `10px ${FONT}`;

interface Box {
  text: string;
  font?: string;
  fill?: string | undefined;
  ink?: string;
  /** Smaller and grey, after the text. Such a box is not centred. */
  after?: string;
  isLeft?: boolean;
}

interface Table {
  title: string;
  subtitle: string;
  widths: number[];
  rows: Box[][];
  legend: typeof LEGEND;
  note: string;
}

export function drawStandings(competition: Competition, { rounds, rows }: CrossTable): HTMLCanvasElement {
  const names = widest(rows.map(({ player }) => fullName(player)), BOLD) + 60;
  const heads: [string, number, string?][] = [
    ['#', 38], ['PLAYER', Math.max(210, names)], ['PTS', 52], ['G', 36], ['W', 34, GREEN], ['D', 34, GREY], ['L', 34, PINK], ['BYES', 46, BLUE], ['PERF', 58],
    ...rounds.map((round): [string, number] => [String(round), 36]),
  ];
  return drawTable({
    title: competition.name.toUpperCase(),
    subtitle: competition.season && !competition.name.includes(competition.season) ? `Season ${competition.season}` : '',
    widths: heads.map(([, width]) => width),
    rows: [
      heads.map(([text, , fill = HEADER], i) => ({ text, font: BOLD, fill, ink: [GREEN, PINK, BLUE].includes(fill) ? PAPER : INK, isLeft: i === 1 })),
      ...rows.map((row): Box[] => [
        { text: String(row.rank), ...(row.rank <= 3 && { fill: GREEN, ink: PAPER, font: BOLD }) },
        { text: fullName(row.player), font: BOLD, isLeft: true, after: String(row.rating ?? '') },
        { text: row.points.toFixed(1), font: BOLD },
        { text: String(row.played) },
        { text: String(row.wins), fill: GREEN, ink: PAPER },
        { text: String(row.draws), fill: GREY },
        { text: String(row.losses), fill: PINK, ink: PAPER },
        { text: row.specialPoints.toFixed(1) },
        { text: String(row.performance ?? '') },
        ...row.cells.map(codeBox),
      ]),
    ],
    legend: LEGEND,
    note: 'PERF is the rating that would fit the results, shown after 4 games against rated opponents. BYES are the points without a league game. Two letters such as WL are two games in one round.',
  });
}

function codeBox(cells: Cell[]): Box {
  const codes = cells.map((cell) => (cell.type === 'special' ? cell.kind : { win: 'W', draw: 'D', loss: 'L' }[cell.outcome]));
  const text = codes.join('');
  // Two games in one evening get a colour only if they ended the same way.
  const [fill, ink = INK] = (new Set(codes).size === 1 && CODES[codes[0] ?? '']) || [];
  return { text, fill, ink, font: BOLD };
}

export function drawRatingChanges(changes: ReturnType<typeof ratingChanges>, from: string, to: string): HTMLCanvasElement {
  return drawTable({
    title: 'RATING CHANGES',
    subtitle: `Standard, ${showDay(from)} to ${showDay(to)}`,
    widths: [38, Math.max(200, widest(changes.map(({ player }) => fullName(player)), BOLD) + 24), 70, 84],
    rows: [
      ['#', 'PLAYER', 'RATING', 'CHANGE'].map((text, i) => ({ text, font: BOLD, fill: HEADER, isLeft: i === 1 })),
      ...changes.map(({ player, rating, change }, i): Box[] => [
        { text: String(i + 1), ink: MUTED },
        { text: fullName(player), font: BOLD, isLeft: true },
        { text: String(rating), font: BOLD },
        change === null ? { text: 'new', fill: HEADER, ink: MUTED }
          : change === 0 ? { text: '0', fill: HEADER, ink: MUTED }
            : { text: change > 0 ? `▲ +${String(change)}` : `▼ ${String(change)}`, fill: change > 0 ? GREEN : RED, ink: PAPER, font: BOLD },
      ]),
    ],
    legend: [],
    note: 'The ECF Standard ratings of active members. “New” means first rated in this period.',
  });
}

function drawTable({ title, subtitle, widths, rows, legend, note }: Table): HTMLCanvasElement {
  const width = Math.max(widths.reduce((a, b) => a + b), widest([title], TITLE), legend.length ? 400 : 0) + 2 * EDGE;
  const noteLines = wrap(note, width - 2 * EDGE);
  const top = EDGE + (subtitle ? 62 : 44);
  const canvas = document.createElement('canvas');
  canvas.width = width * SCALE;
  canvas.height = (top + rows.length * ROW + 14 + legend.length * ROW + noteLines.length * 15 + EDGE) * SCALE;
  const context = pen(canvas);
  context.scale(SCALE, SCALE);
  context.fillStyle = PAPER;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.textBaseline = 'middle';
  const write = (text: string, x: number, y: number, font: string, ink: string) => {
    context.font = font;
    context.fillStyle = ink;
    context.fillText(text, x, y);
    return context.measureText(text).width;
  };
  const drawBox = ({ text, font = PLAIN, fill, ink = INK, after, isLeft }: Box, x: number, y: number, w: number, h: number) => {
    if (fill) {
      context.fillStyle = fill;
      context.fillRect(x, y, w, h);
    }
    context.strokeStyle = LINES;
    context.lineWidth = 0.5;
    context.strokeRect(x, y, w, h);
    context.font = font;
    const start = isLeft ? x + 8 : x + (w - context.measureText(text).width) / 2;
    const end = start + write(text, start, y + h / 2, font, ink);
    if (after) write(after, end + 8, y + h / 2, SMALL, MUTED);
  };

  write(title, EDGE, EDGE + 18, TITLE, INK);
  write(subtitle, EDGE, EDGE + 44, PLAIN, MUTED);
  rows.forEach((row, i) => {
    let x = EDGE;
    row.forEach((box, column) => {
      const w = widths[column] ?? 0;
      drawBox(box, x, top + i * ROW, w, ROW);
      x += w;
    });
  });
  let y = top + rows.length * ROW + 14;
  for (const line of legend) {
    let x = EDGE;
    for (const [code, meaning] of line) {
      const [fill, ink = INK] = CODES[code] ?? [];
      drawBox({ text: code, fill, ink, font: SMALL }, x, y, 24, 20);
      x += 30 + write(meaning, x + 30, y + 10, SMALL, MUTED) + 16;
    }
    y += ROW;
  }
  noteLines.forEach((line, i) => write(line, EDGE, y + 6 + i * 15, SMALL, MUTED));
  return canvas;
}

function pen(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot draw pictures');
  return context;
}

function measure(font: string): (text: string) => number {
  const context = pen(document.createElement('canvas'));
  context.font = font;
  return (text) => context.measureText(text).width;
}

const widest = (texts: string[], font: string) => Math.ceil(Math.max(0, ...texts.map(measure(font))));

function wrap(text: string, width: number): string[] {
  const size = measure(SMALL);
  const lines: string[] = [];
  for (const word of text.split(' ')) {
    const longer = `${lines.at(-1) ?? ''} ${word}`.trim();
    if (lines.length > 0 && size(longer) <= width) lines[lines.length - 1] = longer;
    else lines.push(word);
  }
  return lines;
}
