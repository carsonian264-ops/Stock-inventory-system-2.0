
-- ==========================================
-- 1. USERS
-- Stores registered user accounts
-- ==========================================

CREATE TABLE IF NOT EXISTS users (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    username VARCHAR(50) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- ==========================================
-- 2. TEAMS
-- Stores teams created by users
-- ==========================================

CREATE TABLE IF NOT EXISTS teams (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    owner_id BIGINT NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- ==========================================
-- 3. TEAM MEMBERS
-- Controls who can access each team
-- ==========================================

CREATE TABLE IF NOT EXISTS team_members (
    team_id BIGINT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role VARCHAR(20) NOT NULL DEFAULT 'member'
        CHECK (role IN ('owner', 'member')),
    joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    PRIMARY KEY (team_id, user_id)
);
-- ==========================================
-- 4. INVENTORY WORKSPACES
-- Separates personal and team inventories
-- ==========================================

CREATE TABLE IF NOT EXISTS inventory_workspaces (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    workspace_type VARCHAR(20) NOT NULL
        CHECK (workspace_type IN ('personal', 'team')),

    user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
    team_id BIGINT REFERENCES teams(id) ON DELETE CASCADE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CHECK (
        (workspace_type = 'personal'
            AND user_id IS NOT NULL AND team_id IS NULL)
        OR
        (workspace_type = 'team'
            AND team_id IS NOT NULL AND user_id IS NULL)
    )
);

-- A user can have only one personal workspace.
CREATE UNIQUE INDEX IF NOT EXISTS unique_personal_workspace
ON inventory_workspaces(user_id)
WHERE workspace_type = 'personal';

-- A team can have only one team workspace.
CREATE UNIQUE INDEX IF NOT EXISTS unique_team_workspace
ON inventory_workspaces(team_id)
WHERE workspace_type = 'team';
-- ==========================================
-- 5. INVENTORY ROWS
-- Stores stock ledger records
-- ==========================================

CREATE TABLE IF NOT EXISTS inventory_rows (
    id VARCHAR(50) PRIMARY KEY,

    workspace_id BIGINT NOT NULL
        REFERENCES inventory_workspaces(id) ON DELETE CASCADE,

    brand VARCHAR(150) NOT NULL DEFAULT '',
    opening NUMERIC(12, 2) NOT NULL DEFAULT 0,
    new_stock NUMERIC(12, 2) NOT NULL DEFAULT 0,
    sales NUMERIC(12, 2) NOT NULL DEFAULT 0,
    price NUMERIC(12, 2) NOT NULL DEFAULT 0,

    fixed_managed BOOLEAN NOT NULL DEFAULT FALSE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS inventory_rows_workspace_idx
ON inventory_rows(workspace_id);
-- ==========================================
-- 6. INVENTORY METADATA
-- Stores bartender and inventory date
-- ==========================================

CREATE TABLE IF NOT EXISTS inventory_metadata (
    workspace_id BIGINT PRIMARY KEY
        REFERENCES inventory_workspaces(id) ON DELETE CASCADE,

    bartender VARCHAR(100) NOT NULL DEFAULT '',
    ledger_date DATE NOT NULL DEFAULT CURRENT_DATE,

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- ==========================================
-- 7. FIXED BRAND CONFIGURATION
-- Stores ordered brand and price settings
-- ==========================================

CREATE TABLE IF NOT EXISTS fixed_config (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    workspace_id BIGINT NOT NULL
        REFERENCES inventory_workspaces(id) ON DELETE CASCADE,

    brand VARCHAR(150) NOT NULL,
    price NUMERIC(12, 2) DEFAULT 0,
    position INTEGER NOT NULL DEFAULT 0,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()

);

    -- Allow multiple blank placeholders while enforcing unique
    -- non-empty brand names within each workspace.
    CREATE UNIQUE INDEX IF NOT EXISTS fixed_config_workspace_brand_nonblank_unique_idx
    ON fixed_config (
    workspace_id,
    LOWER(BTRIM(brand))
)
WHERE BTRIM(brand) <> '';

CREATE INDEX IF NOT EXISTS fixed_config_workspace_idx
ON fixed_config(workspace_id);
-- ==========================================
-- 8. SALES HISTORY
-- Stores individual sales and stock records
-- ==========================================

CREATE TABLE IF NOT EXISTS sales_history (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    workspace_id BIGINT NOT NULL
        REFERENCES inventory_workspaces(id) ON DELETE CASCADE,

    row_id VARCHAR(50),
    brand VARCHAR(150) NOT NULL DEFAULT '',

    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    business_date DATE,

    opening NUMERIC(12, 2) NOT NULL DEFAULT 0,
    new_stock NUMERIC(12, 2) NOT NULL DEFAULT 0,
    sales NUMERIC(12, 2) NOT NULL DEFAULT 0,
    closing NUMERIC(12, 2) NOT NULL DEFAULT 0,

    price NUMERIC(12, 2) NOT NULL DEFAULT 0,
    totals NUMERIC(12, 2) NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS sales_history_workspace_idx
ON sales_history(workspace_id);

CREATE INDEX IF NOT EXISTS sales_history_recorded_at_idx
ON sales_history(workspace_id, recorded_at);

CREATE INDEX IF NOT EXISTS sales_history_business_date_idx
ON sales_history(workspace_id, business_date);
-- ==========================================
-- 9. DAILY ARCHIVES
-- Stores snapshots of closed inventory days
-- ==========================================

CREATE TABLE IF NOT EXISTS daily_archives (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    workspace_id BIGINT NOT NULL
        REFERENCES inventory_workspaces(id) ON DELETE CASCADE,

    archive_date DATE NOT NULL,
    bartender VARCHAR(100) NOT NULL DEFAULT '',

    rows JSONB NOT NULL DEFAULT '[]'::jsonb,

    closed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE (workspace_id, archive_date)
);