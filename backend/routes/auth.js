
const express = require('express');
const bcrypt = require('bcryptjs');
const pool = require('../db');

const router = express.Router();

// Session helper functions
function regenerateSession(req) {
    return new Promise((resolve, reject) => {
        req.session.regenerate(error => {
            if (error) return reject(error);
            resolve();
        });
    });
}

function saveSession(req) {
    return new Promise((resolve, reject) => {
        req.session.save(error => {
            if (error) return reject(error);
            resolve();
        });
    });
}

// REGISTER A NEW ACCOUNT
router.post('/register', async (req, res) => {
    const username = typeof req.body?.username === 'string'
        ? req.body.username.trim().toLowerCase()
        : '';

    const password = typeof req.body?.password === 'string'
        ? req.body.password
        : '';

    const accountType = req.body?.accountType;

    const teamName = typeof req.body?.teamName === 'string'
        ? req.body.teamName.trim()
        : '';

    // Validate username
    if (!/^[a-z0-9_]{3,30}$/.test(username)) {
        return res.status(400).json({
            error: 'Username must contain 3–30 letters, numbers or underscores.'
        });
    }

    // Validate password
    const passwordBytes = Buffer.byteLength(password, 'utf8');

    if (password.length < 12 || passwordBytes > 72) {
        return res.status(400).json({
            error: 'Password must be at least 12 characters and no more than 72 bytes.'
        });
    }

    // Validate account type
    if (!['individual', 'team'].includes(accountType)) {
        return res.status(400).json({
            error: 'Choose either an individual account or a team account.'
        });
    }

    if (accountType === 'team' &&
        (teamName.length < 2 || teamName.length > 100)) {
        return res.status(400).json({
            error: 'Team name must contain 2–100 characters.'
        });
    }

    // Hash password before storing it
    const passwordHash = await bcrypt.hash(password, 12);

    const client = await pool.connect();

    let user;
    let createdTeam = null;

    try {
        await client.query('BEGIN');

        // 1. Create user
        const userResult = await client.query(
            `INSERT INTO users (username, password_hash)
             VALUES ($1, $2)
             RETURNING id, username`,
            [username, passwordHash]
        );

        user = userResult.rows[0];

        // 2. Create private personal workspace
        await client.query(
            `INSERT INTO inventory_workspaces (workspace_type, user_id)
             VALUES ('personal', $1)`,
            [user.id]
        );

        // 3. Optionally create a team
        if (accountType === 'team') {
            const teamResult = await client.query(
                `INSERT INTO teams (name, owner_id)
                 VALUES ($1, $2)
                 RETURNING id, name`,
                [teamName, user.id]
            );

            createdTeam = teamResult.rows[0];

            // Register creator as team owner
            await client.query(
                `INSERT INTO team_members (team_id, user_id, role)
                 VALUES ($1, $2, 'owner')`,
                [createdTeam.id, user.id]
            );

            // Create team inventory workspace
            await client.query(
                `INSERT INTO inventory_workspaces (workspace_type, team_id)
                 VALUES ('team', $1)`,
                [createdTeam.id]
            );
        }

        await client.query('COMMIT');

    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});

        if (error.code === '23505') {
            return res.status(409).json({
                error: 'That username is already registered.'
            });
        }

        console.error('Registration failed:', error.message);

        return res.status(500).json({
            error: 'Account creation failed. Please try again.'
        });

    } finally {
        client.release();
    }

    // Start a fresh authenticated session
    try {
        await regenerateSession(req);

        req.session.userId = user.id;
        req.session.username = user.username;

        await saveSession(req);

    } catch (error) {
        console.error('Session creation failed:', error.message);

        return res.status(503).json({
            error: 'Account created, but sign-in could not start. Please log in.'
        });
    }

    res.status(201).json({
        status: 'success',
        message: 'Account created successfully.',
        user: {
            id: user.id,
            username: user.username
        },
        accountType,
        team: createdTeam
    });
});

// GET CURRENT AUTHENTICATED USER
router.get('/me', async (req, res) => {
    if (!req.session.userId) {
        return res.status(401).json({
            error: 'Not authenticated.'
        });
    }

    try {
        const result = await pool.query(
            `SELECT id, username
             FROM users
             WHERE id = $1`,
            [req.session.userId]
        );

        if (result.rows.length === 0) {
            return res.status(401).json({
                error: 'Not authenticated.'
            });
        }

        res.json({
            status: 'success',
            user: result.rows[0]
        });

    } catch (error) {
        console.error('User lookup failed:', error.message);

        res.status(500).json({
            error: 'Could not retrieve account.'
        });
    }
});

// LOGOUT USER
router.post('/logout', (req, res) => {
    req.session.destroy((error) => {
        if (error) {
            console.error('Logout failed:', error.message);

            return res.status(500).json({
                error: 'Could not log out.'
            });
        }

        res.clearCookie('stock.sid', {
            httpOnly: true,
            sameSite: 'lax',
            secure: process.env.NODE_ENV === 'production',
            path: '/'
        });

        return res.json({
            status: 'success',
            message: 'Logged out successfully.'
        });
    });
});

module.exports = router;

// LOGIN AN EXISTING USER
router.post('/login', async (req, res) => {
    const username = typeof req.body?.username === 'string'
        ? req.body.username.trim().toLowerCase()
        : '';

    const password = typeof req.body?.password === 'string'
        ? req.body.password
        : '';

    if (!username || !password) {
        return res.status(400).json({
            error: 'Username and password are required.'
        });
    }

    try {
        // Find the account
        const result = await pool.query(
            `SELECT id, username, password_hash
             FROM users
             WHERE username = $1`,
            [username]
        );

        const user = result.rows[0];

        // Use the same response for unknown usernames and wrong passwords
        if (!user) {
            return res.status(401).json({
                error: 'Invalid username or password.'
            });
        }

        // Verify password against stored bcrypt hash
        const passwordMatches = await bcrypt.compare(
            password,
            user.password_hash
        );

        if (!passwordMatches) {
            return res.status(401).json({
                error: 'Invalid username or password.'
            });
        }

        // Regenerate session to prevent session fixation
        await regenerateSession(req);

        req.session.userId = user.id;
        req.session.username = user.username;

        await saveSession(req);

        res.json({
            status: 'success',
            message: 'Login successful.',
            user: {
                id: user.id,
                username: user.username
            }
        });

    } catch (error) {
        console.error('Login failed:', error.message);

        res.status(500).json({
            error: 'Login failed. Please try again.'
        });
    }
});