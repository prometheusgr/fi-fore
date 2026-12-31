-- Migration 100: a home gains value and a car loses it (#2611): a rate per owned thing, % a year, and a default per kind
-- Additive only: NULL changes at its kind's default. -50 to 20, so a car can lose half a year and a home gain as an investment can.

ALTER TABLE owned_assets ADD COLUMN growth_rate REAL CHECK (growth_rate IS NULL OR (growth_rate >= -50 AND growth_rate <= 20));

INSERT INTO projection_settings (setting_key, setting_value, display_name, description, setting_type, min_value, max_value)
SELECT 'home_value_rate', 3.0, 'Home Value Rate', 'Expected yearly change in a home''s value, for a home with no rate of its own', 'percentage', -50, 20
WHERE NOT EXISTS (SELECT 1 FROM projection_settings WHERE setting_key = 'home_value_rate');

INSERT INTO projection_settings (setting_key, setting_value, display_name, description, setting_type, min_value, max_value)
SELECT 'car_value_rate', -15.0, 'Car Value Rate', 'Expected yearly change in a car''s value, for a car with no rate of its own', 'percentage', -50, 20
WHERE NOT EXISTS (SELECT 1 FROM projection_settings WHERE setting_key = 'car_value_rate');

INSERT INTO projection_settings (setting_key, setting_value, display_name, description, setting_type, min_value, max_value)
SELECT 'other_value_rate', 0.0, 'Other Value Rate', 'Expected yearly change in the value of anything else owned, with no rate of its own', 'percentage', -50, 20
WHERE NOT EXISTS (SELECT 1 FROM projection_settings WHERE setting_key = 'other_value_rate');
