-- Migration 062: a review records which occurrence of the forecast it covers (#1004)
-- A recurring forecast delayed into a month sits beside that month's own occurrence
-- (#447, migration 059), so (forecast, month) can no longer tell their reviews apart.
-- Existing reviews covered the month's own occurrence. SQLite can't alter a UNIQUE,
-- so the table is rebuilt; no other table references it.

CREATE TABLE forecast_reviews_new (
  id INTEGER PRIMARY KEY,
  forecast_id INTEGER NOT NULL REFERENCES forecasts(id) ON DELETE CASCADE,
  month TEXT NOT NULL, -- YYYY-MM the review was made in
  occurrence_month TEXT NOT NULL, -- YYYY-MM the occurrence was due
  reviewed_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (forecast_id, month, occurrence_month)
);

INSERT INTO forecast_reviews_new (id, forecast_id, month, occurrence_month, reviewed_date)
SELECT id, forecast_id, month, month, reviewed_date
FROM forecast_reviews;

DROP TABLE forecast_reviews;
ALTER TABLE forecast_reviews_new RENAME TO forecast_reviews;

CREATE INDEX idx_forecast_reviews_month ON forecast_reviews(month);
