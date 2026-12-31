-- Migration 086: first-run seeding wrote bucket mappings without filling the cache, so Transactions showed "-" (#2312)
-- Same rebuild as CategoryMappingCache.refreshCache, frozen here.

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
