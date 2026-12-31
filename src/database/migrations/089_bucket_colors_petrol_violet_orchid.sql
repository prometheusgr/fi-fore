-- Migration 089: Needs petrol, Wants deep violet, Savings orchid (#2380, palette A of #2375, docs/COLOR_SCHEME_SPEC.md)
-- Rewrites the colors 069 and 070 left seeded; a color the household picked, and any custom bucket, is kept.

UPDATE rule_categories
SET color_code = '#225c60'
WHERE LOWER(TRIM(name)) = 'needs' AND UPPER(color_code) = '#00796B';

UPDATE rule_categories
SET color_code = '#65398f'
WHERE LOWER(TRIM(name)) = 'wants' AND UPPER(color_code) = '#7E57C2';

UPDATE rule_categories
SET color_code = '#b55386'
WHERE LOWER(TRIM(name)) = 'savings' AND UPPER(color_code) = '#A8530F';
