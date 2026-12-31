-- Registry migration 002: member credentials and sessions.
--
-- Both tables are login/session state (#107), layered on top of the
-- household/member identity model from migration 001. Kept in this lineage
-- for the same reason 001 is: one indexed lookup against one file, not a scan
-- across every household's own database.

-- Password credentials live in their own table rather than a column on
-- household_members. A member row is identity ("who is in this household");
-- a credentials row is "how do they prove it's them" — a separate concern
-- that a future auth method (e.g. SSO) would replace without touching
-- identity, and that lets a member exist with no credentials yet (invited,
-- not yet activated — the state #108's invite flow needs).
CREATE TABLE IF NOT EXISTS member_credentials (
  member_id INTEGER PRIMARY KEY REFERENCES household_members(id) ON DELETE CASCADE,
  -- Self-describing scrypt hash string: "scrypt$N$r$p$<salt-hex>$<hash-hex>".
  -- Embedding the cost parameters lets them be tightened later without a
  -- migration — verification reads them back out of the stored string instead
  -- of assuming today's constants.
  password_hash TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Server-side session state. The session cookie carries only an opaque,
-- signed session id; every other fact (which member, which household, when
-- it expires) is looked up here. That is what makes logout and expiry
-- immediate — deleting or expiring a row revokes the session outright, unlike
-- a self-contained token that stays valid until it expires no matter what the
-- server does.
CREATE TABLE IF NOT EXISTS sessions (
  -- Opaque random id (see AuthService.SESSION_ID_BYTES); this is the value
  -- signed into the cookie, so it must not be guessable.
  id TEXT PRIMARY KEY,
  member_id INTEGER NOT NULL REFERENCES household_members(id) ON DELETE CASCADE,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMP NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
