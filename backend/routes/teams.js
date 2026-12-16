
const express = require('express');
const pool = require('../db');
const requireAuth = require('../middleware/requireAuth');

const router = express.Router();

// All team routes require authentication
router.use(requireAuth);

// Validate team IDs
function validTeamId(id) {
    return /^[1-9]\d*$/.test(id || '');
}

// GET TEAMS BELONGING TO THE LOGGED-IN USER
router.get('/', async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT t.id, t.name, t.owner_id, tm.role, tm.joined_at
             FROM team_members tm
             JOIN teams t ON t.id = tm.team_id
             WHERE tm.user_id = $1
             ORDER BY tm.joined_at DESC`,
            [req.user.id]
        );

        res.json({
            status: 'success',
            teams: result.rows
        });

    } catch (error) {
        console.error('Team listing failed:', error.message);

        res.status(500).json({
            error: 'Could not retrieve teams.'
        });
    }
});

// GET MEMBERS OF A TEAM
router.get('/:teamId/members', async (req, res) => {
    const { teamId } = req.params;

    if (!validTeamId(teamId)) {
        return res.status(400).json({
            error: 'Invalid team ID.'
        });
    }

    try {
        const membership = await pool.query(
            `SELECT 1
             FROM team_members
             WHERE team_id = $1 AND user_id = $2`,
            [teamId, req.user.id]
        );

        if (membership.rows.length === 0) {
            return res.status(404).json({
                error: 'Team not found or access denied.'
            });
        }

        const result = await pool.query(
            `SELECT u.id, u.username, tm.role, tm.joined_at
             FROM team_members tm
             JOIN users u ON u.id = tm.user_id
             WHERE tm.team_id = $1
             ORDER BY tm.role, tm.joined_at`,
            [teamId]
        );

        res.json({
            status: 'success',
            members: result.rows
        });

    } catch (error) {
        console.error('Member listing failed:', error.message);

        res.status(500).json({
            error: 'Could not retrieve team members.'
        });
    }
});

// ADD AN EXISTING USER TO A TEAM
router.post('/:teamId/members', async (req, res) => {
    const { teamId } = req.params;

    const username = typeof req.body?.username === 'string'
        ? req.body.username.trim().toLowerCase()
        : '';

    if (!validTeamId(teamId)) {
        return res.status(400).json({
            error: 'Invalid team ID.'
        });
    }

    if (!/^[a-z0-9_]{3,30}$/.test(username)) {
        return res.status(400).json({
            error: 'Invalid username.'
        });
    }

    try {
        // Only the team owner can add members
        const team = await pool.query(
            `SELECT id
             FROM teams
             WHERE id = $1 AND owner_id = $2`,
            [teamId, req.user.id]
        );

        if (team.rows.length === 0) {
            return res.status(404).json({
                error: 'Team not found or you are not its owner.'
            });
        }

        // Find the existing account
        const user = await pool.query(
            `SELECT id, username
             FROM users
             WHERE username = $1`,
            [username]
        );

        if (user.rows.length === 0) {
            return res.status(404).json({
                error: 'User does not exist. They must register first.'
            });
        }

        // Add the user as a regular member
        const result = await pool.query(
            `INSERT INTO team_members (team_id, user_id, role)
             VALUES ($1, $2, 'member')
             ON CONFLICT DO NOTHING
             RETURNING team_id, user_id, role`,
            [teamId, user.rows[0].id]
        );

        if (result.rows.length === 0) {
            return res.status(409).json({
                error: 'This user is already a team member.'
            });
        }

        res.status(201).json({
            status: 'success',
            message: 'Team member added successfully.',
            member: user.rows[0],
            role: 'member'
        });

    } catch (error) {
        console.error('Adding team member failed:', error.message);

        res.status(500).json({
            error: 'Could not add team member.'
        });
    }
});

// REMOVE A REGULAR MEMBER FROM A TEAM
router.delete('/:teamId/members/:username', async (req, res) => {
    const { teamId, username: rawUsername } = req.params;

    const username = typeof rawUsername === 'string'
        ? rawUsername.trim().toLowerCase()
        : '';

    if (!validTeamId(teamId) ||
        !/^[a-z0-9_]{3,30}$/.test(username)) {
        return res.status(400).json({
            error: 'Invalid team ID or username.'
        });
    }

    try {
        // Only the team owner can remove members
        const team = await pool.query(
            `SELECT owner_id
             FROM teams
             WHERE id = $1 AND owner_id = $2`,
            [teamId, req.user.id]
        );

        if (team.rows.length === 0) {
            return res.status(404).json({
                error: 'Team not found or you are not its owner.'
            });
        }

        const result = await pool.query(
            `DELETE FROM team_members tm
             USING users u
             WHERE tm.team_id = $1
               AND tm.user_id = u.id
               AND u.username = $2
               AND tm.role = 'member'
             RETURNING u.username`,
            [teamId, username]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                error: 'Regular team member not found.'
            });
        }

        res.json({
            status: 'success',
            message: 'Team member removed successfully.',
            username: result.rows[0].username
        });

    } catch (error) {
        console.error('Removing team member failed:', error.message);

        res.status(500).json({
            error: 'Could not remove team member.'
        });
    }
});

module.exports = router;
