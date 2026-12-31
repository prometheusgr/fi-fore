-- Migration 085: the sync works out where bank history starts, so no cutover date is saved (#2173)
-- No index, key or trigger names the column, so SQLite drops it in place.

ALTER TABLE bank_live_connections DROP COLUMN cutover_date;
