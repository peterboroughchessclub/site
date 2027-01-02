-- The day a poll is about, and the competitions (a JSON list of ids) whose games it fills in as people answer.
ALTER TABLE polls ADD COLUMN day TEXT;
ALTER TABLE polls ADD COLUMN competitions TEXT NOT NULL DEFAULT '[]';

-- Matches of the club's teams against other clubs. Only when and where: results are on the ECF's website.
CREATE TABLE teamMatches (
  id INTEGER PRIMARY KEY,
  competition TEXT NOT NULL DEFAULT '',
  home TEXT NOT NULL,
  away TEXT NOT NULL,
  playedOn TEXT NOT NULL,
  -- Such as 19:30, at the place itself.
  startsAt TEXT,
  venue TEXT NOT NULL DEFAULT '',
  -- Replaced by every update from the ECF. Those that people add stay.
  fromEcf INTEGER NOT NULL DEFAULT 0
) STRICT;

-- One row: when the team matches were last asked for, and what went wrong then.
CREATE TABLE teamUpdates (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  ecfTriedAt TEXT,
  ecfProblem TEXT NOT NULL DEFAULT ''
) STRICT;
INSERT INTO teamUpdates (id) VALUES (1);
