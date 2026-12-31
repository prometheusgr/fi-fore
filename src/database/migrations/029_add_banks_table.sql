-- Migration 029: Add banks table
-- Stores bank institutions with their login URL for the embedded browser


CREATE TABLE IF NOT EXISTS banks (
  id INTEGER PRIMARY KEY,
  name VARCHAR(200) NOT NULL,
  url VARCHAR(500),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
