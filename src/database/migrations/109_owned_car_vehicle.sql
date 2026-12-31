-- Migration 109: a car's year, make and model, kept locally for the KBB and Edmunds lookup links (#2694)
-- Additive only: NULL is not entered. Free text (the year is four digits as text); only a car keeps them.

ALTER TABLE owned_assets ADD COLUMN vehicle_year TEXT;
ALTER TABLE owned_assets ADD COLUMN vehicle_make TEXT;
ALTER TABLE owned_assets ADD COLUMN vehicle_model TEXT;
