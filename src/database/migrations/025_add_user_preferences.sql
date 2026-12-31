-- Migration 025: Add user_preferences table
-- Stores user onboarding status and personalization preferences


CREATE TABLE IF NOT EXISTS user_preferences (
  id INTEGER PRIMARY KEY,
  preference_key VARCHAR(100) NOT NULL UNIQUE,
  preference_value TEXT NOT NULL,
  display_name VARCHAR(200),
  description TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Seed onboarding preferences
INSERT INTO user_preferences (preference_key, preference_value, display_name, description) VALUES
  ('onboarding_completed', 'false', 'Onboarding Completed', 'Whether user has completed the initial onboarding questionnaire'),
  ('primary_focus', 'days', 'Primary Financial Focus', 'User focus area: days, months, or years'),
  ('default_landing_page', '/days', 'Default Landing Page', 'URL to redirect to after login/startup'),
  ('questionnaire_answers', '{}', 'Questionnaire Responses', 'JSON object storing user answers to onboarding questions');

-- Mark onboarding complete for existing users with active budget rules
UPDATE user_preferences
SET preference_value = 'true'
WHERE preference_key = 'onboarding_completed'
  AND EXISTS (SELECT 1 FROM budget_rules WHERE is_active = true);

CREATE INDEX IF NOT EXISTS idx_user_preferences_key ON user_preferences(preference_key);
