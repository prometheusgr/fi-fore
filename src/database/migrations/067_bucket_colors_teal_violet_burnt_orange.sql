-- Migration 067: Needs teal, Wants violet, Invest burnt orange (#1252, docs/COLOR_SCHEME_SPEC.md)
-- Every color the app or an earlier migration seeded (009/066 green and blue, 064 orange, the old default rule's
-- red/yellow/green) becomes the palette's bucket color (NEEDS/WANTS/INVEST_BUCKET_COLOR). A color the household picked is kept.

UPDATE rule_categories
SET color_code = '#00897b'
WHERE LOWER(TRIM(name)) = 'needs' AND UPPER(color_code) IN ('#4CAF50', '#DC3545');

UPDATE rule_categories
SET color_code = '#7e57c2'
WHERE LOWER(TRIM(name)) = 'wants' AND UPPER(color_code) IN ('#2196F3', '#FFC107');

UPDATE rule_categories
SET color_code = '#c2611a'
WHERE LOWER(TRIM(name)) IN ('invest', 'savings') AND UPPER(color_code) IN ('#FF9800', '#28A745');
