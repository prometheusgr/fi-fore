-- Migration 039: Forecast reviews are per month (#366)
-- A recurring forecast occurs every month, so one flag on the forecast row would
-- hide it from Needs Review in every month once reviewed in any one of them.
-- The old flag was never read, so only one-time forecasts carry over: their
-- single occurrence is their target month.

CREATE TABLE forecast_reviews (
  id INTEGER PRIMARY KEY,
  forecast_id INTEGER NOT NULL REFERENCES forecasts(id) ON DELETE CASCADE,
  month TEXT NOT NULL, -- YYYY-MM
  reviewed_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (forecast_id, month)
);

CREATE INDEX idx_forecast_reviews_month ON forecast_reviews(month);

INSERT INTO forecast_reviews (forecast_id, month, reviewed_date)
SELECT id, target_month, reviewed_date
FROM forecasts
WHERE reviewed = TRUE AND frequency = 'once' AND target_month IS NOT NULL;

DROP INDEX IF EXISTS idx_forecasts_reviewed;
ALTER TABLE forecasts DROP COLUMN reviewed;
ALTER TABLE forecasts DROP COLUMN reviewed_date;
