
BEGIN;

-- Remove the JSONB default before changing the column type.
ALTER TABLE public.sales_history
ALTER COLUMN totals DROP DEFAULT;

-- Convert existing numeric JSON values into NUMERIC.
ALTER TABLE public.sales_history
ALTER COLUMN totals TYPE NUMERIC(12, 2)
USING (totals #>> '{}')::NUMERIC(12, 2);

-- Preserve a sensible default for future history records.
ALTER TABLE public.sales_history
ALTER COLUMN totals SET DEFAULT 0;

COMMIT;
