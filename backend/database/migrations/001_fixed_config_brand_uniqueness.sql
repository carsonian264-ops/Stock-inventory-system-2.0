BEGIN;

-- Remove the previous constraint that allowed only one blank brand.
ALTER TABLE public.fixed_config
DROP CONSTRAINT IF EXISTS fixed_config_workspace_id_brand_key;

-- Allow multiple blank placeholders while preventing duplicate
-- non-empty brand names within each workspace.
CREATE UNIQUE INDEX IF NOT EXISTS fixed_config_workspace_brand_nonblank_unique_idx
ON public.fixed_config (
    workspace_id,
    LOWER(BTRIM(brand))
)
WHERE BTRIM(brand) <> '';

COMMIT;