-- Migration 102: a month in review's figures, kept once the month is checked in, so a rewritten review says what changed (#2633)
-- One row a month: the latest version, and the one before it while there is one. JSON: totals and each list's names and amounts.

CREATE TABLE IF NOT EXISTS month_review_snapshots (
  month TEXT PRIMARY KEY CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'),
  snapshot TEXT NOT NULL,
  taken_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  previous TEXT,
  previous_taken_at TEXT
);
