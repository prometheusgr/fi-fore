-- Migration 107: a free-text note on a charge, first written by Ask about it on Check-in (#2689)
-- NULL on every existing row: none has a note yet.
ALTER TABLE transactions ADD COLUMN notes TEXT;
