import { INCOME_CATEGORIES_CTE } from "../utils/CategoryClassificationUtils";

// A category's bucket: its own mapping, else the nearest mapped ancestor's. The one resolution the ratio,
// the rule offer (#771) and the Categories list (#875) share; use inside WITH RECURSIVE, then join
// effective_mappings on original_category_id. mapped_from_id is the category the mapping sits on.
export const EFFECTIVE_BUCKET_CTES = `
category_with_rule AS (
    -- Base case: start with all categories and their direct mappings
    SELECT
      c.id,
      c.name,
      c.parent_id,
      crm.rule_category_id as mapped_rule_id,
      CASE WHEN crm.rule_category_id IS NOT NULL THEN c.id END as mapped_from_id,
      c.id as original_category_id
    FROM categories c
    LEFT JOIN category_rule_mappings crm ON c.id = crm.category_id

    UNION ALL

    -- Recursive case: if no mapping found, try parent category
    SELECT
      cwr.id,
      cwr.name,
      p.parent_id,
      COALESCE(cwr.mapped_rule_id, crm_parent.rule_category_id) as mapped_rule_id,
      CASE WHEN crm_parent.rule_category_id IS NOT NULL THEN p.id END as mapped_from_id,
      cwr.original_category_id
    FROM category_with_rule cwr
    INNER JOIN categories p ON cwr.parent_id = p.id
    LEFT JOIN category_rule_mappings crm_parent ON p.id = crm_parent.category_id
    WHERE cwr.mapped_rule_id IS NULL
  ),
  effective_mappings_ranked AS (
    SELECT
      original_category_id,
      mapped_rule_id,
      mapped_from_id,
      ROW_NUMBER() OVER (
        PARTITION BY original_category_id
        ORDER BY CASE WHEN parent_id IS NULL THEN 0 ELSE 1 END, parent_id
      ) as rn
    FROM category_with_rule
    WHERE mapped_rule_id IS NOT NULL
  ),
  effective_mappings AS (
    SELECT original_category_id, mapped_rule_id, mapped_from_id
    FROM effective_mappings_ranked
    WHERE rn = 1
  )
`;

// One row per category: the bucket it counts toward, the ancestor it comes from when not its own, and
// whether the mapping that supplies it (own or the ancestor's) is assumed.
export const EFFECTIVE_BUCKET_ROWS_SQL = `
  WITH RECURSIVE ${INCOME_CATEGORIES_CTE}, ${EFFECTIVE_BUCKET_CTES}
  SELECT c.id,
         c.parent_id,
         rc.name AS bucket,
         source.name AS inherited_from,
         COALESCE(src.assumed, 0) AS assumed,
         c.id IN (SELECT id FROM income_categories) AS income
  FROM categories c
  LEFT JOIN effective_mappings em ON em.original_category_id = c.id
  LEFT JOIN rule_categories rc ON rc.id = em.mapped_rule_id
  LEFT JOIN category_rule_mappings src ON src.category_id = em.mapped_from_id
  LEFT JOIN categories source ON source.id = em.mapped_from_id AND source.id != c.id
`;
