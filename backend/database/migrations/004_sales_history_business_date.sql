BEGIN;

-- Add the business date associated with each sales-history record.
-- Keep it nullable until historical dates can be verified.
ALTER TABLE public.sales_history
ADD COLUMN business_date DATE;

-- Index business-date lookups within each workspace.
CREATE INDEX IF NOT EXISTS sales_history_business_date_idx
ON public.sales_history (workspace_id, business_date);

COMMIT;
