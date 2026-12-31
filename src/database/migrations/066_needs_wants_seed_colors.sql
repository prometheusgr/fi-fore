-- Migration 066: Needs and Wants get one seed color each (#1155)
-- The app's default rule seeded red/yellow where migration 009 seeded green/blue; both become the 009 colors
-- (NEEDS_BUCKET_COLOR, WANTS_BUCKET_COLOR). A color the household picked is kept.

UPDATE rule_categories
SET color_code = '#4CAF50'
WHERE LOWER(TRIM(name)) = 'needs' AND UPPER(color_code) = '#DC3545';

UPDATE rule_categories
SET color_code = '#2196F3'
WHERE LOWER(TRIM(name)) = 'wants' AND UPPER(color_code) = '#FFC107';
