-- Migration 069: darker Needs teal and Invest burnt orange so white bucket labels reach 4.5:1 (#1274, docs/COLOR_SCHEME_SPEC.md)
-- Rewrites the colors migration 067 seeded; a color the household picked is kept.

UPDATE rule_categories
SET color_code = '#00796b'
WHERE LOWER(TRIM(name)) = 'needs' AND UPPER(color_code) = '#00897B';

UPDATE rule_categories
SET color_code = '#a8530f'
WHERE LOWER(TRIM(name)) IN ('invest', 'savings') AND UPPER(color_code) = '#C2611A';
