-- Migration 093: a plan item's title, what the household calls it; notes stay the text matched against bank descriptions (#2283)
-- NULL keeps every existing row as it was: lists fall back to the notes, then the category.
ALTER TABLE forecasts ADD COLUMN title TEXT;
