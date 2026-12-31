-- Migration: 015_add_effective_category_mappings_cache
-- Description: Create cached table for effective category rule mappings to avoid recursive CTE on every query
-- Author: System
-- Date: 2025-12-23

-- Create sequence

-- Create cached table for effective category mappings
-- This is a materialized view cache: pre-computed mappings refreshed on demand
CREATE TABLE IF NOT EXISTS effective_category_mappings (
  id INTEGER PRIMARY KEY,
  original_category_id INTEGER NOT NULL,
  mapped_rule_category_id INTEGER,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(original_category_id)
);

-- Create index for fast lookups
CREATE INDEX IF NOT EXISTS idx_effective_category_mappings_original 
  ON effective_category_mappings(original_category_id);

CREATE INDEX IF NOT EXISTS idx_effective_category_mappings_rule 
  ON effective_category_mappings(mapped_rule_category_id);

-- Initial population of the cache
-- This uses the same recursive CTE logic but only runs once during migration
-- Use GROUP BY to ensure only one mapping per category (the first one found)
INSERT INTO effective_category_mappings (original_category_id, mapped_rule_category_id)
WITH RECURSIVE effective_mappings AS (
  SELECT
    c.id as original_category_id,
    c.id as category_id,
    c.parent_id,
    crm.rule_category_id as mapped_rule_id,
    0 as depth
  FROM categories c
  LEFT JOIN category_rule_mappings crm ON c.id = crm.category_id

  UNION ALL

  SELECT
    em.original_category_id,
    p.id as category_id,
    p.parent_id,
    COALESCE(em.mapped_rule_id, crm.rule_category_id) as mapped_rule_id,
    em.depth + 1
  FROM effective_mappings em
  INNER JOIN categories p ON em.parent_id = p.id
  LEFT JOIN category_rule_mappings crm ON p.id = crm.category_id
  WHERE em.mapped_rule_id IS NULL
)
SELECT 
  original_category_id,
  MIN(mapped_rule_id) as mapped_rule_category_id
FROM effective_mappings 
WHERE mapped_rule_id IS NOT NULL
GROUP BY original_category_id;
