const express = require('express');
const path = require('path');
const pool = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(express.json());

// Serve the frontend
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