-- Migration 103: a home's purchase month, and the month and term a loan made beside it starts from (#2695)
-- Additive only: NULL is not entered. Months are YYYY-MM; a term is whole years, 1 to 50.

ALTER TABLE owned_assets ADD COLUMN purchase_month TEXT CHECK (purchase_month IS NULL OR purchase_month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]');

ALTER TABLE loans ADD COLUMN originated_month TEXT CHECK (originated_month IS NULL OR originated_month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]');
ALTER TABLE loans ADD COLUMN term_years INTEGER CHECK (term_years IS NULL OR (term_years >= 1 AND term_years <= 50));
