-- Migration 042: A forecast's delays and cancellations are deleted with it (#448)
-- Same reuse-of-deleted-id problem as 040: a new forecast inherited an old
-- one's orphan delay or cancellation. Tables rebuilt to add the foreign key.

DELETE FROM forecast_delays
WHERE forecast_id NOT IN (SELECT id FROM forecasts);

DELETE FROM forecast_cancellations
WHERE forecast_id NOT IN (SELECT id FROM forecasts);

CREATE TABLE forecast_delays_new (
  id INTEGER PRIMARY KEY,
  forecast_id INTEGER NOT NULL REFERENCES forecasts(id) ON DELETE CASCADE,
  from_month TEXT NOT NULL,
  to_month TEXT NOT NULL,
  reason TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO forecast_delays_new
  (id, forecast_id, from_month, to_month, reason, created_at, updated_at)
SELECT id, forecast_id, from_month, to_month, reason, created_at, updated_at
FROM forecast_delays;

DROP TABLE forecast_delays;
ALTER TABLE forecast_delays_new RENAME TO forecast_delays;

CREATE INDEX idx_forecast_delays_forecast_id ON forecast_delays(forecast_id);
CREATE INDEX idx_forecast_delays_from_month ON forecast_delays(from_month);
CREATE INDEX idx_forecast_delays_to_month ON forecast_delays(to_month);
CREATE UNIQUE INDEX idx_forecast_delays_unique ON forecast_delays(forecast_id, from_month);

CREATE TABLE forecast_cancellations_new (
  id INTEGER PRIMARY KEY,
  forecast_id INTEGER NOT NULL REFERENCES forecasts(id) ON DELETE CASCADE,
  cancelled_month TEXT NOT NULL,
  is_permanent BOOLEAN DEFAULT FALSE,
  reason TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO forecast_cancellations_new
  (id, forecast_id, cancelled_month, is_permanent, reason, created_at, updated_at)
SELECT id, forecast_id, cancelled_month, is_permanent, reason, created_at, updated_at
FROM forecast_cancellations;

DROP TABLE forecast_cancellations;
ALTER TABLE forecast_cancellations_new RENAME TO forecast_cancellations;

CREATE INDEX idx_forecast_cancellations_forecast_id ON forecast_cancellations(forecast_id);
CREATE INDEX idx_forecast_cancellations_cancelled_month ON forecast_cancellations(cancelled_month);
CREATE UNIQUE INDEX idx_forecast_cancellations_unique ON forecast_cancellations(forecast_id, cancelled_month);
