const crypto = require('crypto');
const express = require('express');
const pool = require('../db');
const requireAuth = require('../middleware/requireAuth');
const requireWorkspace = require('../middleware/requireWorkspace');

const router = express.Router();

// Acquire a transaction-scoped lock for one workspace.
// Every database-changing inventory operation must acquire
// this lock before modifying workspace data.
async function lockInventoryWorkspace(client, workspaceId) {
    const result = await client.query(
        `SELECT id
         FROM inventory_workspaces
         WHERE id = $1
         FOR UPDATE`,
        [workspaceId]
    );

    if (result.rowCount !== 1) {
        throw new Error('Workspace not found or no longer available.');
    }
}

// Every inventory operation requires authentication
// and authorization for the selected workspace.
router.use(requireAuth, requireWorkspace);

const MAX_ROWS = 1000;
const MAX_VALUE = 9999999999.99;

function normalizeRow(row) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
        throw new Error('Invalid inventory row.');
    }

    const id = typeof row.id === 'string' ? row.id : '';
    const brand = typeof row.brand === 'string' ? row.brand : '';

    if (!id || id.length > 50) {
        throw new Error('Invalid inventory row ID.');
    }

    if (brand.length > 150) {
        throw new Error('Brand name is too long.');
    }

    function numberField(value, field) {
        const number = Number(value ?? 0);

        if (!Number.isFinite(number) ||
            number < 0 ||
            number > MAX_VALUE ||
            Math.abs(number * 100 - Math.round(number * 100)) > 0.000001) {
            throw new Error(`Invalid ${field} value.`);
        }

        return number;
    }

    return {
        id,
        brand,
        opening: numberField(row.opening, 'opening stock'),
        newStock: numberField(row.newStock, 'new stock'),
        sales: numberField(row.sales, 'sales'),
        price: numberField(row.price, 'price'),
        fixedManaged: row.fixedManaged === true
    };
}

// GET INVENTORY ROWS
router.get('/rows', async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT
                r.id,
                r.brand,
                r.opening,
                r.new_stock AS "newStock",
                r.sales,
                r.price,
                r.fixed_managed AS "fixedManaged"
             FROM inventory_rows r
             LEFT JOIN fixed_config f
                ON f.workspace_id = r.workspace_id
                AND BTRIM(f.brand) <> ''
                AND LOWER(BTRIM(f.brand)) = LOWER(BTRIM(r.brand))
             WHERE r.workspace_id = $1
             ORDER BY
                f.position ASC NULLS LAST,
                r.created_at ASC,
                r.id ASC`,
            [req.workspace.id]
        );

        const rows = result.rows.map(row => ({
            ...row,
            opening: Number(row.opening),
            newStock: Number(row.newStock),
            sales: Number(row.sales),
            price: Number(row.price),
            fixedManaged: row.fixedManaged
        }));

        res.json({
            status: 'success',
            rows
        });

    } catch (error) {
        console.error('Inventory row retrieval failed:', error.message);

        res.status(500).json({
            error: 'Could not retrieve inventory rows.'
        });
    }
});

// REPLACE INVENTORY ROWS
router.put('/rows', async (req, res) => {
    const inputRows = req.body?.rows;

    if (!Array.isArray(inputRows)) {
        return res.status(400).json({
            error: 'Inventory rows must be an array.'
        });
    }

    if (inputRows.length > MAX_ROWS) {
        return res.status(400).json({
            error: `A maximum of ${MAX_ROWS} inventory rows is allowed.`
        });
    }

    let rows;

    try {
        rows = inputRows.map(normalizeRow);

        const ids = new Set(rows.map(row => row.id));

        if (ids.size !== rows.length) {
            return res.status(400).json({
                error: 'Inventory row IDs must be unique.'
            });
        }

    } catch (error) {
        return res.status(400).json({
            error: error.message
        });
    }

    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        // Serialize inventory writes within this workspace.
await lockInventoryWorkspace(client, req.workspace.id);

        // Delete only records belonging to the verified workspace.
        await client.query(
            `DELETE FROM inventory_rows
             WHERE workspace_id = $1`,
            [req.workspace.id]
        );

        // Insert the replacement inventory rows.
        if (rows.length > 0) {
            const values = [];
            const placeholders = [];

            rows.forEach((row, index) => {
                const offset = index * 8;

                placeholders.push(
                    `($${offset + 1}, $${offset + 2}, $${offset + 3},
                      $${offset + 4}, $${offset + 5}, $${offset + 6},
                      $${offset + 7}, $${offset + 8})`
                );

                values.push(
                    row.id,
                    req.workspace.id,
                    row.brand,
                    row.opening,
                    row.newStock,
                    row.sales,
                    row.price,
                    row.fixedManaged
                );
            });

            await client.query(
                `INSERT INTO inventory_rows (
                    id,
                    workspace_id,
                    brand,
                    opening,
                    new_stock,
                    sales,
                    price,
                    fixed_managed
                )
                VALUES ${placeholders.join(', ')}`,
                values
            );
        }

        await client.query('COMMIT');

        res.json({
            status: 'success',
            message: 'Inventory rows saved successfully.',
            count: rows.length
        });

    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});

        console.error('Inventory row saving failed:', error.message);

        if (error.code === '23505') {
            return res.status(409).json({
                error: 'An inventory row with this ID already exists.'
            });
        }

        res.status(500).json({
            error: 'Could not save inventory rows.'
        });

    } finally {
        client.release();
    }
});


// GET INVENTORY METADATA
router.get('/metadata', async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT
                bartender,
                TO_CHAR(ledger_date, 'YYYY-MM-DD') AS date
             FROM inventory_metadata
             WHERE workspace_id = $1`,
            [req.workspace.id]
        );

        const metadata = result.rows[0] || {
            bartender: '',
            date: new Date().toISOString().slice(0, 10)
        };

        res.json({
            status: 'success',
            metadata
        });

    } catch (error) {
        console.error('Metadata retrieval failed:', error.message);

        res.status(500).json({
            error: 'Could not retrieve inventory metadata.'
        });
    }
});

// SAVE INVENTORY METADATA
router.put('/metadata', async (req, res) => {
    const bartender = req.body?.bartender;
    const date = req.body?.date;

    if (typeof bartender !== 'string' || bartender.length > 100) {
        return res.status(400).json({
            error: 'Bartender name must be 100 characters or fewer.'
        });
    }

    if (typeof date !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return res.status(400).json({
            error: 'Invalid ledger date. Use YYYY-MM-DD.'
        });
    }

    const parsedDate = new Date(`${date}T00:00:00.000Z`);

    if (
        Number.isNaN(parsedDate.getTime()) ||
        parsedDate.toISOString().slice(0, 10) !== date
    ) {
        return res.status(400).json({
            error: 'Invalid calendar date.'
        });
    }

    let client;

    try {
        client = await pool.connect();

        await client.query('BEGIN');

        // Serialize metadata changes within this workspace.
        await lockInventoryWorkspace(client, req.workspace.id);

        const result = await client.query(
            `INSERT INTO inventory_metadata (
                workspace_id,
                bartender,
                ledger_date,
                updated_at
             )
             VALUES ($1, $2, $3, NOW())
             ON CONFLICT (workspace_id)
             DO UPDATE SET
                bartender = EXCLUDED.bartender,
                ledger_date = EXCLUDED.ledger_date,
                updated_at = NOW()
             RETURNING
                bartender,
                TO_CHAR(ledger_date, 'YYYY-MM-DD') AS date`,
            [req.workspace.id, bartender, date]
        );

        await client.query('COMMIT');

        res.json({
            status: 'success',
            message: 'Inventory metadata saved successfully.',
            metadata: result.rows[0]
        });

    } catch (error) {
        if (client) {
            await client.query('ROLLBACK').catch(() => {});
        }

        console.error('Metadata saving failed:', error.message);

        res.status(500).json({
            error: 'Could not save inventory metadata.'
        });

    } finally {
        if (client) client.release();
    }

});


const MAX_FIXED_COLUMNS = 500;
const MAX_FIXED_PRICE = 9999999999.99;

// GET FIXED CONFIGURATION
router.get('/fixed', async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT brand, price
             FROM fixed_config
             WHERE workspace_id = $1
             ORDER BY position ASC, id ASC`,
            [req.workspace.id]
        );

        const fixedConfig = result.rows.map(row => ({
            brand: row.brand,
            price: row.price === null ? '' : Number(row.price)
        }));

        res.json({
            status: 'success',
            fixedConfig
        });

    } catch (error) {
        console.error('Fixed configuration retrieval failed:', error.message);

        res.status(500).json({
            error: 'Could not retrieve Fixed configuration.'
        });
    }
});

// SAVE FIXED CONFIGURATION AND SYNCHRONIZE INVENTORY
router.put('/fixed', async (req, res) => {
    const input = req.body?.fixedConfig;

    if (!Array.isArray(input)) {
        return res.status(400).json({
            error: 'Fixed configuration must be an array.'
        });
    }

    if (input.length > MAX_FIXED_COLUMNS) {
        return res.status(400).json({
            error: `A maximum of ${MAX_FIXED_COLUMNS} Fixed columns is allowed.`
        });
    }

    const normalized = [];
    const cleaned = [];
    const seen = new Set();

    try {
        for (let i = 0; i < input.length; i++) {
            const entry = input[i];

            if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
                throw new Error(`Invalid Fixed entry at position ${i + 1}.`);
            }

            if (typeof entry.brand !== 'string' || entry.brand.length > 150) {
                throw new Error(`Invalid brand at position ${i + 1}.`);
            }

            let price = null;

            if (entry.price !== '' && entry.price !== null && entry.price !== undefined) {
                if (typeof entry.price !== 'number' && typeof entry.price !== 'string') {
                    throw new Error(`Invalid price at position ${i + 1}.`);
                }

                const parsed = Number(entry.price);

                if (
                    !Number.isFinite(parsed) ||
                    parsed < 0 ||
                    parsed > MAX_FIXED_PRICE ||
                    Math.abs(parsed * 100 - Math.round(parsed * 100)) > 0.000001
                ) {
                    throw new Error(`Invalid price at position ${i + 1}.`);
                }

                price = parsed;
            }

            normalized.push({
                brand: entry.brand,
                price
            });

            const brand = entry.brand.trim();

            // Keep completely blank columns in the saved configuration.
            if (!brand) continue;

            const key = brand.toLowerCase();

            if (seen.has(key)) {
                throw new Error(`Duplicate brand "${brand}".`);
            }

            seen.add(key);

            cleaned.push({
                brand,
                price: price === null ? 0 : price
            });
        }

    } catch (error) {
        return res.status(400).json({
            error: error.message
        });
    }

    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        // Serialize all changes within this workspace.
        await lockInventoryWorkspace(client, req.workspace.id);

        // Lock this workspace's existing inventory rows.
        const existingResult = await client.query(
            `SELECT id, brand, opening, new_stock, sales
             FROM inventory_rows
             WHERE workspace_id = $1
             FOR UPDATE`,
            [req.workspace.id]
        );

        const existingByKey = new Map();

        for (const row of existingResult.rows) {
            const key = (row.brand || '').trim().toLowerCase();

            if (key && !existingByKey.has(key)) {
                existingByKey.set(key, row);
            }
        }

        const cleanedKeys = new Set(
            cleaned.map(entry => entry.brand.toLowerCase())
        );

        // Identify removed brands with stock activity.
        const aboutToLoseActivity = existingResult.rows
            .filter(row => {
                const key = (row.brand || '').trim().toLowerCase();

                return key &&
                    !cleanedKeys.has(key) &&
                    (
                        Number(row.opening) > 0 ||
                        Number(row.new_stock) > 0 ||
                        Number(row.sales) > 0
                    );
            })
            .map(row => ({
                id: row.id,
                brand: row.brand,
                opening: Number(row.opening),
                newStock: Number(row.new_stock),
                sales: Number(row.sales)
            }));

        // Require explicit confirmation before removing active stock.
        if (aboutToLoseActivity.length > 0 && req.body.confirmRemoval !== true) {
            await client.query('ROLLBACK');

            return res.status(409).json({
                error: 'Removing these brands would remove active stock activity.',
                requiresConfirmation: true,
                affectedRows: aboutToLoseActivity
            });
        }

        // Replace the complete Fixed configuration.
        await client.query(
            `DELETE FROM fixed_config WHERE workspace_id = $1`,
            [req.workspace.id]
        );

        for (let i = 0; i < normalized.length; i++) {
            const entry = normalized[i];

            await client.query(
                `INSERT INTO fixed_config (
                    workspace_id,
                    brand,
                    price,
                    position
                )
                VALUES ($1, $2, $3, $4)`,
                [
                    req.workspace.id,
                    entry.brand,
                    entry.price,
                    i
                ]
            );
        }

        const retainedIds = [];

        // Synchronize the Main Ledger while preserving existing stock.
        for (const entry of cleaned) {
            const key = entry.brand.toLowerCase();
            const existing = existingByKey.get(key);

            if (existing) {
                await client.query(
                    `UPDATE inventory_rows
                     SET
                        brand = $1,
                        price = $2,
                        fixed_managed = TRUE,
                        updated_at = NOW()
                     WHERE id = $3
                       AND workspace_id = $4`,
                    [
                        entry.brand,
                        entry.price,
                        existing.id,
                        req.workspace.id
                    ]
                );

                retainedIds.push(existing.id);

            } else {
                const newId = 'r_' + crypto.randomBytes(12).toString('hex');

                await client.query(
                    `INSERT INTO inventory_rows (
                        id,
                        workspace_id,
                        brand,
                        opening,
                        new_stock,
                        sales,
                        price,
                        fixed_managed
                    )
                    VALUES ($1, $2, $3, 0, 0, 0, $4, TRUE)`,
                    [
                        newId,
                        req.workspace.id,
                        entry.brand,
                        entry.price
                    ]
                );

                retainedIds.push(newId);
            }
        }

        // Remove inventory rows whose brands are no longer in Fixed.
        if (retainedIds.length > 0) {
            await client.query(
                `DELETE FROM inventory_rows
                 WHERE workspace_id = $1
                   AND NOT (id = ANY($2::varchar[]))`,
                [req.workspace.id, retainedIds]
            );
        } else {
            await client.query(
                `DELETE FROM inventory_rows
                 WHERE workspace_id = $1`,
                [req.workspace.id]
            );
        }

        await client.query('COMMIT');

        res.json({
            status: 'success',
            message: 'Fixed configuration and inventory updated successfully.',
            fixedCount: normalized.length,
            inventoryCount: cleaned.length
        });

    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});

        console.error('Fixed configuration saving failed:', error.message);

        if (error.code === '23505') {
            return res.status(409).json({
                error: 'A duplicate inventory or Fixed configuration ID was detected.'
            });
        }

        res.status(500).json({
            error: 'Could not save Fixed configuration.'
        });

    } finally {
        client.release();
    }
});

const MAX_HISTORY_ENTRIES = 10000;
const MAX_HISTORY_VALUE = 9999999999.99;

function normalizeHistoryEntry(entry, index) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new Error(`Invalid history entry at position ${index + 1}.`);
    }

    if (typeof entry.brand !== 'string' || entry.brand.length > 150) {
        throw new Error(`Invalid brand at position ${index + 1}.`);
    }

    if (
        entry.rowId !== null &&
        entry.rowId !== undefined &&
        (typeof entry.rowId !== 'string' || entry.rowId.length > 50)
    ) {
        throw new Error(`Invalid row ID at position ${index + 1}.`);
    }

    if (typeof entry.date !== 'string' || !entry.date.trim()) {
        throw new Error(`Invalid history date at position ${index + 1}.`);
    }

    const recordedAt = new Date(entry.date);

    if (Number.isNaN(recordedAt.getTime())) {
        throw new Error(`Invalid history date at position ${index + 1}.`);
    }

    function numericField(value, field, allowNegative = false) {
        const number = Number(value ?? 0);

        if (
            !Number.isFinite(number) ||
            (!allowNegative && number < 0) ||
            Math.abs(number) > MAX_HISTORY_VALUE ||
            Math.abs(number * 100 - Math.round(number * 100)) > 0.000001
        ) {
            throw new Error(`Invalid ${field} at position ${index + 1}.`);
        }

        return number;
    }

    const businessDate = entry.businessDate ?? null;

    if (
        businessDate !== null &&
        (
            typeof businessDate !== 'string' ||
            !/^\d{4}-\d{2}-\d{2}$/.test(businessDate) ||
            Number.isNaN(Date.parse(businessDate))
        )
    ) {
        throw new Error(`Invalid business date at position ${index + 1}.`);
    }

    return {
        rowId: entry.rowId || null,
        brand: entry.brand,
        recordedAt,
        businessDate,
        opening: numericField(entry.opening, 'opening stock'),
        newStock: numericField(entry.newStock, 'new stock'),
        sales: numericField(entry.sales, 'sales'),
        closing: numericField(entry.closing, 'closing stock', true),
        price: numericField(entry.price, 'price'),
        totals: numericField(entry.totals, 'totals')
    };
}

// GET SALES HISTORY
router.get('/history', async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT
                row_id AS "rowId",
                brand,
                recorded_at AS date,
                TO_CHAR(business_date, 'YYYY-MM-DD') AS "businessDate",
                opening,
                new_stock AS "newStock",
                sales,
                closing,
                price,
                totals
             FROM sales_history
             WHERE workspace_id = $1
             ORDER BY recorded_at ASC, id ASC`,
            [req.workspace.id]
        );

        const history = result.rows.map(row => ({
            ...row,
            date: new Date(row.date).toISOString(),
            opening: Number(row.opening),
            newStock: Number(row.newStock),
            sales: Number(row.sales),
            closing: Number(row.closing),
            price: Number(row.price),
            totals: Number(row.totals)
        }));

        res.json({
            status: 'success',
            history
        });

    } catch (error) {
        console.error('Sales history retrieval failed:', error.message);

        res.status(500).json({
            error: 'Could not retrieve sales history.'
        });
    }
});

// REPLACE SALES HISTORY
router.put('/history', async (req, res) => {
    const input = req.body?.history;

    if (!Array.isArray(input)) {
        return res.status(400).json({
            error: 'Sales history must be an array.'
        });
    }

    if (input.length > MAX_HISTORY_ENTRIES) {
        return res.status(400).json({
            error: `A maximum of ${MAX_HISTORY_ENTRIES} history entries is allowed.`
        });
    }

    let history;

    try {
        history = input.map(normalizeHistoryEntry);
    } catch (error) {
        return res.status(400).json({
            error: error.message
        });
    }

    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        // Serialize sales-history changes within this workspace.
        await lockInventoryWorkspace(client, req.workspace.id);

        await client.query(
            `DELETE FROM sales_history
             WHERE workspace_id = $1`,
            [req.workspace.id]
        );

        for (const entry of history) {
            await client.query(
                `INSERT INTO sales_history (
                    workspace_id,
                    row_id,
                    brand,
                    recorded_at,
                    business_date,
                    opening,
                    new_stock,
                    sales,
                    closing,
                    price,
                    totals
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
                [
                    req.workspace.id,
                    entry.rowId,
                    entry.brand,
                    entry.recordedAt,
                    entry.businessDate,
                    entry.opening,
                    entry.newStock,
                    entry.sales,
                    entry.closing,
                    entry.price,
                    entry.totals
                ]
            );
        }

        await client.query('COMMIT');

        res.json({
            status: 'success',
            message: 'Sales history saved successfully.',
            count: history.length
        });

    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});

        console.error('Sales history saving failed:', error.message);

        res.status(500).json({
            error: 'Could not save sales history.'
        });

    } finally {
        client.release();
    }
});


const MAX_DAILY_ARCHIVES = 5000;
const MAX_ARCHIVE_ROWS = 1000;

// Validate YYYY-MM-DD without accepting impossible calendar dates.
function isValidArchiveDate(value) {
    if (
        typeof value !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(value)
    ) {
        return false;
    }

    const parsed = new Date(`${value}T00:00:00.000Z`);

    return (
        !Number.isNaN(parsed.getTime()) &&
        parsed.toISOString().slice(0, 10) === value
    );
}

// GET DAILY ARCHIVES
router.get('/archives', async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT
                TO_CHAR(archive_date, 'YYYY-MM-DD') AS date,
                bartender,
                rows,
                closed_at AS "closedAt"
             FROM daily_archives
             WHERE workspace_id = $1
             ORDER BY archive_date ASC`,
            [req.workspace.id]
        );

        const archives = result.rows.map(archive => ({
            date: archive.date,
            bartender: archive.bartender,
            rows: archive.rows,
            closedAt: new Date(archive.closedAt).toISOString()
        }));

        res.json({
            status: 'success',
            archives
        });

    } catch (error) {
        console.error('Daily archive retrieval failed:', error.message);

        res.status(500).json({
            error: 'Could not retrieve daily archives.'
        });
    }
});

// REPLACE DAILY ARCHIVES
router.put('/archives', async (req, res) => {
    const input = req.body?.archives;

    if (!Array.isArray(input)) {
        return res.status(400).json({
            error: 'Daily archives must be an array.'
        });
    }

    if (input.length > MAX_DAILY_ARCHIVES) {
        return res.status(400).json({
            error: `A maximum of ${MAX_DAILY_ARCHIVES} archives is allowed.`
        });
    }

    const archives = [];
    const seenDates = new Set();

    try {
        for (let i = 0; i < input.length; i++) {
            const archive = input[i];

            if (
                !archive ||
                typeof archive !== 'object' ||
                Array.isArray(archive)
            ) {
                throw new Error(`Invalid archive at position ${i + 1}.`);
            }

            if (!isValidArchiveDate(archive.date)) {
                throw new Error(`Invalid archive date at position ${i + 1}.`);
            }

            if (seenDates.has(archive.date)) {
                throw new Error(`Duplicate archive date: ${archive.date}.`);
            }

            seenDates.add(archive.date);

            if (
                typeof archive.bartender !== 'string' ||
                archive.bartender.length > 100
            ) {
                throw new Error(`Invalid bartender at position ${i + 1}.`);
            }

            if (
                !Array.isArray(archive.rows) ||
                archive.rows.length > MAX_ARCHIVE_ROWS
            ) {
                throw new Error(`Invalid archived rows at position ${i + 1}.`);
            }

            const archivedRows = archive.rows.map(row => {
                try {
                    return normalizeRow(row);
                } catch (error) {
                    throw new Error(
                        `Invalid inventory row in archive ${archive.date}: ${error.message}`
                    );
                }
            });

            if (
                typeof archive.closedAt !== 'string' ||
                Number.isNaN(new Date(archive.closedAt).getTime())
            ) {
                throw new Error(`Invalid closing timestamp for ${archive.date}.`);
            }

            archives.push({
                date: archive.date,
                bartender: archive.bartender,
                rows: archivedRows,
                closedAt: new Date(archive.closedAt)
            });
        }

    } catch (error) {
        return res.status(400).json({
            error: error.message
        });
    }

    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        // Serialize archive changes within this workspace.
        await lockInventoryWorkspace(client, req.workspace.id);

        // Replace only archives belonging to the authenticated workspace.
        await client.query(
            `DELETE FROM daily_archives
             WHERE workspace_id = $1`,
            [req.workspace.id]
        );

        for (const archive of archives) {
            await client.query(
                `INSERT INTO daily_archives (
                    workspace_id,
                    archive_date,
                    bartender,
                    rows,
                    closed_at
                )
                VALUES ($1, $2, $3, $4::jsonb, $5)`,
                [
                    req.workspace.id,
                    archive.date,
                    archive.bartender,
                    JSON.stringify(archive.rows),
                    archive.closedAt
                ]
            );
        }

        await client.query('COMMIT');

        res.json({
            status: 'success',
            message: 'Daily archives saved successfully.',
            count: archives.length
        });

    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});

        console.error('Daily archive saving failed:', error.message);

        if (error.code === '23505') {
            return res.status(409).json({
                error: 'An archive already exists for this date.'
            });
        }

        res.status(500).json({
            error: 'Could not save daily archives.'
        });

    } finally {
        client.release();
    }
});


const MAX_CLOSE_ROWS = 1000;

// ATOMIC DAY CLOSING
router.post('/close-day', async (req, res) => {
    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        // Serialize day closing with all other workspace operations.
        await lockInventoryWorkspace(client, req.workspace.id);

        // Ensure metadata exists for this workspace.
        await client.query(
            `INSERT INTO inventory_metadata (workspace_id)
             VALUES ($1)
             ON CONFLICT (workspace_id) DO NOTHING`,
            [req.workspace.id]
        );

        // Lock the active metadata so concurrent closing requests
        // cannot close the same business date simultaneously.
        const metaResult = await client.query(
            `SELECT
                bartender,
                TO_CHAR(ledger_date, 'YYYY-MM-DD') AS date
             FROM inventory_metadata
             WHERE workspace_id = $1
             FOR UPDATE`,
            [req.workspace.id]
        );

        const meta = metaResult.rows[0];

        if (!meta) {
            throw new Error('Could not load workspace metadata.');
        }

        // Lock the current inventory rows.
        const rowsResult = await client.query(
            `SELECT
                id,
                brand,
                opening,
                new_stock AS "newStock",
                sales,
                price,
                fixed_managed AS "fixedManaged"
             FROM inventory_rows
             WHERE workspace_id = $1
             ORDER BY created_at ASC, id ASC
             FOR UPDATE`,
            [req.workspace.id]
        );

        const rows = rowsResult.rows.map(row => ({
            id: row.id,
            brand: row.brand,
            opening: Number(row.opening),
            newStock: Number(row.newStock),
            sales: Number(row.sales),
            price: Number(row.price),
            fixedManaged: row.fixedManaged
        }));

        if (rows.length === 0) {
            await client.query('ROLLBACK');

            return res.status(400).json({
                error: 'Cannot close an empty inventory.'
            });
        }

        if (rows.length > MAX_CLOSE_ROWS) {
            throw new Error('Inventory exceeds the closing row limit.');
        }

        // Use one timestamp for the archive and all history records.
        const timestampResult = await client.query(
            'SELECT NOW() AS closed_at'
        );

        const closedAt = timestampResult.rows[0].closed_at;

        // Construct the complete archive snapshot.
        const archive = {
            date: meta.date,
            bartender: meta.bartender,
            rows,
            closedAt: closedAt.toISOString()
        };

        // Save the archive first.
        // The unique workspace/date constraint prevents duplicate closes.
        await client.query(
            `INSERT INTO daily_archives (
                workspace_id,
                archive_date,
                bartender,
                rows,
                closed_at
             )
             VALUES ($1, $2, $3, $4::jsonb, $5)`,
            [
                req.workspace.id,
                meta.date,
                meta.bartender,
                JSON.stringify(rows),
                closedAt
            ]
        );

        // Save sales history for every inventory row.
        for (const row of rows) {
            const closing =
                row.opening + row.newStock - row.sales;

            const totals = row.sales * row.price;

            await client.query(
                `INSERT INTO sales_history (
                    workspace_id,
                    row_id,
                    brand,
                    recorded_at,
                    business_date,
                    opening,
                    new_stock,
                    sales,
                    closing,
                    price,
                    totals
                 )
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
                [
                    req.workspace.id,
                    row.id,
                    row.brand,
                    closedAt,
                    meta.date,
                    row.opening,
                    row.newStock,
                    row.sales,
                    closing,
                    row.price,
                    totals
                ]
            );
        }

        // Carry closing stock forward and reset daily activity.
        await client.query(
            `UPDATE inventory_rows
             SET
                opening = opening + new_stock - sales,
                new_stock = 0,
                sales = 0,
                updated_at = NOW()
             WHERE workspace_id = $1`,
            [req.workspace.id]
        );

        // Advance the ledger to the next business day.
        const nextMeta = await client.query(
            `UPDATE inventory_metadata
             SET
                ledger_date = ledger_date + 1,
                updated_at = NOW()
             WHERE workspace_id = $1
             RETURNING
                bartender,
                TO_CHAR(ledger_date, 'YYYY-MM-DD') AS date`,
            [req.workspace.id]
        );

        await client.query('COMMIT');

        res.json({
            status: 'success',
            message: 'Inventory day closed successfully.',
            archive,
            historyCount: rows.length,
            nextMetadata: nextMeta.rows[0]
        });

    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});

        console.error('Atomic day closing failed:', error.message);

        if (error.code === '23505') {
            return res.status(409).json({
                error: 'This workspace already has an archive for this ledger date.'
            });
        }

        res.status(500).json({
            error: 'Could not close the inventory day.'
        });

    } finally {
        client.release();
    }
});


// EXPORT COMPLETE WORKSPACE BACKUP
router.get('/backup', async (req, res) => {
    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        // Keep the backup consistent with other inventory operations.
        await lockInventoryWorkspace(client, req.workspace.id);

        const workspaceId = req.workspace.id;

        // 1. Inventory rows
        const rowsResult = await client.query(
            `SELECT
                id,
                brand,
                opening,
                new_stock AS "newStock",
                sales,
                price,
                fixed_managed AS "fixedManaged"
             FROM inventory_rows
             WHERE workspace_id = $1
             ORDER BY created_at ASC, id ASC`,
            [workspaceId]
        );

        const rows = rowsResult.rows.map(row => ({
            ...row,
            opening: Number(row.opening),
            newStock: Number(row.newStock),
            sales: Number(row.sales),
            price: Number(row.price)
        }));

        // 2. Metadata
        const metadataResult = await client.query(
            `SELECT
                bartender,
                TO_CHAR(ledger_date, 'YYYY-MM-DD') AS date
             FROM inventory_metadata
             WHERE workspace_id = $1`,
            [workspaceId]
        );

        const metadata = metadataResult.rows[0] || {
            bartender: '',
            date: new Date().toISOString().slice(0, 10)
        };

        // 3. Fixed configuration
        const fixedResult = await client.query(
            `SELECT brand, price
             FROM fixed_config
             WHERE workspace_id = $1
             ORDER BY position ASC, id ASC`,
            [workspaceId]
        );

        const fixedConfig = fixedResult.rows.map(row => ({
            brand: row.brand,
            price: row.price === null ? '' : Number(row.price)
        }));

        // 4. Sales history
        const historyResult = await client.query(
            `SELECT
                row_id AS "rowId",
                brand,
                recorded_at AS date,
                TO_CHAR(business_date, 'YYYY-MM-DD') AS "businessDate",
                opening,
                new_stock AS "newStock",
                sales,
                closing,
                price,
                totals
             FROM sales_history
             WHERE workspace_id = $1
             ORDER BY recorded_at ASC, id ASC`,
            [workspaceId]
        );

        const history = historyResult.rows.map(row => ({
            ...row,
            date: new Date(row.date).toISOString(),
            opening: Number(row.opening),
            newStock: Number(row.newStock),
            sales: Number(row.sales),
            closing: Number(row.closing),
            price: Number(row.price),
            totals: Number(row.totals)
        }));

        // 5. Daily archives
        const archivesResult = await client.query(
            `SELECT
                TO_CHAR(archive_date, 'YYYY-MM-DD') AS date,
                bartender,
                rows,
                closed_at AS "closedAt"
             FROM daily_archives
             WHERE workspace_id = $1
             ORDER BY archive_date ASC`,
            [workspaceId]
        );

        const archives = archivesResult.rows.map(archive => ({
            date: archive.date,
            bartender: archive.bartender,
            rows: archive.rows,
            closedAt: new Date(archive.closedAt).toISOString()
        }));

        await client.query('COMMIT');

        res.json({
            status: 'success',
            backup: {
                version: 1,
                exportedAt: new Date().toISOString(),
                rows,
                metadata,
                fixedConfig,
                history,
                archives
            }
        });

    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});

        console.error('Workspace backup failed:', error.message);

        res.status(500).json({
            error: 'Could not create workspace backup.'
        });

    } finally {
        client.release();
    }
});


// RESTORE COMPLETE WORKSPACE BACKUP ATOMICALLY
router.post('/restore', async (req, res) => {
    const backup = req.body?.backup;

    // Validate backup structure.
    if (
        !backup ||
        typeof backup !== 'object' ||
        Array.isArray(backup) ||
        backup.version !== 1
    ) {
        return res.status(400).json({
            error: 'Invalid or unsupported backup file.'
        });
    }

    if (
        !Array.isArray(backup.rows) ||
        !Array.isArray(backup.fixedConfig) ||
        !Array.isArray(backup.history) ||
        !Array.isArray(backup.archives) ||
        !backup.metadata ||
        typeof backup.metadata !== 'object' ||
        Array.isArray(backup.metadata)
    ) {
        return res.status(400).json({
            error: 'Backup is missing one or more required data categories.'
        });
    }

    // Validate and normalize every category before database changes.
    let rows;
    let metadata;
    let fixedConfig;
    let history;
    let archives;

    try {
        if (backup.rows.length > MAX_ROWS) {
            throw new Error(`A maximum of ${MAX_ROWS} inventory rows is allowed.`);
        }

        // 1. Inventory rows
        rows = backup.rows.map(normalizeRow);

        const rowIds = new Set();

        for (const row of rows) {
            if (rowIds.has(row.id)) {
                throw new Error(`Duplicate inventory row ID: ${row.id}.`);
            }

            rowIds.add(row.id);
        }

        // 2. Metadata
        const bartender = backup.metadata.bartender;
        const date = backup.metadata.date;

        if (typeof bartender !== 'string' || bartender.length > 100) {
            throw new Error('Invalid bartender name in backup.');
        }

        if (!isValidArchiveDate(date)) {
            throw new Error('Invalid ledger date in backup.');
        }

        metadata = { bartender, date };

        // 3. Fixed configuration
        if (backup.fixedConfig.length > MAX_FIXED_COLUMNS) {
            throw new Error(
                `A maximum of ${MAX_FIXED_COLUMNS} Fixed columns is allowed.`
            );
        }

        fixedConfig = [];
        const fixedBrands = new Set();

        for (let i = 0; i < backup.fixedConfig.length; i++) {
            const entry = backup.fixedConfig[i];

            if (
                !entry ||
                typeof entry !== 'object' ||
                Array.isArray(entry) ||
                typeof entry.brand !== 'string' ||
                entry.brand.length > 150
            ) {
                throw new Error(`Invalid Fixed entry at position ${i + 1}.`);
            }

            let price = null;

            if (
                entry.price !== '' &&
                entry.price !== null &&
                entry.price !== undefined
            ) {
                if (
                    typeof entry.price !== 'number' &&
                    typeof entry.price !== 'string'
                ) {
                    throw new Error(`Invalid Fixed price at position ${i + 1}.`);
                }

                price = Number(entry.price);

                if (
                    !Number.isFinite(price) ||
                    price < 0 ||
                    price > MAX_FIXED_PRICE ||
                    Math.abs(price * 100 - Math.round(price * 100)) > 0.000001
                ) {
                    throw new Error(`Invalid Fixed price at position ${i + 1}.`);
                }
            }

            const brand = entry.brand.trim();

            if (brand) {
                const key = brand.toLowerCase();

                if (fixedBrands.has(key)) {
                    throw new Error(`Duplicate Fixed brand "${brand}".`);
                }

                fixedBrands.add(key);
            }

            // Keep blank columns and their original positions.
            fixedConfig.push({
                brand: entry.brand,
                price
            });
        }

        // 4. Sales history
        if (backup.history.length > MAX_HISTORY_ENTRIES) {
            throw new Error(
                `A maximum of ${MAX_HISTORY_ENTRIES} history entries is allowed.`
            );
        }

        history = backup.history.map(normalizeHistoryEntry);

        // 5. Daily archives
        if (backup.archives.length > MAX_DAILY_ARCHIVES) {
            throw new Error(
                `A maximum of ${MAX_DAILY_ARCHIVES} archives is allowed.`
            );
        }

        archives = [];
        const archiveDates = new Set();

        for (let i = 0; i < backup.archives.length; i++) {
            const archive = backup.archives[i];

            if (
                !archive ||
                typeof archive !== 'object' ||
                Array.isArray(archive)
            ) {
                throw new Error(`Invalid archive at position ${i + 1}.`);
            }

            if (!isValidArchiveDate(archive.date)) {
                throw new Error(`Invalid archive date at position ${i + 1}.`);
            }

            if (archiveDates.has(archive.date)) {
                throw new Error(`Duplicate archive date: ${archive.date}.`);
            }

            archiveDates.add(archive.date);

            if (
                typeof archive.bartender !== 'string' ||
                archive.bartender.length > 100
            ) {
                throw new Error(`Invalid bartender in archive ${archive.date}.`);
            }

            if (
                !Array.isArray(archive.rows) ||
                archive.rows.length > MAX_ARCHIVE_ROWS
            ) {
                throw new Error(`Invalid archived rows for ${archive.date}.`);
            }

            const archivedRows = archive.rows.map(row => {
                try {
                    return normalizeRow(row);
                } catch (error) {
                    throw new Error(
                        `Invalid inventory row in archive ${archive.date}: ${error.message}`
                    );
                }
            });

            if (
                typeof archive.closedAt !== 'string' ||
                Number.isNaN(new Date(archive.closedAt).getTime())
            ) {
                throw new Error(`Invalid closing timestamp for ${archive.date}.`);
            }

            archives.push({
                date: archive.date,
                bartender: archive.bartender,
                rows: archivedRows,
                closedAt: new Date(archive.closedAt)
            });
        }

    } catch (error) {
        return res.status(400).json({
            error: error.message
        });
    }

    // All validation succeeded. Begin the atomic database restore.
    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        // Serialize changes within the authenticated workspace.
        await lockInventoryWorkspace(client, req.workspace.id);

        const workspaceId = req.workspace.id;

        // Delete existing data belonging only to this workspace.
        await client.query(
            'DELETE FROM inventory_rows WHERE workspace_id = $1',
            [workspaceId]
        );

        await client.query(
            'DELETE FROM inventory_metadata WHERE workspace_id = $1',
            [workspaceId]
        );

        await client.query(
            'DELETE FROM fixed_config WHERE workspace_id = $1',
            [workspaceId]
        );

        await client.query(
            'DELETE FROM sales_history WHERE workspace_id = $1',
            [workspaceId]
        );

        await client.query(
            'DELETE FROM daily_archives WHERE workspace_id = $1',
            [workspaceId]
        );

                // Restore inventory rows with globally unique IDs.
        for (const row of rows) {
            const restoredId = `r_${crypto.randomBytes(12).toString('hex')}`;

            await client.query(
                `INSERT INTO inventory_rows (
                    id, workspace_id, brand, opening,
                    new_stock, sales, price, fixed_managed
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
                [
                    restoredId,
                    workspaceId,
                    row.brand,
                    row.opening,
                    row.newStock,
                    row.sales,
                    row.price,
                    row.fixedManaged
                ]
            );
        }

        // Restore metadata.
        await client.query(
            `INSERT INTO inventory_metadata (
                workspace_id, bartender, ledger_date, updated_at
            )
            VALUES ($1, $2, $3, NOW())`,
            [workspaceId, metadata.bartender, metadata.date]
        );

        // Restore Fixed configuration, preserving original positions.
        for (let i = 0; i < fixedConfig.length; i++) {
            const entry = fixedConfig[i];

            await client.query(
                `INSERT INTO fixed_config (
                    workspace_id, brand, price, position
                )
                VALUES ($1, $2, $3, $4)`,
                [
                    workspaceId,
                    entry.brand,
                    entry.price,
                    i
                ]
            );
        }

        // Restore sales history.
        for (const entry of history) {
            await client.query(
                `INSERT INTO sales_history (
                    workspace_id, row_id, brand, recorded_at,
                    business_date, opening, new_stock, sales, closing, price, totals
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
                [
                    workspaceId,
                    entry.rowId,
                    entry.brand,
                    entry.recordedAt,
                    entry.businessDate,
                    entry.opening,
                    entry.newStock,
                    entry.sales,
                    entry.closing,
                    entry.price,
                    entry.totals
                ]
            );
        }

        // Restore daily archives.
        for (const archive of archives) {
            await client.query(
                `INSERT INTO daily_archives (
                    workspace_id, archive_date, bartender, rows, closed_at
                )
                VALUES ($1, $2, $3, $4::jsonb, $5)`,
                [
                    workspaceId,
                    archive.date,
                    archive.bartender,
                    JSON.stringify(archive.rows),
                    archive.closedAt
                ]
            );
        }

        // All five categories restored successfully.
        await client.query('COMMIT');

        res.json({
            status: 'success',
            message: 'Complete workspace backup restored successfully.',
            counts: {
                rows: rows.length,
                fixedConfig: fixedConfig.length,
                history: history.length,
                archives: archives.length
            }
        });

    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});

        console.error('Atomic workspace restore failed:', error.message);

        res.status(500).json({
            error: 'Restore failed. All database changes have been rolled back.'
        });

    } finally {
        client.release();
    }
});

module.exports = router;
