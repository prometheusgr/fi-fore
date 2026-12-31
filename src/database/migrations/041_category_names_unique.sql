-- Migration 041: Category names are unique across the whole tree (#391)
-- Transactions, forecasts and notes reference a category by name, so two
-- categories sharing a name merge their spend, plans and notes. Migration 035
-- dropped the UNIQUE(name) constraint, but the app always rejected duplicate
-- names; this restores the constraint as a unique index. Any duplicates that
-- slipped in keep one category's name and number the rest: "Other (2)", or
-- "Other (#104)" if that name is taken. A root keeps the name over a child so
-- an Income root created by sync stays the income root; then the oldest wins.
-- References by name stay with the category that keeps the name.

WITH ranked AS (
  SELECT id, name, ROW_NUMBER() OVER (
    PARTITION BY name ORDER BY parent_id IS NOT NULL, id
  ) AS rank
  FROM categories
),
renamed AS (
  SELECT id, name, name || ' (' || rank || ')' AS numbered
  FROM ranked
  WHERE rank > 1
)
UPDATE categories
SET name = CASE
  WHEN EXISTS (SELECT 1 FROM ranked WHERE ranked.name = renamed.numbered)
    THEN renamed.name || ' (#' || renamed.id || ')'
  ELSE renamed.numbered
END
FROM renamed
WHERE categories.id = renamed.id;

DROP INDEX IF EXISTS idx_categories_name;
CREATE UNIQUE INDEX idx_categories_name ON categories(name);
