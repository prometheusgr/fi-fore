-- Migration 107: a home's street address, kept locally for the Zillow and Redfin lookup links (#2693)
-- Additive only: NULL is not entered. Free text; only a home keeps one.

ALTER TABLE owned_assets ADD COLUMN address TEXT;
