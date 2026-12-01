-- Gutenberg imports stored the rights notice ("Public domain in the USA.") as the book description.
-- Clear only rows whose description is exactly that notice, so the reader sees no synopsis instead of a rights line.
UPDATE catalog.book
SET description = NULL
WHERE description IS NOT NULL
  AND btrim(description) ~* '^public domain in the (usa|united states)\.?$';
