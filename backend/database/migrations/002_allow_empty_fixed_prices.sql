
BEGIN;

-- Allow empty Fixed price fields to be stored as NULL.
-- Existing default remains zero for omitted prices.
ALTER TABLE public.fixed_config
ALTER COLUMN price DROP NOT NULL;

COMMIT;
