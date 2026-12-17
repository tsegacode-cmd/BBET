const QRCode = require('qrcode');

async function sendBrandQr(req, res) {
    try {
        const baseUrl = process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}/`;
        const svg = await QRCode.toString(baseUrl, {
            type: 'svg',
            errorCorrectionLevel: 'M',
            margin: 2,
            width: 160,
            color: { dark: '#111111', light: '#ffffff' }
        });
        res.set('Cache-Control', 'public, max-age=3600');
        res.type('image/svg+xml').send(svg);
    } catch (error) {
        console.error('Could not generate brand QR code:', error.message);
        res.status(500).json({ success: false, message: 'Could not generate the brand QR code.' });
    }
}

module.exports = { sendBrandQr };
