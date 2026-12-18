;require('dotenv').config();

const express = require('express');
const session = require('express-session');
const connectPgSimple = require('connect-pg-simple');
const path = require('path');
const pool = require('./db');
const authRoutes = require('./routes/auth');
const teamsRoutes = require('./routes/teams');
const workspacesRoutes = require('./routes/workspaces');
const inventoryRoutes = require('./routes/inventory');
const app = express();
const PORT = process.env.PORT || 3000;

if (!process.env.SESSION_SECRET) {
    throw new Error('SESSION_SECRET is missing from .env');
}

const PgSession = connectPgSimple(session);

const sessionStore = new PgSession({
    pool,
    tableName: 'user_sessions',
    createTableIfMissing: true
});

// Trust the HTTPS proxy in production
if (process.env.NODE_ENV === 'production') {
    app.set('trust proxy', 1);
}

// Middleware
app.use(express.json({ limit: '25mb' }));

// Session configuration
app.use(session({
    store: sessionStore,
    name: 'stock.sid',
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: 12 * 60 * 60 * 1000
    }
}));

// Authentication routes
app.use('/api/auth', authRoutes);

// Team management routes
app.use('/api/teams', teamsRoutes);

// Workspace management routes
app.use('/api/workspaces', workspacesRoutes);

// Inventory management routes
app.use('/api/inventory', inventoryRoutes);

// Serve frontend
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'index.html'));
});

app.get('/style.css', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'style.css'));
});

app.use('/js', express.static(path.join(__dirname, '..', 'js')));

// Database health check
app.get('/api/health', async (req, res) => {
    try {
        const result = await pool.query('SELECT NOW()');

        res.json({
            status: 'success',
            database: 'connected',
            time: result.rows[0].now
        });
    } catch (error) {
        console.error('Database health check failed:', error.message);

        res.status(500).json({
            status: 'error',
            database: 'disconnected'
        });
    }
});

// Start server
app.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
});