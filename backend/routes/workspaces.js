const requireWorkspace = require('../middleware/requireWorkspace');
const express = require('express');
const pool = require('../db');
const requireAuth = require('../middleware/requireAuth');

const router = express.Router();

// All workspace operations require authentication.
router.use(requireAuth);

// Get every workspace the logged-in user is authorized to access.
router.get('/', async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT
                w.id,
                w.workspace_type,
                CASE
                    WHEN w.workspace_type = 'personal'
                    THEN 'Personal Workspace'
                    ELSE t.name
                END AS name,
                CASE
                    WHEN w.workspace_type = 'personal'
                    THEN 'owner'
                    ELSE tm.role
                END AS role
             FROM inventory_workspaces w
             LEFT JOIN teams t
                ON t.id = w.team_id
             LEFT JOIN team_members tm
                ON tm.team_id = t.id
                AND tm.user_id = $1
             WHERE
                (w.workspace_type = 'personal' AND w.user_id = $1)
                OR
                (w.workspace_type = 'team' AND tm.user_id = $1)
             ORDER BY
                CASE WHEN w.workspace_type = 'personal' THEN 0 ELSE 1 END,
                name`,
            [req.user.id]
        );

        res.json({
            status: 'success',
            workspaces: result.rows
        });

    } catch (error) {
        console.error('Workspace listing failed:', error.message);

        res.status(500).json({
            error: 'Could not retrieve workspaces.'
        });
    }
});

// Select an authorized workspace for the current session.
router.post('/:workspaceId/select', async (req, res) => {
    const { workspaceId } = req.params;

    if (!/^[1-9]\d*$/.test(workspaceId)) {
        return res.status(400).json({
            error: 'Invalid workspace ID.'
        });
    }

    try {
        // Verify ownership or team membership before selection.
        const result = await pool.query(
            `SELECT
                w.id,
                w.workspace_type,
                CASE
                    WHEN w.workspace_type = 'personal'
                    THEN 'Personal Workspace'
                    ELSE t.name
                END AS name,
                CASE
                    WHEN w.workspace_type = 'personal'
                    THEN 'owner'
                    ELSE tm.role
                END AS role
             FROM inventory_workspaces w
             LEFT JOIN teams t
                ON t.id = w.team_id
             LEFT JOIN team_members tm
                ON tm.team_id = t.id
                AND tm.user_id = $1
             WHERE
                w.id = $2
                AND (
                    (w.workspace_type = 'personal' AND w.user_id = $1)
                    OR
                    (w.workspace_type = 'team' AND tm.user_id = $1)
                )`,
            [req.user.id, workspaceId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                error: 'Workspace not found or access denied.'
            });
        }

        req.session.workspaceId = result.rows[0].id;

        req.session.save(error => {
            if (error) {
                console.error('Workspace session save failed:', error.message);

                return res.status(500).json({
                    error: 'Could not save workspace selection.'
                });
            }

            return res.json({
                status: 'success',
                message: 'Workspace selected successfully.',
                workspace: result.rows[0]
            });
        });

    } catch (error) {
        console.error('Workspace selection failed:', error.message);

        res.status(500).json({
            error: 'Could not select workspace.'
        });
    }
});

// GET CURRENTLY SELECTED WORKSPACE
router.get('/current', requireWorkspace, (req, res) => {
    return res.json({
        status: 'success',
        workspace: req.workspace
    });
});

module.exports = router;
