const express = require('express');
const path = require('path');
const os = require('os');

// Get network info
function getNetworkIP() {
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
        for (const iface of interfaces[name]) {
            if (iface.family === 'IPv4' && !iface.internal) {
                return iface.address;
            }
        }
    }
    return 'localhost';
}

const app = express();
const PORT = 3000;
const HOST = '0.0.0.0'; // Listen on all network interfaces
const networkIP = getNetworkIP();

// Middleware
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Serve static files
app.use(express.static(path.join(__dirname)));
app.use('/pages', express.static(path.join(__dirname, 'pages')));
app.use('/media', express.static(path.join(__dirname, 'media')));
app.use('/root', express.static(path.join(__dirname, 'root')));

// API Routes
const luckyAPI = require('./api-modules/lucky-api');
app.use('/api/lucky', luckyAPI);

// Root route
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

// Start server
app.listen(PORT, HOST, () => {
    console.log('\n' + '='.repeat(70));
    console.log('🚀 SERVER STARTED - MOBILE ACCESS ENABLED');
    console.log('='.repeat(70));
    console.log('\n📱 ACCESS FROM MOBILE DEVICE:\n');
    console.log(`   Local:   http://localhost:${PORT}`);
    console.log(`   Network: http://${networkIP}:${PORT}`);
    console.log('\n📋 MOBILE SETUP:\n');
    console.log('   1. Connect mobile to SAME WiFi network');
    console.log(`   2. Open browser and go to: http://${networkIP}:${PORT}`);
    console.log('   3. If blocked, check firewall settings\n');
    console.log('='.repeat(70));
    console.log('\n✅ Server is ready!\n');
});

// Error handling
app.use((err, req, res, next) => {
    console.error('Server error:', err);
    res.status(500).json({ success: false, message: 'Internal server error' });
});
