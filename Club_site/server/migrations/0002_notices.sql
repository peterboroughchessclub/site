-- The last day on which a news post stands out on the front page. Most posts never do.
ALTER TABLE news ADD COLUMN importantUntil TEXT;
