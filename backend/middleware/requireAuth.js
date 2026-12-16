
const pool = require('../db');

async function requireAuth(req, res, next) {
    // Check for an active login session
    const userId = req.session?.userId;

    if (!userId) {
        return res.status(401).json({
            error: 'Authentication required.'
        });
    }

    try {
        // Confirm that the account still exists
        const result = await pool.query(
            `SELECT id, username
             FROM users
             WHERE id = $1`,
            [userId]
        );

        if (result.rows.length === 0) {
            return req.session.destroy(() => {
                res.status(401).json({
                    error: 'Your account could not be found. Please log in again.'
                });
            });
        }

        // Make authenticated user available to protected routes
        req.user = result.rows[0];

        next();

    } catch (error) {
        console.error('Authentication middleware failed:', error.message);

        res.status(500).json({
            error: 'Authentication could not be verified.'
        });
    }
}

module.exports = requireAuth;
