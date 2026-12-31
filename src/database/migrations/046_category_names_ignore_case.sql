-- Migration 046: merge categories whose names differ only in case or spaces into the oldest (#661)

-- Income detection needs the exact roots, so for those names a root, then the exact spelling, wins.
CREATE TEMP TABLE category_merge AS
WITH ranked AS (
  SELECT id, parent_id, LOWER(TRIM(name)) AS name_key, ROW_NUMBER() OVER (
    PARTITION BY LOWER(TRIM(name))
    ORDER BY
      LOWER(TRIM(name)) IN ('income', 'expense') AND parent_id IS NOT NULL,
      LOWER(TRIM(name)) IN ('income', 'expense') AND TRIM(name) NOT IN ('Income', 'Expense'),
      id
  ) AS rank
  FROM categories
)
SELECT dropped.id AS dropped_id, dropped.parent_id AS dropped_parent_id, kept.id AS kept_id
FROM ranked dropped
JOIN ranked kept ON kept.name_key = dropped.name_key AND kept.rank = 1
WHERE dropped.rank > 1;

-- Kept under its own dropped spelling, it takes that spelling's place; 1000 levels only bounds a loop.
CREATE TEMP TABLE kept_lift AS
WITH RECURSIVE ancestors(kept_id, ancestor_id, depth) AS (
  SELECT id, parent_id, 1
  FROM categories
  WHERE parent_id IS NOT NULL AND id IN (SELECT kept_id FROM category_merge)
  UNION ALL
  SELECT a.kept_id, p.parent_id, a.depth + 1
  FROM ancestors a
  JOIN categories p ON p.id = a.ancestor_id
  WHERE p.parent_id IS NOT NULL AND a.depth < 1000
),
own_spellings AS (
  SELECT a.kept_id, m.dropped_parent_id AS parent_id,
    ROW_NUMBER() OVER (PARTITION BY a.kept_id ORDER BY a.depth DESC) AS rank
  FROM ancestors a
  JOIN category_merge m ON m.kept_id = a.kept_id AND m.dropped_id = a.ancestor_id
)
SELECT kept_id, parent_id FROM own_spellings WHERE rank = 1;

UPDATE categories
SET parent_id = (SELECT l.parent_id FROM kept_lift l WHERE l.kept_id = categories.id)
WHERE id IN (SELECT kept_id FROM kept_lift);

UPDATE categories
SET parent_id = (SELECT m.kept_id FROM category_merge m WHERE m.dropped_id = categories.parent_id)
WHERE parent_id IN (SELECT dropped_id FROM category_merge)
  AND id NOT IN (SELECT dropped_id FROM category_merge);

-- Two merges can still loop, which would hang the cache rebuild; loop members become roots.
WITH RECURSIVE walk(start_id, node_id, depth) AS (
  SELECT id, parent_id, 1 FROM categories WHERE parent_id IS NOT NULL
  UNION ALL
  SELECT w.start_id, c.parent_id, w.depth + 1
  FROM walk w
  JOIN categories c ON c.id = w.node_id
  WHERE c.parent_id IS NOT NULL AND w.node_id != w.start_id AND w.depth < 1000
)
UPDATE categories
SET parent_id = NULL
WHERE id IN (SELECT start_id FROM walk WHERE node_id = start_id);

-- Mappings left by a deleted budget rule mean nothing, and would collide once moved.
DELETE FROM category_rule_mappings
WHERE category_id IN (SELECT dropped_id FROM category_merge)
  AND rule_category_id NOT IN (SELECT id FROM rule_categories);

-- One bucket per rule: the kept category's own, else the first dropped spelling's.
DELETE FROM category_rule_mappings
WHERE id IN (
  SELECT crm.id
  FROM category_rule_mappings crm
  JOIN category_merge m ON m.dropped_id = crm.category_id
  JOIN rule_categories rc ON rc.id = crm.rule_category_id
  WHERE EXISTS (
      SELECT 1 FROM category_rule_mappings kept_crm
      JOIN rule_categories kept_rc ON kept_rc.id = kept_crm.rule_category_id
      WHERE kept_crm.category_id = m.kept_id AND kept_rc.budget_rule_id = rc.budget_rule_id
    )
    OR EXISTS (
      SELECT 1 FROM category_rule_mappings other
      JOIN category_merge om ON om.dropped_id = other.category_id AND om.kept_id = m.kept_id
      JOIN rule_categories orc ON orc.id = other.rule_category_id
      WHERE orc.budget_rule_id = rc.budget_rule_id
        AND (other.category_id < crm.category_id
          OR (other.category_id = crm.category_id AND other.id < crm.id))
    )
);

UPDATE category_rule_mappings
SET category_id = (SELECT m.kept_id FROM category_merge m WHERE m.dropped_id = category_rule_mappings.category_id)
WHERE category_id IN (SELECT dropped_id FROM category_merge);

DELETE FROM categories WHERE id IN (SELECT dropped_id FROM category_merge);

DROP INDEX IF EXISTS idx_categories_name;
UPDATE categories SET name = TRIM(name) WHERE name != TRIM(name);
UPDATE categories
SET name = CASE LOWER(name) WHEN 'income' THEN 'Income' ELSE 'Expense' END, parent_id = NULL
WHERE LOWER(name) IN ('income', 'expense')
  AND (name NOT IN ('Income', 'Expense') OR parent_id IS NOT NULL);
CREATE UNIQUE INDEX idx_categories_name_key ON categories(LOWER(TRIM(name)));
CREATE INDEX idx_categories_name ON categories(name);

UPDATE transactions
SET category = c.name
FROM categories c
WHERE LOWER(TRIM(transactions.category)) = LOWER(TRIM(c.name))
  AND transactions.category != c.name;

UPDATE forecasts
SET category = c.name
FROM categories c
WHERE LOWER(TRIM(forecasts.category)) = LOWER(TRIM(c.name))
  AND forecasts.category != c.name;

CREATE TEMP TABLE note_merge AS
SELECT n.id, n.month, c.id AS category_id, c.name AS category_name, n.notes,
  ROW_NUMBER() OVER (
    PARTITION BY n.month, c.id ORDER BY n.category = c.name DESC, n.id
  ) AS rank
FROM category_reconciliation_notes n
JOIN categories c ON LOWER(TRIM(n.category)) = LOWER(TRIM(c.name));

CREATE TEMP TABLE note_text AS
SELECT month, category_id, group_concat(notes, char(10) || char(10) ORDER BY rank) AS notes
FROM note_merge
WHERE TRIM(COALESCE(notes, '')) != ''
GROUP BY month, category_id;

DELETE FROM category_reconciliation_notes
WHERE id IN (SELECT id FROM note_merge WHERE rank > 1);

UPDATE category_reconciliation_notes
SET category = nm.category_name,
    notes = COALESCE(
      (SELECT nt.notes FROM note_text nt WHERE nt.month = nm.month AND nt.category_id = nm.category_id),
      category_reconciliation_notes.notes
    ),
    updated_at = CURRENT_TIMESTAMP
FROM note_merge nm
WHERE nm.id = category_reconciliation_notes.id
  AND nm.rank = 1
  AND (category_reconciliation_notes.category != nm.category_name
    OR EXISTS (SELECT 1 FROM note_merge more WHERE more.month = nm.month AND more.category_id = nm.category_id AND more.rank > 1));

-- Same rebuild as CategoryMappingCache.refreshCache, frozen here for the moved parents and buckets.
DELETE FROM effective_category_mappings;
INSERT INTO effective_category_mappings (original_category_id, mapped_rule_category_id)
WITH RECURSIVE effective_mappings AS (
  SELECT c.id AS original_category_id, c.id AS category_id, c.parent_id,
    crm.rule_category_id AS mapped_rule_id, 0 AS depth
  FROM categories c
  LEFT JOIN category_rule_mappings crm ON c.id = crm.category_id

  UNION ALL

  SELECT em.original_category_id, p.id AS category_id, p.parent_id,
    COALESCE(em.mapped_rule_id, crm.rule_category_id) AS mapped_rule_id, em.depth + 1
  FROM effective_mappings em
  INNER JOIN categories p ON em.parent_id = p.id
  LEFT JOIN category_rule_mappings crm ON p.id = crm.category_id
  WHERE em.mapped_rule_id IS NULL
)
SELECT original_category_id, MIN(mapped_rule_id) AS mapped_rule_category_id
FROM effective_mappings
WHERE mapped_rule_id IS NOT NULL
GROUP BY original_category_id;

DROP TABLE note_text;
DROP TABLE note_merge;
DROP TABLE kept_lift;
DROP TABLE category_merge;
