-- Migration 049: The provider's bank login each linked account belongs to (#739)
-- SimpleFIN reports a failing login by conn_id and may leave its accounts out
-- of the response, so the last conn_id seen is kept to route that error.

ALTER TABLE bank_live_connections ADD COLUMN external_connection_id TEXT;
