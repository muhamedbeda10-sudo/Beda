-- A defect can be scrapped (هالك): the pieces are thrown away, neither
-- repaired nor rejected back. A value of its own, so a Hold decided into
-- "20 repaired, 80 scrapped" says so. Added alone: a new enum value cannot be
-- used in the transaction that adds it (0095 uses it).
ALTER TYPE disposition ADD VALUE IF NOT EXISTS 'Scrap';
