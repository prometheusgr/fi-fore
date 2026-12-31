-- Migration: 011_add_category_reconciliation_notes
-- Description: Add category_reconciliation_notes table for storing monthly notes per category
-- Author: System
-- Date: 2025-01-15

-- Create sequence

-- Create category_reconciliation_notes table
CREATE TABLE IF NOT EXISTS category_reconciliation_notes (
  id INTEGER PRIMARY KEY,
  month TEXT NOT NULL,
  category TEXT NOT NULL,
  notes TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(month, category)
);

-- Create indexes for better performance
CREATE INDEX IF NOT EXISTS idx_category_notes_month ON category_reconciliation_notes(month);
CREATE INDEX IF NOT EXISTS idx_category_notes_category ON category_reconciliation_notes(category);
CREATE INDEX IF NOT EXISTS idx_category_notes_month_category ON category_reconciliation_notes(month, category);
