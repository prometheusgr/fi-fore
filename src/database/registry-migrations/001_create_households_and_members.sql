-- Registry migration 001: households and their members.
--
-- This lineage is deliberately separate from src/database/migrations/, which
-- runs against every household's own transactions.sqlite. These two tables are
-- account-level metadata: one row per household across the whole deployment,
-- not per-household finance data. Putting them in the per-household file would
-- replicate the member list into every household and leave login with no
-- single place to ask "which household owns this email?".

CREATE TABLE IF NOT EXISTS households (
  -- Doubles as the on-disk directory name under data/households/, so it is
  -- constrained to DatabaseManager's household id charset. Opaque and random:
  -- a name-derived id would have to move a data directory on every rename.
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS household_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  -- Stored lowercase. The UNIQUE index below is what makes login's
  -- email -> household lookup unambiguous; see the v1 non-goal in
  -- docs/HOUSEHOLD_MEMBER_MODEL.md.
  email TEXT NOT NULL,
  display_name TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- No role/permissions column: v1's explicit non-goal is granular per-member
-- permissions. Every member of a household has full access to it.

CREATE UNIQUE INDEX IF NOT EXISTS idx_household_members_email
  ON household_members(email);

CREATE INDEX IF NOT EXISTS idx_household_members_household
  ON household_members(household_id);
