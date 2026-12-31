-- Migration 101: a note for each month in its month in review (#2632)
-- Keyed by household month, apart from the review's figures, so the note stays when the review is rewritten.

CREATE TABLE IF NOT EXISTS month_notes (
  month TEXT PRIMARY KEY CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  note TEXT NOT NULL,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
