const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');
const path = require('path');
const os = require('os');
const { pool, dbTransaction } = require('./database/db');

const app = express();
const PORT = process.env.PORT || 3002;

// Get local network IP address
function getLocalNetworkIP() {
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
        for (const interface of interfaces[name]) {
            // Skip over non-IPv4 and internal (i.e. 127.0.0.1) addresses
            if (interface.family === 'IPv4' && !interface.internal) {
                return interface.address;
            }
        }
    }
    return 'localhost';
}

const localIP = getLocalNetworkIP();

// Enhanced CORS for mobile access
app.use(cors({
    origin: [
        'http://localhost:3002',
        `http://${localIP}:3002`,
        'http://127.0.0.1:3002',
        // Allow any local network access
        /^http:\/\/192\.168\.\d+\.\d+:3002$/,
        /^http:\/\/10\.\d+\.\d+\.\d+:3002$/,
        /^http:\/\/172\.(1[6-9]|2\d|3[01])\.\d+\.\d+:3002$/
    ],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With']
}));

// Middleware
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

// Mobile-optimized static file serving
app.use(express.static(path.join(__dirname), {
    maxAge: '1d', // Cache static files for 1 day
    etag: true,
    lastModified: true
}));

app.use('/pages', express.static(path.join(__dirname, 'pages')));
app.use('/public', express.static(path.join(__dirname, 'public')));

// Mobile detection middleware
app.use((req, res, next) => {
    const userAgent = req.headers['user-agent'] || '';
    const isMobile = /Mobile|Android|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(userAgent);
    req.isMobile = isMobile;
    
    // Add mobile-specific headers
    if (isMobile) {
        res.setHeader('X-Mobile-Optimized', 'true');
        res.setHeader('Cache-Control', 'public, max-age=3600'); // 1 hour cache for mobile
    }
    
    next();
});

// Network info endpoint for mobile debugging
app.get('/api/network-info', (req, res) => {
    const interfaces = os.networkInterfaces();
    const networkInfo = {};
    
    for (const name of Object.keys(interfaces)) {
        networkInfo[name] = interfaces[name].filter(interface => 
            interface.family === 'IPv4'
        );
    }
    
    res.json({
        localIP: localIP,
        port: PORT,
        urls: {
            localhost: `http://localhost:${PORT}`,
            localNetwork: `http://${localIP}:${PORT}`,
            mobile: `http://${localIP}:${PORT}`
        },
        isMobile: req.isMobile,
        userAgent: req.headers['user-agent'],
        networkInterfaces: networkInfo
    });
});

// Mobile-optimized health check
app.get('/api/health', (req, res) => {
    res.json({
        status: 'healthy',
        timestamp: new Date().toISOString(),
        server: 'mobile-optimized',
        isMobile: req.isMobile,
        localIP: localIP,
        port: PORT
    });
});

// FAST KENO API ENDPOINTS - SERVER-SIDE IMPLEMENTATION (same as original)
let fastKenoDrawHistory = [];
let fastKenoCurrentDrawId = 0;

class ServerFastKenoEngine {
    constructor() {
        this.drawId = 0;
        this.isDrawing = false;
        this.bettingLocked = false;
    }

    generateSecureDrawNumbers() {
        const numbers = [];
        const availableNumbers = Array.from({length: 80}, (_, i) => i + 1);
        
        for (let i = availableNumbers.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [availableNumbers[i], availableNumbers[j]] = [availableNumbers[j], availableNumbers[i]];
        }
        
        return availableNumbers.slice(0, 20).sort((a, b) => a - b);
    }

    storeDrawResult(drawnNumbers) {
        this.drawId++;
        const drawRecord = {
            drawId: this.drawId,
            timestamp: new Date().toISOString(),
            drawnNumbers: [...drawnNumbers],
            verified: true,
            serverGenerated: true
        };
        
        fastKenoDrawHistory.push(drawRecord);
        
        if (fastKenoDrawHistory.length > 1000) {
            fastKenoDrawHistory.shift();
        }
        
        return drawRecord;
    }
}

const serverKenoEngine = new ServerFastKenoEngine();

// Fast Keno API endpoints (same as original server.js)
app.get('/api/fast-keno/draw/:drawId', (req, res) => {
    const drawId = parseInt(req.params.drawId);
    const draw = fastKenoDrawHistory.find(d => d.drawId === drawId);
    
    if (!draw) {
        res.status(404).json({ error: 'Draw not found' });
        return;
    }
    
    res.json({
        success: true,
        draw: {
            drawId: draw.drawId,
            timestamp: draw.timestamp,
            drawnNumbers: draw.drawnNumbers,
            verified: draw.verified
        }
    });
});

app.post('/api/fast-keno/execute-draw', (req, res) => {
    try {
        if (serverKenoEngine.isDrawing) {
            res.status(400).json({ error: 'Draw already in progress' });
            return;
        }
        
        serverKenoEngine.isDrawing = true;
        const drawnNumbers = serverKenoEngine.generateSecureDrawNumbers();
        const drawRecord = serverKenoEngine.storeDrawResult(drawnNumbers);
        serverKenoEngine.isDrawing = false;
        
        res.json({
            success: true,
            draw: {
                drawId: drawRecord.drawId,
                timestamp: drawRecord.timestamp,
                drawnNumbers: drawRecord.drawnNumbers,
                verified: true
            }
        });
        
        console.log(`🎲 MOBILE DRAW EXECUTED: ID=${drawRecord.drawId}, Numbers=${drawnNumbers.join(',')}`);
        
    } catch (error) {
        serverKenoEngine.isDrawing = false;
        res.status(500).json({ error: 'Draw execution failed', message: error.message });
    }
});

app.post('/api/fast-keno/validate-bet', (req, res) => {
    const { selectedNumbers, betAmount, walletBalance } = req.body;
    const errors = [];
    
    if (!selectedNumbers || !Array.isArray(selectedNumbers)) {
        errors.push('Invalid selected numbers');
    } else {
        if (selectedNumbers.length < 1 || selectedNumbers.length > 10) {
            errors.push('Select 1-10 numbers');
        }
        
        const invalidNumbers = selectedNumbers.filter(num => num < 1 || num > 80);
        if (invalidNumbers.length > 0) {
            errors.push('Numbers must be 1-80');
        }
        
        const uniqueNumbers = [...new Set(selectedNumbers)];
        if (uniqueNumbers.length !== selectedNumbers.length) {
            errors.push('Duplicate numbers not allowed');
        }
    }
    
    if (!betAmount || betAmount < 1 || betAmount > 100000) {
        errors.push('Bet amount must be 1-100,000 ETB');
    }
    
    if (betAmount > walletBalance) {
        errors.push('Insufficient balance');
    }
    
    res.json({
        valid: errors.length === 0,
        errors: errors
    });
});

app.post('/api/fast-keno/calculate-payout', (req, res) => {
    const { selectedNumbers, drawnNumbers, betAmount } = req.body;
    
    try {
        const matches = selectedNumbers.filter(num => drawnNumbers.includes(num));
        const hitCount = matches.length;
        const numbersSelected = selectedNumbers.length;
        
        const payoutTables = {
            1: { 1: 3 },
            2: { 2: 9, 1: 0 },
            3: { 3: 45, 2: 1, 1: 0 },
            4: { 4: 200, 3: 3, 2: 1, 1: 0 },
            5: { 5: 800, 4: 50, 3: 10, 2: 2, 1: 0 },
            6: { 6: 1600, 5: 100, 4: 20, 3: 3, 2: 0, 1: 0 },
            7: { 7: 5000, 6: 200, 5: 50, 4: 10, 3: 2, 2: 0, 1: 0 },
            8: { 8: 15000, 7: 500, 6: 100, 5: 20, 4: 5, 3: 0, 2: 0, 1: 0 },
            9: { 9: 40000, 8: 1000, 7: 200, 6: 50, 5: 10, 4: 2, 3: 0, 2: 0, 1: 0 },
            10: { 10: 100000, 9: 2000, 8: 500, 7: 100, 6: 25, 5: 5, 4: 0, 3: 0, 2: 0, 1: 0 }
        };
        
        const payoutTable = payoutTables[numbersSelected];
        const multiplier = payoutTable && payoutTable[hitCount] ? payoutTable[hitCount] : 0;
        const winAmount = betAmount * multiplier;
        
        res.json({
            success: true,
            result: {
                matches: matches,
                hitCount: hitCount,
                multiplier: multiplier,
                winAmount: winAmount,
                rtp: 94
            }
        });
        
    } catch (error) {
        res.status(500).json({ error: 'Payout calculation failed', message: error.message });
    }
});

app.get('/api/fast-keno/stats', (req, res) => {
    res.json({
        success: true,
        stats: {
            totalDraws: fastKenoDrawHistory.length,
            currentDrawId: serverKenoEngine.drawId,
            rtp: 94,
            houseEdge: 6,
            drawInterval: 45,
            lastDraw: fastKenoDrawHistory.length > 0 ? fastKenoDrawHistory[fastKenoDrawHistory.length - 1] : null
        }
    });
});

let campaignTablesReady;
function ensureCampaignTables() {
    if (!campaignTablesReady) {
        campaignTablesReady = (async () => {
            await pool.query(`
                CREATE TABLE IF NOT EXISTS campaigns (
                    id SERIAL PRIMARY KEY,
                    name TEXT NOT NULL,
                    category TEXT,
                    goal NUMERIC NOT NULL DEFAULT 0,
                    raised NUMERIC NOT NULL DEFAULT 0,
                    description TEXT,
                    type TEXT,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
                )
            `);
            await pool.query(`
                CREATE TABLE IF NOT EXISTS donations (
                    id SERIAL PRIMARY KEY,
                    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
                    amount NUMERIC NOT NULL,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
                )
            `);
        })().catch(error => {
            campaignTablesReady = null;
            throw error;
        });
    }
    return campaignTablesReady;
}

function sendCampaignDatabaseError(res, error) {
    console.error('Mobile campaign/donation database request failed:', error.message);
    if (!res.headersSent) {
        res.status(500).json({ error: error.message || 'Database request failed' });
    }
}

function isCampaignId(id) {
    return /^[1-9]\d*$/.test(id);
}

// Campaign API endpoints use the mobile server's PostgreSQL campaign tables.
app.get('/api/campaigns', async (req, res) => {
    try {
        await ensureCampaignTables();
        const { rows } = await pool.query('SELECT * FROM campaigns ORDER BY created_at DESC');
        res.json({ campaigns: rows });
    } catch (error) {
        sendCampaignDatabaseError(res, error);
    }
});

app.get('/api/campaigns/:id', async (req, res) => {
    if (!isCampaignId(req.params.id)) {
        res.status(404).json({ error: 'Campaign not found' });
        return;
    }
    try {
        await ensureCampaignTables();
        const { rows } = await pool.query('SELECT * FROM campaigns WHERE id = $1', [req.params.id]);
        if (!rows[0]) {
            res.status(404).json({ error: 'Campaign not found' });
            return;
        }
        res.json({ campaign: rows[0] });
    } catch (error) {
        sendCampaignDatabaseError(res, error);
    }
});

app.post('/api/campaigns', async (req, res) => {
    const { name, category, goal, description, type } = req.body;
    try {
        await ensureCampaignTables();
        const { rows } = await pool.query(
            `INSERT INTO campaigns (name, category, goal, raised, description, type)
             VALUES ($1, $2, $3, 0, $4, $5) RETURNING id`,
            [name, category, goal, description, type]
        );
        res.json({ id: rows[0].id, message: 'Campaign created successfully' });
    } catch (error) {
        sendCampaignDatabaseError(res, error);
    }
});

app.post('/api/campaigns/:id/donate', async (req, res) => {
    const { amount } = req.body;
    const campaignId = req.params.id;
    if (!isCampaignId(campaignId)) {
        res.status(404).json({ error: 'Campaign not found' });
        return;
    }
    try {
        await ensureCampaignTables();
        const campaignExists = await dbTransaction(async client => {
            const updated = await client.query(
                'UPDATE campaigns SET raised = raised + $1 WHERE id = $2 RETURNING id',
                [amount, campaignId]
            );
            if (!updated.rowCount) return false;
            await client.query(
                'INSERT INTO donations (campaign_id, amount) VALUES ($1, $2)',
                [campaignId, amount]
            );
            return true;
        });
        if (!campaignExists) {
            res.status(404).json({ error: 'Campaign not found' });
            return;
        }
        res.json({ message: 'Donation recorded successfully' });
    } catch (error) {
        sendCampaignDatabaseError(res, error);
    }
});

app.get('/api/donations', async (req, res) => {
    try {
        await ensureCampaignTables();
        const { rows } = await pool.query(
            `SELECT d.*, c.name AS campaign_name, c.category
             FROM donations d
             JOIN campaigns c ON d.campaign_id = c.id
             ORDER BY d.created_at DESC`
        );
        res.json({ donations: rows });
    } catch (error) {
        sendCampaignDatabaseError(res, error);
    }
});

app.get('/api/stats', async (req, res) => {
    try {
        await ensureCampaignTables();
        const { rows: campaignRows } = await pool.query(
            `SELECT
                COUNT(DISTINCT id)::INTEGER AS total_campaigns,
                SUM(raised)::DOUBLE PRECISION AS total_raised,
                SUM(goal)::DOUBLE PRECISION AS total_goal,
                COUNT(DISTINCT CASE WHEN raised >= goal THEN id END)::INTEGER AS completed_campaigns
             FROM campaigns`
        );
        const { rows: donationRows } = await pool.query(
            `SELECT COUNT(*)::INTEGER AS total_donations,
                    SUM(amount)::DOUBLE PRECISION AS total_donated
             FROM donations`
        );
        res.json({
            stats: {
                ...campaignRows[0],
                ...donationRows[0]
            }
        });
    } catch (error) {
        sendCampaignDatabaseError(res, error);
    }
});

// Serve main page
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

// Mobile-specific route for testing
app.get('/mobile-test', (req, res) => {
    res.send(`
        <!DOCTYPE html>
        <html>
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Mobile Network Test</title>
            <style>
                body { 
                    font-family: Arial, sans-serif; 
                    padding: 20px; 
                    background: #1a1a2e; 
                    color: white; 
                    text-align: center;
                }
                .success { color: #28a745; }
                .info { color: #17a2b8; }
                .network-info { 
                    background: #16213e; 
                    padding: 15px; 
                    border-radius: 8px; 
                    margin: 10px 0; 
                    text-align: left;
                }
            </style>
        </head>
        <body>
            <h1>📱 Mobile Network Test</h1>
            <div class="success">✅ Mobile server is working!</div>
            
            <div class="network-info">
                <h3>🌐 Network Information:</h3>
                <p><strong>Local IP:</strong> ${localIP}</p>
                <p><strong>Port:</strong> ${PORT}</p>
                <p><strong>Mobile URL:</strong> http://${localIP}:${PORT}</p>
                <p><strong>Is Mobile:</strong> ${req.isMobile ? 'Yes' : 'No'}</p>
                <p><strong>User Agent:</strong> ${req.headers['user-agent']}</p>
            </div>
            
            <div class="info">
                <p>🎮 <a href="/" style="color: #FFD700;">Go to Main App</a></p>
                <p>⚽ <a href="/pages/sports/" style="color: #FFD700;">Sports Betting</a></p>
                <p>🎯 <a href="/pages/fast-keno/" style="color: #FFD700;">Fast Keno</a></p>
            </div>
            
            <script>
                // Test API connectivity
                fetch('/api/health')
                    .then(response => response.json())
                    .then(data => {
                        console.log('API Health Check:', data);
                        document.body.innerHTML += '<div class="success">✅ API is working!</div>';
                    })
                    .catch(error => {
                        console.error('API Error:', error);
                        document.body.innerHTML += '<div style="color: #dc3545;">❌ API connection failed</div>';
                    });
            </script>
        </body>
        </html>
    `);
});

// Start server with enhanced mobile logging
app.listen(PORT, '0.0.0.0', () => {
    console.log('\n' + '='.repeat(70));
    console.log('📱 KASA GAMES MOBILE SERVER STARTED SUCCESSFULLY!');
    console.log('='.repeat(70));
    console.log(`🖥️  Desktop URL: http://localhost:${PORT}`);
    console.log(`📱 Mobile URL: http://${localIP}:${PORT}`);
    console.log(`🌐 Network IP: ${localIP}`);
    console.log(`📊 API Endpoint: http://${localIP}:${PORT}/api`);
    console.log(`🧪 Mobile Test: http://${localIP}:${PORT}/mobile-test`);
    console.log('='.repeat(70));
    console.log('📋 MOBILE SETUP INSTRUCTIONS:');
    console.log('1. Connect your mobile device to the same WiFi network');
    console.log(`2. Open browser on mobile and go to: http://${localIP}:${PORT}`);
    console.log('3. For testing, visit: http://${localIP}:${PORT}/mobile-test');
    console.log('='.repeat(70));
    console.log('✅ Server is ready for mobile connections');
    console.log('💡 Press Ctrl+C to stop the server');
    console.log('='.repeat(70) + '\n');
});