-- Migration: 002_add_categories_sort_order
-- Description: Add sort_order column to categories table for custom ordering
-- Author: System
-- Date: 2025-01-15

-- Add sort_order column to categories table if it doesn't exist
ALTER TABLE categories ADD COLUMN sort_order INTEGER DEFAULT 0;

-- Create index for the new column
CREATE INDEX IF NOT EXISTS idx_categories_sort_order ON categories(sort_order);
