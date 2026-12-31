-- Migration 096: Add income_growth_rate to projection_settings (#2057)
-- Income keeps pace with prices unless the household says otherwise: default equals the inflation default.

INSERT INTO projection_settings (setting_key, setting_value, display_name, description, setting_type, min_value, max_value)
SELECT 'income_growth_rate', 3.0, 'Income Growth Rate', 'Expected annual growth of income, applied to the recurring income in the plan', 'percentage', 0, 15
WHERE NOT EXISTS (SELECT 1 FROM projection_settings WHERE setting_key = 'income_growth_rate');
