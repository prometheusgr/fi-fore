-- Escrow: the part of a loan's planned payment that is not principal or interest (taxes, insurance) (#2750).
ALTER TABLE loans ADD COLUMN escrow_monthly REAL CHECK (escrow_monthly IS NULL OR escrow_monthly >= 0);
