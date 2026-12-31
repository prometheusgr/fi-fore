-- Migration 058: the institution pages a provider reports per bank login (#741)
-- A login serves several accounts, so its sign-in URLs live apart from the
-- account links; sfin_url is SimpleFIN's own page, org_url the bank's.

CREATE TABLE provider_connections (
  provider TEXT NOT NULL,
  external_connection_id TEXT NOT NULL,
  name TEXT,
  org_url TEXT,
  sfin_url TEXT,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (provider, external_connection_id)
);
