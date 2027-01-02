/** What the service stores and the website shows. Dates are `YYYY-MM-DD`, so they sort as text. */
export type Flag = 0 | 1;
export type Result = '1-0' | '0-1' | '0.5-0.5' | 'UNPLAYED';
export type Kind = 'LEAGUE' | 'TOURNAMENT';
export type TimeControl = 'CLASSICAL' | 'RAPID' | 'BLITZ' | 'BULLET';
export type RatingKind = 'STANDARD' | 'RAPID' | 'BLITZ';

/** Only what anyone may see. Email, phone and notes are in `PrivatePlayer`. */
export interface Player {
  id: number;
  firstName: string;
  lastName: string;
  ecfCode: string | null;
  isActive: Flag;
  memberClass: string;
  memberExpires: string | null;
  recordStatus: string;
}

export interface PrivatePlayer extends Player {
  email: string;
  phone: string;
  joinedOn: string | null;
  notes: string;
  ecfFetchedAt: string | null;
  ecfProblem: string;
}

export interface Competition {
  id: number;
  name: string;
  kind: Kind;
  timeControl: TimeControl;
  season: string;
  startDate: string | null;
  endDate: string | null;
  location: string;
  externalUrl: string;
  description: string;
  previousSeason: number | null;
  isActive: Flag;
}

export interface Match {
  id: number;
  competition: number;
  white: number;
  black: number;
  result: Result;
  /** Official: only an update from the ECF may change the result. */
  fromEcf: Flag;
  playedOn: string | null;
  round: number | null;
  board: number | null;
  externalUrl: string;
  notes: string;
}

/** What one round gave a player without a game: byes, club matches and decisions by the club. */
export const SPECIAL_POINTS = { CW: 1, C: 0.5, R: 0.5, B: 0.5, W: 1, D: 0.5, L: 0 } as const;
export type SpecialKind = keyof typeof SPECIAL_POINTS;

export interface Special {
  competition: number;
  player: number;
  round: number;
  kind: SpecialKind;
}

export interface Entrant {
  competition: number;
  player: number;
}

export interface League {
  players: Player[];
  competitions: Competition[];
  matches: Match[];
  specials: Special[];
  entrants: Entrant[];
  teamMatches: TeamMatch[];
  nights: ClubNight[];
}

/** One of the club's teams against another club. */
export interface TeamMatch {
  id: number;
  competition: string;
  home: string;
  away: string;
  playedOn: string;
  /** Such as `19:30`. */
  startsAt: string | null;
  venue: string;
  fromEcf: Flag;
}

/** An evening with a poll that fills in the games. The other answers are only for who has the link. */
export interface ClubNight {
  poll: number;
  day: string;
  competitions: number[];
  /** Players who said yes. */
  coming: number[];
}

/** One month's rating: the first day of the month, the rating, and the ECF's category letter. */
export type MonthlyRating = [month: string, rating: number, category: string];
/** By player id. The months are in order. */
export type Ratings = Record<number, Partial<Record<RatingKind, MonthlyRating[]>>>;

export interface NewsItem {
  id: number;
  title: string;
  slug: string;
  publishedOn: string;
  summary: string;
  /** The last day on which it stands out on the front page. */
  importantUntil: string | null;
  /** Whether there is more to read than the summary. */
  hasText: Flag;
}

export interface NewsPost extends Omit<NewsItem, 'hasText'> {
  /** Markdown. */
  body: string;
  isPublished: Flag;
}

/** A poll as voters see it. */
export interface PollView {
  title: string;
  day: string | null;
  isOpen: Flag;
  options: string[];
  /** `choice` counts from 0 in `options`. */
  votes: { id: number; name: string; choice: number }[];
  /** The votes that came from this phone, its owner's first. */
  mine: number[];
}
