-- Expand-and-contract: nullable columns so older APKs and rolled-back API stay compatible.

ALTER TABLE bills
  ADD COLUMN IF NOT EXISTS category TEXT
    CHECK (category IS NULL OR category IN ('makan', 'transport', 'akomodasi', 'belanja', 'lainnya')),
  ADD COLUMN IF NOT EXISTS note TEXT
    CHECK (note IS NULL OR char_length(note) <= 300);
