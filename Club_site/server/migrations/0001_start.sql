-- Names are those of src/core/types.ts, so that rows need no translation.
CREATE TABLE players (
  id INTEGER PRIMARY KEY,
  firstName TEXT NOT NULL,
  lastName TEXT NOT NULL,
  ecfCode TEXT UNIQUE,
  isActive INTEGER NOT NULL DEFAULT 1,
  memberClass TEXT NOT NULL DEFAULT '',
  memberExpires TEXT,
  recordStatus TEXT NOT NULL DEFAULT '',
  -- Private from here on: only for people who have signed in.
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  joinedOn TEXT,
  notes TEXT NOT NULL DEFAULT '',
  -- When the ratings were last fetched, when that was last tried, and what went wrong.
  ecfFetchedAt TEXT,
  ecfTriedAt TEXT,
  ecfProblem TEXT NOT NULL DEFAULT ''
) STRICT;

CREATE TABLE competitions (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'LEAGUE',
  timeControl TEXT NOT NULL DEFAULT 'CLASSICAL',
  season TEXT NOT NULL DEFAULT '',
  startDate TEXT,
  endDate TEXT,
  location TEXT NOT NULL DEFAULT '',
  externalUrl TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  previousSeason INTEGER REFERENCES competitions (id) ON DELETE SET NULL,
  isActive INTEGER NOT NULL DEFAULT 1,
  ecfTriedAt TEXT,
  ecfProblem TEXT NOT NULL DEFAULT ''
) STRICT;

CREATE TABLE entrants (
  competition INTEGER NOT NULL REFERENCES competitions (id) ON DELETE CASCADE,
  player INTEGER NOT NULL REFERENCES players (id) ON DELETE CASCADE,
  PRIMARY KEY (competition, player)
) STRICT, WITHOUT ROWID;

CREATE TABLE matches (
  id INTEGER PRIMARY KEY,
  competition INTEGER NOT NULL REFERENCES competitions (id) ON DELETE CASCADE,
  -- A player who has played cannot be deleted.
  white INTEGER NOT NULL REFERENCES players (id),
  black INTEGER NOT NULL REFERENCES players (id),
  result TEXT NOT NULL DEFAULT 'UNPLAYED' CHECK (result IN ('1-0', '0-1', '0.5-0.5', 'UNPLAYED')),
  fromEcf INTEGER NOT NULL DEFAULT 0,
  playedOn TEXT,
  round INTEGER,
  board INTEGER,
  externalUrl TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  CHECK (white <> black)
) STRICT;
CREATE INDEX matchesByCompetition ON matches (competition);
CREATE INDEX matchesByWhite ON matches (white);
CREATE INDEX matchesByBlack ON matches (black);

CREATE TABLE specials (
  competition INTEGER NOT NULL REFERENCES competitions (id) ON DELETE CASCADE,
  player INTEGER NOT NULL REFERENCES players (id),
  round INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('CW', 'C', 'R', 'B', 'W', 'D', 'L')),
  PRIMARY KEY (competition, player, round)
) STRICT, WITHOUT ROWID;

CREATE TABLE ratings (
  player INTEGER NOT NULL REFERENCES players (id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  month TEXT NOT NULL,
  rating INTEGER NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (player, kind, month)
) STRICT, WITHOUT ROWID;

-- Answers that everybody gets, ready to send. One is used only if `version` is still that of `changes`.
CREATE TABLE changes (area TEXT PRIMARY KEY, version INTEGER NOT NULL) STRICT;
INSERT INTO changes VALUES ('league', 0), ('ratings', 0);
CREATE TABLE answers (area TEXT PRIMARY KEY, version INTEGER NOT NULL, body TEXT NOT NULL) STRICT;

CREATE TABLE pairingTemplates (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL,
  weights TEXT NOT NULL
) STRICT;
INSERT INTO pairingTemplates (name, type, weights) VALUES
  ('Division 1', 'weighted-round-robin',
   '{"never":[1002,1000,995],"once":[400,300,0,-900,-8000],"often":-10000}'),
  ('Division 2', 'weighted-swiss',
   '{"never":[1100,1000,800,500,300,0,-9000,-10000],"once":[400,300,100,0,-2000,-7000,-10000],"often":-11000}');

CREATE TABLE news (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  publishedOn TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  isPublished INTEGER NOT NULL DEFAULT 0
) STRICT;

-- A list of answers to start new polls from. A poll has its own copy, so changing the list changes no poll.
CREATE TABLE pollTemplates (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  options TEXT NOT NULL
) STRICT;
INSERT INTO pollTemplates (name, options) VALUES
  ('Availability', '["Attending","Not attending","Attending but late"]');

CREATE TABLE polls (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  -- In the link that voters get. Whoever has the link may vote.
  token TEXT NOT NULL UNIQUE,
  options TEXT NOT NULL,
  isOpen INTEGER NOT NULL DEFAULT 1,
  createdAt TEXT NOT NULL
) STRICT;

CREATE TABLE votes (
  id INTEGER PRIMARY KEY,
  poll INTEGER NOT NULL REFERENCES polls (id) ON DELETE CASCADE,
  name TEXT NOT NULL COLLATE NOCASE,
  -- Counted from 0 in the poll's options.
  choice INTEGER NOT NULL,
  -- A hash of the key that the voter's phone made up. Never sent to anyone.
  device TEXT NOT NULL,
  UNIQUE (poll, name)
) STRICT;

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  salt TEXT NOT NULL,
  keyHash TEXT NOT NULL,
  isAdmin INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE sessions (
  tokenHash TEXT PRIMARY KEY,
  user INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expiresAt TEXT NOT NULL
) STRICT, WITHOUT ROWID;
