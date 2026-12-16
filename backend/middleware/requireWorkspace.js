
const pool = require('../db');

async function requireWorkspace(req, res, next) {
    const workspaceId = req.session?.workspaceId;

    if (!req.user?.id) {
        return res.status(401).json({
            error: 'Authentication required.'
        });
    }

    if (!workspaceId) {
        return res.status(400).json({
            error: 'Please select a workspace first.'
        });
    }

    if (!/^[1-9]\d*$/.test(String(workspaceId))) {
        delete req.session.workspaceId;

        return res.status(400).json({
            error: 'Invalid workspace selection.'
        });
    }

    try {
        // Revalidate workspace access on every request.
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
                AND tm.user_id = $2
             WHERE w.id = $1
               AND (
                   (w.workspace_type = 'personal' AND w.user_id = $2)
                   OR
                   (w.workspace_type = 'team' AND tm.user_id = $2)
               )`,
            [workspaceId, req.user.id]
        );

        if (result.rows.length === 0) {
            delete req.session.workspaceId;

            return res.status(404).json({
                error: 'Workspace not found or access denied.'
            });
        }

        // Attach verified workspace details to the request.
        req.workspace = result.rows[0];

        next();

    } catch (error) {
        console.error('Workspace authorization failed:', error.message);

        res.status(500).json({
            error: 'Could not verify workspace access.'
        });
    }
}

module.exports = requireWorkspace;
