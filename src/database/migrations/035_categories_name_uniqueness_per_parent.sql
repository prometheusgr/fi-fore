-- Migration: 035_categories_name_uniqueness_per_parent
-- Description: Drop the global UNIQUE constraint on categories.name.
--              Category name uniqueness is now enforced at the application
--              layer per (name, parent_id) pair, allowing same-named
--              subcategories to exist under different parents.
--              e.g. "Expense > Groceries" and "Expense > food > Groceries"
--              can co-exist.

-- Step 1: create the replacement table
CREATE TABLE IF NOT EXISTS categories_new (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  parent_id INTEGER,
  sort_order INTEGER DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Step 2: copy all existing data
INSERT INTO categories_new
SELECT id, name, parent_id, sort_order, created_at, updated_at
FROM categories;

-- Step 3: drop the old table (removes the UNIQUE(name) constraint)
DROP TABLE categories;

-- Step 4: rename the new table into place
ALTER TABLE categories_new RENAME TO categories;

-- Step 5: recreate the indexes that were on the original table
CREATE INDEX IF NOT EXISTS idx_categories_parent_id ON categories(parent_id);
CREATE INDEX IF NOT EXISTS idx_categories_name ON categories(name);
CREATE INDEX IF NOT EXISTS idx_categories_sort_order ON categories(sort_order);
